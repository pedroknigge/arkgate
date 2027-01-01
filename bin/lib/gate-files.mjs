/**
 * Gate file IO: package.json helpers, template writes, required gates.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ciWorkflowFiles, projectDirInRepository, resolveRunDirectory } from './ci-workflow-files.mjs';
import { enforcingArkRunText, runsArkCheck } from './github-enforcement.mjs';
import { projectLauncherOf } from './hook-merge.mjs';
import { arkMcpArgs, bindingTargetsProject, misboundArkMcpFiles } from './mcp-launch.mjs';
import { viaHookRunner } from './package-manager.mjs';
import { inspectVercelCiGate } from './vercel-ci.mjs';

export { hasArkMcpRegistration } from './mcp-launch.mjs';

export const __packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function readPackageJson(root) {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return null;
  return readJson(file);
}

export function hasCheckArchitectureScript(root) {
  const pkg = readPackageJson(root);
  return Boolean(pkg?.scripts?.['check:architecture']);
}

/**
 * Whether package.json scripts already expose a typecheck-like command.
 * Shared by deploy-path quality + typecheck bootstrap (single definition).
 * @param {Record<string, unknown>|null|undefined} scripts
 */
export function packageScriptsHaveTypecheck(scripts) {
  if (!scripts || typeof scripts !== 'object') return false;
  return Boolean(
    (typeof scripts.typecheck === 'string' && scripts.typecheck.trim()) ||
      (typeof scripts['type-check'] === 'string' && scripts['type-check'].trim()) ||
      (typeof scripts['check:types'] === 'string' && scripts['check:types'].trim()) ||
      (typeof scripts.tsc === 'string' && /\btsc\b/.test(scripts.tsc))
  );
}

/**
 * Visit the parsed package.json of each shallow nested package — `root/<dir>/`
 * and `root/<dir>/<child>/`, skipping dot directories and `node_modules` — in
 * directory order. Unreadable or invalid files are skipped. Stops at the first
 * visit that returns true.
 *
 * @param {string} root
 * @param {(pkg: any, dir: string) => boolean | void} visit
 * @returns {boolean} true when a visit returned true
 */
export function someNestedPackageJson(root, visit) {
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const candidates = [path.join(root, entry.name)];
      try {
        for (const child of fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
          if (child.isDirectory() && !child.name.startsWith('.')) {
            candidates.push(path.join(root, entry.name, child.name));
          }
        }
      } catch {
        /* ignore */
      }
      for (const dir of candidates) {
        const pj = path.join(dir, 'package.json');
        if (!fs.existsSync(pj)) continue;
        try {
          if (visit(JSON.parse(fs.readFileSync(pj, 'utf8')), dir) === true) return true;
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

/**
 * Root package (and shallow nested packages) already have a typecheck script.
 * Does not scan CI or framework configs — only package.json scripts.
 * @param {string} root
 */
export function treeHasTypecheckScript(root) {
  const pkg = readPackageJson(root);
  if (packageScriptsHaveTypecheck(pkg?.scripts)) return true;
  return someNestedPackageJson(root, (nested) => packageScriptsHaveTypecheck(nested.scripts));
}

/**
 * Add a conservative `typecheck` script when the host has a TS/JS project config
 * but no typecheck-like script yet. Never overwrites an existing script.
 *
 * @param {string} root
 * @param {{ write?: boolean }} [opts]
 * @returns {{
 *   changed: boolean,
 *   reason: 'added' | 'already' | 'no-tsconfig' | 'no-package-json' | 'no-typescript',
 *   script?: string,
 * }}
 */
/**
 * True when `typescript` is declared by the project (deps/devDeps/peerDeps) or resolves
 * from its root (e.g. hoisted in a workspace), so a generated `tsc --noEmit` can run.
 */
function projectHasTypeScript(root, pkg = readPackageJson(root) || {}) {
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = pkg?.[field];
    if (deps && typeof deps === 'object' && Object.hasOwn(deps, 'typescript')) return true;
  }
  try {
    createRequire(path.join(root, 'package.json')).resolve('typescript/package.json');
    return true;
  } catch {
    return false;
  }
}

export function ensureTypecheckScript(root, opts = {}) {
  const write = opts.write !== false;
  const hasTsconfig =
    fs.existsSync(path.join(root, 'tsconfig.json')) ||
    fs.existsSync(path.join(root, 'jsconfig.json'));
  if (!hasTsconfig) return { changed: false, reason: 'no-tsconfig' };

  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) return { changed: false, reason: 'no-package-json' };

  if (treeHasTypecheckScript(root)) {
    return { changed: false, reason: 'already' };
  }

  const pkg = readPackageJson(root) || {};
  // `tsc` only exists when typescript resolves — otherwise CI fails with `tsc: not found`.
  if (!projectHasTypeScript(root, pkg)) return { changed: false, reason: 'no-typescript' };
  const scripts =
    pkg.scripts && typeof pkg.scripts === 'object' ? { ...pkg.scripts } : {};
  const script = 'tsc --noEmit';
  scripts.typecheck = script;
  if (write) {
    const next = { ...pkg, scripts };
    fs.writeFileSync(pkgPath, `${JSON.stringify(next, null, 2)}\n`);
  }
  return { changed: true, reason: 'added', script };
}

export const REQUIRED_GATE_FILES = ['AGENTS.md'];
export const REQUIRED_GATE_WORKFLOW = '.github/workflows/*.yml running ark-check';
const CI_NOT_FAIL_CLOSED_ERROR = 'ci-not-fail-closed';
const COMPACT_ROUTER = /<!--\s*arkgate:compact-router host=([a-z]+)\s*-->/;
const FAIL_CLOSED_ARK_FLAG = /(?:^|\s)--(?:strict|strict-merge|require-gates)(?=\s|$)/;

/** Files that carry enforcement or instructions. A host with none reads AGENTS.md itself. */
const COMPACT_HOST_FILES = {
  none: [],
  opencode: [],
  fx: [],
  claude: ['.claude/settings.json'],
  grok: ['.grok/hooks/ark-write-gate.json'],
  antigravity: ['.agents/hooks.json'],
  windsurf: ['.windsurf/rules/ark.md'],
  cline: ['.clinerules/ark.md'],
  copilot: ['.github/copilot-instructions.md'],
  kiro: ['.kiro/steering/ark.md'],
  roo: ['.roo/rules/ark.md'],
  continue: ['.continue/rules/ark.md'],
  gemini: ['GEMINI.md'],
};

export function compactRouterHost(root) {
  try {
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    return agents.match(COMPACT_ROUTER)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function isCompactRouterAgentsContent(text) {
  return typeof text === 'string' && COMPACT_ROUTER.test(text);
}

function hasCursorFailClosedHook(root) {
  try {
    const parsed = readJson(path.join(root, '.cursor', 'hooks.json'));
    const entries = Array.isArray(parsed?.hooks?.preToolUse) ? parsed.hooks.preToolUse : [];
    return entries.some(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        entry.failClosed === true &&
        typeof entry.command === 'string' &&
        /(?:^|\s)--hook(?:\s|$)/.test(entry.command)
    );
  } catch {
    return false;
  }
}

function hasCompactHostRegistration(root, host) {
  if (host === 'cursor') return hasCursorFailClosedHook(root);
  if (host === 'codex') return hasCodexCompactRegistration(root);
  const files = COMPACT_HOST_FILES[host];
  return Boolean(files) && files.every((relativePath) => fs.existsSync(path.join(root, relativePath)));
}

/** Claude-style hook files: Ark SessionStart/PreToolUse groups are merged, never whole-file replaced. */
export const CLAUDE_STYLE_HOOK_FILES = ['.claude/settings.json', '.codex/hooks.json'];

/**
 * Parse an existing config file (blank → `{}`) and Ark's generated one for an
 * upsert merge. Null when either is unparsable or not a plain JSON object.
 * @param {string|null|undefined} existingText
 * @param {string} generatedText
 * @returns {{ existing: Record<string, any>, generated: Record<string, any> } | null}
 */
function parseJsonMergeInputs(existingText, generatedText) {
  let existing;
  let generated;
  try {
    existing = existingText && existingText.trim() ? JSON.parse(existingText) : {};
    generated = JSON.parse(generatedText);
  } catch {
    return null;
  }
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return null;
  if (!generated || typeof generated !== 'object' || Array.isArray(generated)) return null;
  return { existing, generated };
}

/**
 * Upsert mcpServers.ark into an existing MCP JSON document.
 * Preserves sibling servers and unknown top-level keys. Returns null if unreadable.
 */
export function mergeArkMcpJson(existingText, generatedText) {
  const parsed = parseJsonMergeInputs(existingText, generatedText);
  if (!parsed) return null;
  const { existing, generated } = parsed;
  const generatedArk = generated.mcpServers?.ark;
  if (!generatedArk || typeof generatedArk !== 'object' || Array.isArray(generatedArk)) {
    return null;
  }
  const servers =
    existing.mcpServers &&
    typeof existing.mcpServers === 'object' &&
    !Array.isArray(existing.mcpServers)
      ? { ...existing.mcpServers }
      : {};
  const next = { ...existing, mcpServers: { ...servers, ark: generatedArk } };
  return `${JSON.stringify(next, null, 2)}\n`;
}

/** The words of a command that starts one process, or null. */
function commandWords(command) {
  const words = [];
  let consumed = 0;
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|(&&|\|\||[;|#])|([^\s;&|#]+)/g)) {
    if (command.slice(consumed, match.index).trim() || match[3]) return null;
    words.push(match[1] ?? match[2] ?? match[4]);
    consumed = Number(match.index) + match[0].length;
  }
  return command.slice(consumed).trim() ? null : words;
}

/** These words print or ignore the Ark arguments, so they start no gate. */
const STARTS_NOTHING = /^(?:echo|printf|true|false|:|test|\[)$/;

function commandArkMcpArgs(command) {
  if (typeof command !== 'string') return null;
  const words = commandWords(viaHookRunner(command));
  if (!words) return null;
  const start = words.findIndex((word) => !/^(?:env|[A-Za-z_]\w*=.*)$/.test(word));
  const args = arkMcpArgs({ command: words[start], args: words.slice(start + 1) });
  if (args || start < 0 || STARTS_NOTHING.test(path.basename(words[start]))) return args;
  const launcher = projectLauncherOf(command);
  return launcher && words.slice(commandWords(launcher).length);
}

function codexHookArguments(args, expectedModes) {
  const allowedModes = new Set(expectedModes);
  const seenModes = new Set();
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (allowedModes.has(name)) {
      if (seenModes.has(name)) return null;
      seenModes.add(name);
      continue;
    }
    if (!['--root', '--root-env', '--config', '--format'].includes(name) || values[name] !== undefined) {
      return null;
    }
    const value = args[++index];
    if (typeof value !== 'string' || !value.trim() || value.startsWith('-')) return null;
    values[name] = value;
  }
  if (
    seenModes.size !== allowedModes.size ||
    !values['--root'] ||
    !values['--root-env'] ||
    !values['--config'] ||
    (values['--format'] ?? 'codex') !== 'codex'
  ) {
    return null;
  }
  return {
    root: values['--root'],
    rootEnv: values['--root-env'],
    config: values['--config'],
  };
}

function codexHookCommandIsValid(command, root, expectedModes) {
  const args = commandArkMcpArgs(command);
  if (!args) return false;
  const binding = codexHookArguments(args, expectedModes);
  return Boolean(
    binding &&
      binding.rootEnv === 'CODEX_PROJECT_DIR' &&
      bindingTargetsProject(binding, root)
  );
}

function matcherHasExactTools(matcher, expectedTools) {
  if (typeof matcher !== 'string') return false;
  const tools = matcher.split('|').map((tool) => tool.trim()).filter(Boolean);
  const unique = new Set(tools);
  return (
    tools.length === expectedTools.length &&
    unique.size === expectedTools.length &&
    expectedTools.every((tool) => unique.has(tool))
  );
}

function hookGroupHasValidCodexContract(group, root, expectedModes, expectedTools = null) {
  if (!Array.isArray(group)) return false;
  return group.some(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      (!expectedTools || matcherHasExactTools(entry.matcher, expectedTools)) &&
      Array.isArray(entry.hooks) &&
      entry.hooks.some(
        (hook) =>
          hook &&
          typeof hook === 'object' &&
          hook.type === 'command' &&
          codexHookCommandIsValid(hook.command, root, expectedModes)
      )
  );
}

function hasCodexCompactRegistration(root) {
  try {
    const hooks = readJson(path.join(root, '.codex', 'hooks.json'))?.hooks;
    return (
      hookGroupHasValidCodexContract(hooks?.SessionStart, root, ['--session-context']) &&
      hookGroupHasValidCodexContract(hooks?.PreToolUse, root, [
        '--hook',
        '--hook-repair',
        '--fail-on-new-smells',
      ], ['ApplyPatch', 'apply_patch', 'Write', 'Edit', 'MultiEdit'])
    );
  } catch {
    return false;
  }
}

function architectureScript(root) {
  try {
    const script = readPackageJson(root)?.scripts?.['check:architecture'];
    return typeof script === 'string' ? script : '';
  } catch {
    return '';
  }
}

function isFailClosedArchitectureScript(script, projectDir) {
  if (!script) return false;
  if (
    /(?:^|;|\n|(?<!&)&(?!&))\s*exit(?:\s+\/b)?\s+0(?=\s*(?:;|&&|\|\||#|$))/im.test(
      script
    )
  ) {
    return false;
  }
  const body = script
    .split('\n')
    .map((line) => `          ${line}`)
    .join('\n');
  const workflow = `jobs:
  ark:
    runs-on: ubuntu-latest
    steps:
      - working-directory: ${JSON.stringify(projectDir)}
        run: |
${body}
`;
  return FAIL_CLOSED_ARK_FLAG.test(enforcingArkRunText(workflow, '', projectDir));
}

export function hasArkAgentsContract(root) {
  try {
    const content = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    const directCheck =
      /\b(?:arkgate-check|ark-check)\b[\s\S]{0,240}--(?:strict-config|strict-merge|strict)\b/.test(
        content
      );
    const scriptCheck =
      /\b(?:npm|pnpm|bun)\s+run\s+check:architecture\b|\b(?:pnpm|yarn(?:\s+run)?)\s+check:architecture\b/.test(
        content
      ) && isFailClosedArchitectureScript(architectureScript(root), projectDirInRepository(root));
    return (
      /^#{1,6}\s+Ark(?:Gate)?\s+Enforcement\b/im.test(content) &&
      /\bark\.config\.json\b/i.test(content) &&
      /\bauthoritative\b/i.test(content) &&
      (directCheck || scriptCheck)
    );
  } catch {
    return false;
  }
}

const ARK_ACTION = /['"]?pedroknigge\/arkgate@[^'"\s#]+['"]?/i;
const ARK_ACTION_LINE = new RegExp(`^(\\s*)(-\\s+)?uses:\\s*${ARK_ACTION.source}\\s*(?:#.*)?$`, 'i');

/** Each `uses: pedroknigge/arkgate@…` step: its line, its text, and its `root` input. */
function arkActionSteps(lines) {
  const steps = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(ARK_ACTION_LINE);
    if (!match) continue;
    const propertyIndent = match[1].length + (match[2] ? 2 : 0);
    let start = index;
    let stepIndent = match[2] ? match[1].length : null;
    if (stepIndent === null) {
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        const indent = lines[cursor].match(/^\s*/)?.[0].length ?? 0;
        if (/^\s*-\s+/.test(lines[cursor]) && indent < propertyIndent) {
          start = cursor;
          stepIndent = indent;
          break;
        }
      }
    }
    if (stepIndent === null) continue;
    let end = lines.length;
    for (let cursor = start + 1; cursor < lines.length; cursor += 1) {
      if (!lines[cursor].trim()) continue;
      const indent = lines[cursor].match(/^\s*/)?.[0].length ?? 0;
      if (indent < stepIndent || (indent === stepIndent && /^\s*-\s+/.test(lines[cursor]))) {
        end = cursor;
        break;
      }
    }
    const block = lines.slice(start, end).join('\n');
    const root = block.match(/^\s*root:\s*(.*?)\s*(?:\s#.*)?$/m)?.[1] || '.';
    steps.push({ index, block, root });
  }
  return steps;
}

/** The Action resolves `root` from the workspace, whatever the job's default directory is. */
function withFailClosedArkActions(content) {
  const lines = String(content).split('\n');
  for (const { index, block, root } of arkActionSteps(lines)) {
    const strictInput = block.match(/^\s*strict-config:\s*(.*?)\s*(?:#.*)?$/im)?.[1];
    if (strictInput !== undefined && !/^['"]?true['"]?$/i.test(strictInput)) {
      continue;
    }
    lines[index] = lines[index].replace(/\buses:/, 'run:').replace(
      ARK_ACTION,
      () => `cd "$GITHUB_WORKSPACE" && ark-check --strict-merge --root ${root}`
    );
  }
  return lines.join('\n');
}

function workflowJobSections(content) {
  const lines = String(content).split('\n');
  const jobsIndex = lines.findIndex((line) =>
    /^\s*(?:"jobs"|'jobs'|jobs):\s*(?:#.*)?$/.test(line)
  );
  if (jobsIndex < 0) return { lines, jobs: [] };
  const jobsIndent = lines[jobsIndex].match(/^\s*/)?.[0].length ?? 0;
  let jobIndent = null;
  let jobsEnd = lines.length;
  const headers = [];
  for (let index = jobsIndex + 1; index < lines.length; index += 1) {
    if (!lines[index].trim() || /^\s*#/.test(lines[index])) continue;
    const indent = lines[index].match(/^\s*/)?.[0].length ?? 0;
    if (indent <= jobsIndent) {
      jobsEnd = index;
      break;
    }
    const header = lines[index].match(
      /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+)):\s*(?:#.*)?$/
    );
    if (!header) continue;
    jobIndent ??= indent;
    if (indent === jobIndent) {
      headers.push({ id: header[1] ?? header[2] ?? header[3], start: index });
    }
  }
  const jobs = headers.map((header, index) => {
    const end = headers[index + 1]?.start ?? jobsEnd;
    const propertyIndents = lines
      .slice(header.start + 1, end)
      .filter((line) => line.trim() && !/^\s*#/.test(line))
      .map((line) => line.match(/^\s*/)?.[0].length ?? 0)
      .filter((indent) => indent > Number(jobIndent));
    return {
      ...header,
      end,
      propertyIndent:
        propertyIndents.length > 0 ? Math.min(...propertyIndents) : Number(jobIndent) + 2,
    };
  });
  return { lines, jobs };
}

function jobProperty(lines, job, name) {
  const matcher = new RegExp(
    `^\\s*(?:"${name}"|'${name}'|${name}):\\s*(.*?)\\s*(?:#.*)?$`,
    'i'
  );
  for (let index = job.start + 1; index < job.end; index += 1) {
    if ((lines[index].match(/^\s*/)?.[0].length ?? 0) !== job.propertyIndent) continue;
    const match = lines[index].match(matcher);
    if (match) return { index, value: match[1].trim() };
  }
  return null;
}

function unquoteYamlScalar(value) {
  const text = String(value).trim();
  const match = text.match(/^(['"])(.*)\1$/);
  return match ? match[2].trim() : text;
}

function isGuaranteedJobCondition(value) {
  const text = unquoteYamlScalar(value);
  return (
    /^(?:\$\{\{\s*)?always\(\)(?:\s*\}\})?$/i.test(text) ||
    /^(?:true|\$\{\{\s*true\s*\}\})$/i.test(text)
  );
}

function neutralizeSkippableJobControls(content) {
  const { lines, jobs } = workflowJobSections(content);
  for (const job of jobs) {
    const condition = jobProperty(lines, job, 'if');
    if (condition && !isGuaranteedJobCondition(condition.value)) {
      lines[condition.index] = lines[condition.index].replace(
        /^(\s*(?:"if"|'if'|if):\s*).*$/i,
        '$1true'
      );
    }
    const continuation = jobProperty(lines, job, 'continue-on-error');
    if (continuation && !/^['"]?false['"]?$/i.test(unquoteYamlScalar(continuation.value))) {
      lines[continuation.index] = lines[continuation.index].replace(
        /^(\s*(?:"continue-on-error"|'continue-on-error'|continue-on-error):\s*).*$/i,
        '$1false'
      );
    }
  }
  return lines.join('\n');
}

function workflowRunsArkAction(content, projectDir) {
  return arkActionSteps(String(content).split('\n')).some(({ root }) => {
    const directory = resolveRunDirectory('.', root);
    return directory === null ? projectDir === '.' : directory === projectDir;
  });
}

/** True when an `if:` that can skip the check is what keeps the workflow from being a merge line. */
function onlyAnIfBreaksTheGate(root, relativePath) {
  const content = ciWorkflowFiles(root).find((workflow) => workflow.path === relativePath)?.text ?? '';
  const canSkip = (value) => value !== undefined && !isGuaranteedJobCondition(value);
  const { lines, jobs } = workflowJobSections(content);
  if (jobs.some((job) => canSkip(jobProperty(lines, job, 'if')?.value))) {
    const visible = neutralizeSkippableJobControls(withFailClosedArkActions(content));
    const runs = enforcingArkRunText(visible, architectureScript(root), projectDirInRepository(root));
    if (FAIL_CLOSED_ARK_FLAG.test(runs)) return true;
  }
  return arkActionSteps(lines).some(({ block }) =>
    canSkip(block.match(/^\s*(?:-\s+)?if:\s*(.*?)\s*(?:#.*)?$/m)?.[1])
  );
}

/**
 * Presence vs fail-closed. A skippable `if:` still means the YAML exists.
 * `failClosed` matches `hasArkWorkflow` (merge line). `present` is any
 * ark-check / arkgate action workflow, including draft-skip jobs.
 */
export function inspectArkCiGate(root) {
  const failClosedFiles = [];
  const presentFiles = [];
  const declaredScript = architectureScript(root);
  const projectDir = projectDirInRepository(root);
  const failClosedScript = isFailClosedArchitectureScript(declaredScript, projectDir)
    ? declaredScript
    : '';
  for (const { path: relativePath, text: content } of ciWorkflowFiles(root)) {
    // The shared analyzer proves `needs:` chains (github-enforcement.mjs), so this
    // file-level view and doctor merge-gate evidence cannot disagree.
    const prepared = withFailClosedArkActions(content);
    const failClosed = FAIL_CLOSED_ARK_FLAG.test(
      enforcingArkRunText(prepared, failClosedScript, projectDir)
    );
    const visible = neutralizeSkippableJobControls(prepared);
    const present =
      failClosed ||
      runsArkCheck(visible, declaredScript, projectDir) ||
      workflowRunsArkAction(content, projectDir);
    if (failClosed) failClosedFiles.push(relativePath);
    if (present) presentFiles.push(relativePath);
  }
  const vercel = inspectVercelCiGate(root);
  if (vercel.present) {
    presentFiles.push('turbo.json');
    if (vercel.failClosed) failClosedFiles.push('turbo.json');
  }
  return {
    failClosed: failClosedFiles.length > 0,
    present: presentFiles.length > 0,
    failClosedFiles,
    presentFiles,
    workflowFile:
      presentFiles.find((file) => !failClosedFiles.includes(file)) ??
      presentFiles[0] ??
      null,
  };
}

export function hasArkWorkflow(root) {
  return inspectArkCiGate(root).failClosed;
}

export function ciNotFailClosed(root) {
  const ci = inspectArkCiGate(root);
  if (!ci.present || ci.failClosed) return null;
  const workflowFile = ci.workflowFile;
  const named = workflowFile || REQUIRED_GATE_WORKFLOW;
  if (workflowFile === 'turbo.json') {
    return {
      error: CI_NOT_FAIL_CLOSED_ERROR,
      workflowFile,
      workflowFiles: ci.presentFiles,
      nextAction:
        'Add --strict-merge to the package.json script invoked by turbo.json, or write .ark/adoption-stance.json with stance: advisory-only',
      message:
        'CI is not fail-closed. Vercel CI task in turbo.json runs ark-check without --strict-merge / --strict / --require-gates.',
    };
  }
  if (!onlyAnIfBreaksTheGate(root, workflowFile)) {
    return {
      error: CI_NOT_FAIL_CLOSED_ERROR,
      workflowFile,
      workflowFiles: ci.presentFiles,
      nextAction: `Run ark-check --strict-merge in ${named} in a step that fails the job, or write .ark/adoption-stance.json with stance: advisory-only`,
      message: `CI is not fail-closed. Workflow ${named} runs ark-check, but no step with --strict-merge, --strict or --require-gates fails the job.`,
    };
  }
  return {
    error: CI_NOT_FAIL_CLOSED_ERROR,
    workflowFile,
    workflowFiles: ci.presentFiles,
    nextAction: `Remove the skippable if: in ${named}, or write .ark/adoption-stance.json with stance: advisory-only`,
    message: `CI is not fail-closed. Workflow ${named} runs ark-check but a skippable if: is not a merge line.`,
  };
}

/** The missing-workflow line. Below the repository top it also says which workflow counts. */
function requiredWorkflowGate(root) {
  const projectDir = projectDirInRepository(root);
  if (projectDir === '.') return REQUIRED_GATE_WORKFLOW;
  return (
    `${REQUIRED_GATE_WORKFLOW} for ${projectDir}, at the top of the Git repository ` +
    `(GitHub does not read ${projectDir}/.github/workflows; use working-directory: ${projectDir} ` +
    `or --root ${projectDir}, because a path from a variable or a matrix is not proof)`
  );
}

export function missingGates(root) {
  const compactHost = compactRouterHost(root);
  const missing = [];
  if (!hasArkAgentsContract(root)) missing.push('AGENTS.md');
  for (const relativePath of misboundArkMcpFiles(root, compactHost)) {
    missing.push(`${relativePath} ark server bound to this project (repair it, or remove the optional entry)`);
  }
  if (compactHost && !hasCompactHostRegistration(root, compactHost)) {
    missing.push(`compact host registration (${compactHost})`);
  }
  if (!inspectArkCiGate(root).present) missing.push(requiredWorkflowGate(root));
  return missing;
}

export function ensureDirForFile(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

/**
 * True when AGENTS.md is wholly Ark-owned (header is Ark Enforcement).
 * Project guides that merely append an Ark section must remain non-Ark so --force
 * never wipes them.
 */
export function isArkAgentsContent(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const head = text.trimStart().slice(0, 120);
  return /^#\s*Ark(Gate)?\s+Enforcement\b/.test(head);
}

/**
 * True when AGENTS.md is the **library mother-repo** self-hosted guide (Identity block).
 * Never replace with the consumer install template — even under `--force`.
 */
export function isSelfHostedLibraryAgents(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  return (
    /##\s*Identity\s*[—\-–-]\s*read this first/i.test(text) ||
    /mother\s*\/\s*canonical development repository/i.test(text) ||
    /Git\s*\/\s*clone only/i.test(text)
  );
}

export function writeTemplate(root, relativePath, content, force) {
  const fullPath = path.join(root, relativePath);
  if (relativePath === 'AGENTS.md' && fs.existsSync(fullPath)) {
    let existing = '';
    try {
      existing = fs.readFileSync(fullPath, 'utf8');
    } catch {
      existing = '';
    }
    // Library authoring tree: keep Identity + 4-layer dogfood contract forever.
    if (existing && isSelfHostedLibraryAgents(existing)) {
      return { relativePath, status: 'skipped-self-hosted' };
    }
    if (existing && !isArkAgentsContent(existing)) {
      // Never replace a project-owned AGENTS.md — even with --force.
      // Merge the Ark section once when missing so start / install-agent-gates
      // leave a contract doctor accepts (issue #210). Subsequent runs leave it.
      const hasArkSection =
        /#\s*Ark(Gate)?\s+Enforcement\b/.test(existing) ||
        /ark\.config\.json is authoritative/i.test(existing);
      if (isArkAgentsContent(content) && !hasArkSection) {
        try {
          const merged = `${existing.replace(/\s*$/, '')}\n\n---\n\n${content}`;
          ensureDirForFile(fullPath);
          fs.writeFileSync(fullPath, merged);
          return { relativePath, status: 'merged' };
        } catch {
          return { relativePath, status: 'failed' };
        }
      }
      return { relativePath, status: 'skipped-non-ark' };
    }
    if (!force && isArkAgentsContent(existing)) {
      return { relativePath, status: 'skipped' };
    }
  } else if (fs.existsSync(fullPath) && !force) {
    return { relativePath, status: 'skipped' };
  }
  try {
    ensureDirForFile(fullPath);
    fs.writeFileSync(fullPath, content);
    return { relativePath, status: 'written' };
  } catch {
    return { relativePath, status: 'failed' };
  }
}
