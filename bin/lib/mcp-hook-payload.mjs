/**
 * Host PreToolUse payload mapping (Claude/Grok/Cursor/Antigravity/Codex).
 */
import fs from 'node:fs';
import path from 'node:path';
import { codexPatchTargets } from './codex-patch.mjs';
import { canonicalPathLoose, isInOtherProject, nearestConfigRoot, relativeToHookRoot } from './hook-paths.mjs';

/**
 * Map Google Antigravity write tools (PascalCase args) onto Claude Write/Edit/MultiEdit:
 * `write_file` / `edit_file`, and the retired names of the same tools.
 * @returns {{ toolName: string, toolInput: object }|null}
 */
export function mapAntigravityToolCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return null;
  const name = toolCall.name ?? '';
  const args = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  const filePath = args.Path ?? args.TargetFile ?? args.targetFile ?? args.file_path ?? args.path;
  if (name === 'write_file') {
    return {
      toolName: 'Write',
      toolInput: {
        file_path: filePath,
        content: args.Content ?? args.content ?? '',
        append: args.Append === true || args.append === true,
      },
      operation: 'write_file',
    };
  }
  if (name === 'edit_file') {
    return {
      toolName: 'Edit',
      toolInput: {
        file_path: filePath,
        old_string: args.Target ?? args.target ?? args.old_string ?? '',
        new_string: args.Replacement ?? args.replacement ?? args.new_string ?? '',
      },
      operation: 'edit_file',
    };
  }
  if (name === 'write_to_file') {
    return {
      toolName: 'Write',
      toolInput: {
        file_path: filePath,
        content: args.CodeContent ?? args.codeContent ?? args.content ?? '',
      },
      operation: 'write_to_file',
    };
  }
  if (name === 'replace_file_content') {
    return {
      toolName: 'Edit',
      toolInput: {
        file_path: filePath,
        old_string: args.TargetContent ?? args.targetContent ?? args.old_string ?? '',
        new_string: args.ReplacementContent ?? args.replacementContent ?? args.new_string ?? '',
        replace_all: Boolean(args.AllowMultiple ?? args.allowMultiple),
      },
      operation: 'replace_file_content',
    };
  }
  if (name === 'multi_replace_file_content') {
    const chunks = Array.isArray(args.ReplacementChunks)
      ? args.ReplacementChunks
      : Array.isArray(args.replacementChunks)
        ? args.replacementChunks
        : [];
    return {
      toolName: 'MultiEdit',
      toolInput: {
        file_path: filePath,
        edits: chunks.map((chunk) => ({
          old_string: chunk?.TargetContent ?? chunk?.targetContent ?? chunk?.old_string ?? '',
          new_string:
            chunk?.ReplacementContent ?? chunk?.replacementContent ?? chunk?.new_string ?? '',
          replace_all: Boolean(chunk?.AllowMultiple ?? chunk?.allowMultiple),
        })),
      },
      operation: 'multi_replace_file_content',
    };
  }
  return {
    toolName: name,
    toolInput: { ...args, file_path: filePath },
    operation: name,
  };
}

/** The Cursor host marks every hook process it starts with one of these variables. */
export function isCursorHost(env = process.env) {
  return Boolean(env.CURSOR_PROJECT_DIR) || Boolean(env.CURSOR_VERSION);
}

/**
 * Normalize agent PreToolUse payloads.
 * Claude Code: { tool_name, tool_input: { file_path, content | old_string/new_string } }
 * Grok Build:  { toolName, toolInput:  { file_path, content | old_string/new_string } }
 *              (aliases Write/Edit/MultiEdit → write/search_replace; matcher keeps both)
 * Antigravity: { toolCall: { name, args: { TargetFile, CodeContent, … } } }
 * Cursor:      { tool_name, tool_input, hook_event_name?, workspace_roots? }
 *              Write uses `contents`; StrReplace maps to Edit (path/old_string/new_string).
 * Codex:       { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch..." } }
 */
export function normalizeHookPayload(
  payload,
  grokHookEvent = Boolean(process.env.GROK_HOOK_EVENT),
  cursorHost = isCursorHost()
) {
  const antigravityStyle =
    payload != null && typeof payload === 'object' && 'toolCall' in payload;
  if (antigravityStyle) {
    const mapped = mapAntigravityToolCall(payload.toolCall);
    const filePath =
      mapped?.toolInput?.file_path ??
      mapped?.toolInput?.filePath ??
      mapped?.toolInput?.path ??
      mapped?.toolInput?.target_file;
    return {
      toolName: mapped?.toolName ?? '',
      toolInput: { ...(mapped?.toolInput ?? {}), file_path: filePath },
      grokStyle: true, // decision JSON on stdout (deny)
      antigravityStyle: true,
      cursorStyle: false,
      operation: mapped?.operation ?? mapped?.toolName ?? null,
    };
  }

  const rawName = payload?.tool_name ?? payload?.toolName ?? '';
  const toolInputRaw = payload?.tool_input ?? payload?.toolInput ?? {};
  const toolInput =
    toolInputRaw && typeof toolInputRaw === 'object'
      ? { ...toolInputRaw }
      : // Cursor ApplyPatch: the patch itself is the tool input.
        { ...(typeof toolInputRaw === 'string' ? { patch: toolInputRaw } : {}) };
  // Cursor Write uses `contents`; Claude/Grok use `content`.
  if (toolInput.content == null && typeof toolInput.contents === 'string') {
    toolInput.content = toolInput.contents;
  }
  const nameMap = {
    Write: 'Write',
    write: 'Write',
    Edit: 'Edit',
    search_replace: 'Edit',
    StrReplace: 'Edit',
    MultiEdit: 'MultiEdit',
    ApplyPatch: 'ApplyPatch',
    apply_patch: 'ApplyPatch',
    write_to_file: 'Write',
    replace_file_content: 'Edit',
    multi_replace_file_content: 'MultiEdit',
  };
  const toolName = nameMap[rawName] ?? rawName;
  const filePath =
    toolInput.file_path ?? toolInput.filePath ?? toolInput.path ?? toolInput.target_file;
  const cursorStyle =
    cursorHost ||
    (payload != null &&
      typeof payload === 'object' &&
      (payload.hook_event_name === 'preToolUse' ||
        Array.isArray(payload.workspace_roots) ||
        rawName === 'StrReplace' ||
        (rawName === 'Write' && typeof toolInputRaw?.contents === 'string')));
  return {
    toolName,
    toolInput: { ...toolInput, file_path: filePath },
    // Grok-style camelCase (or GROK_HOOK_EVENT) → also emit deny JSON on stdout.
    grokStyle:
      grokHookEvent ||
      (payload != null && typeof payload === 'object' && 'toolName' in payload),
    antigravityStyle: false,
    cursorStyle,
    operation: rawName === 'StrReplace' ? 'StrReplace' : null,
  };
}

/** Directory the host resolves relative targets against, or null when the payload has none. */
export function hookPayloadCwd(payload) {
  const cwd = payload?.cwd;
  return typeof cwd === 'string' && cwd.trim() ? path.resolve(cwd.trim()) : null;
}

/**
 * Compute the file content a Write/Edit/MultiEdit is about to produce. Edits are applied
 * to the CURRENT on-disk file so the gate judges the real post-edit state, not the edit
 * snippet out of context. Replacement uses a function argument so `$&`-style sequences in
 * generated code are inserted literally, never interpreted as replacement patterns.
 * Hosts send LF text for a CRLF file, so the match ignores that difference.
 * `onUnapplied` runs once when some `old_string` is not in the file. A Write with `append` keeps
 * the current text.
 */
export function proposedSource(toolName, toolInput, onUnapplied) {
  const written = toolInput.content ?? toolInput.contents;
  if (toolName === 'Write' && toolInput.append !== true) return written;

  let text = '';
  try {
    text = fs.readFileSync(toolInput.file_path, 'utf8');
  } catch {
    // New file created via Edit: fall through with an empty base.
  }
  if (toolName === 'Write') return typeof written === 'string' ? text + written : written;
  const toLf = (value) => String(value).replace(/\r\n/g, '\n');
  const crlf = text.includes('\r\n');
  text = toLf(text);
  let unapplied = false;
  const edits = toolName === 'MultiEdit' ? toolInput.edits ?? [] : [toolInput];
  for (const edit of edits) {
    const from = toLf(edit.old_string ?? '');
    const to = toLf(edit.new_string ?? '');
    if (from === '') {
      text = to;
    } else if (!text.includes(from)) {
      unapplied = true;
    } else if (edit.replace_all) {
      text = text.split(from).join(to);
    } else {
      text = text.replace(from, () => to);
    }
  }
  if (unapplied) onUnapplied?.();
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}

/** The answer of one hook evaluation, kept instead of printed. */
export function captureHookOutput() {
  const answer = { status: 0, stdout: '', stderr: '' };
  return {
    answer,
    output: {
      stdout: (value) => { answer.stdout += value; },
      stderr: (value) => { answer.stderr += value; },
      status: (value) => { answer.status = value; },
    },
  };
}

/** Antigravity PreToolUse requires stdout `decision` on every response (allow included). */
function emitAntigravityAllow(output, antigravityStyle) {
  if (!antigravityStyle) return;
  output.stdout(`${JSON.stringify({ decision: 'allow' })}\n`);
}

/** Cursor preToolUse accepts explicit allow; exit 0 alone also works. */
function emitCursorAllow(output, cursorStyle) {
  if (!cursorStyle) return;
  output.stdout(`${JSON.stringify({ permission: 'allow' })}\n`);
}

export function emitHostAllow(output, { antigravityStyle, cursorStyle }) {
  emitAntigravityAllow(output, antigravityStyle);
  emitCursorAllow(output, cursorStyle);
}

/**
 * The answer as the host reads it. Antigravity ignores the decision of a hook that exits non-zero
 * and lets the tool run, so a deny for it is JSON with exit 0, and only with the two documented
 * fields: the repair goes in the reason. The other hosts block on exit 2.
 */
export function hostAnswer(answer, hookInput) {
  if (answer.status !== 2) return answer;
  let payload;
  try {
    payload = JSON.parse(hookInput);
  } catch {
    return answer;
  }
  if (!normalizeHookPayload(payload).antigravityStyle) return answer;
  const { reason = answer.stderr.trim(), autoPatch } = answer.stdout.trim() ? JSON.parse(answer.stdout) : {};
  const repair = autoPatch ? `\nARK_AUTOPATCH_JSON:${JSON.stringify(autoPatch)}` : '';
  return { ...answer, stdout: `${JSON.stringify({ decision: 'deny', reason: reason + repair })}\n`, status: 0 };
}

/** Host-native deny envelopes. Exit 2 is still set by the caller; see `hostAnswer`. */
export function emitHostDeny(output, { antigravityStyle, cursorStyle, grokStyle, message, file }) {
  const text = String(message || '').endsWith('\n') ? String(message) : `${message}\n`;
  output.stderr(text);
  if (antigravityStyle || grokStyle) {
    output.stdout(`${JSON.stringify({ decision: 'deny', reason: String(message || '').trim() })}\n`);
  }
  if (cursorStyle) {
    output.stdout(
      JSON.stringify({
        permission: 'deny',
        agent_message: String(message || '').trim(),
        user_message: `ArkGate blocked write to ${file || 'this file'}`,
      }) + '\n'
    );
  }
}

/** File-local twin of CONFIG_UNCLASSIFIED_FILES — included, no layer, write must not land. */
export function unclassifiedIncludedWriteDeny(relativePath) {
  const file = String(relativePath || 'this file');
  return {
    ruleId: 'CONFIG_UNCLASSIFIED_FILES',
    message: `${file} is included but matches no layer, so import rules will not run on it.`,
    nextAction:
      'Put it in a layer folder with /ark-place, or extend layer patterns / narrow include.',
  };
}

/** File-local twin of CONFIG_LAYER_MISSING_OWNER — required owners, this house has none. */
export function unownedLayerWriteDeny(relativePath, layerName) {
  const file = String(relativePath || 'this file');
  const house = String(layerName || 'this layer');
  return {
    ruleId: 'CONFIG_LAYER_MISSING_OWNER',
    message: `${file} is in ${house}, and that folder has no owner.`,
    nextAction: `Add a GitHub handle or email to ${house}'s owners in ark.config.json (/ark-adopt).`,
  };
}

/**
 * Fail-closed write when requireLayerOwners is on and this house has no owners.
 * Silent when the flag is off, the layer is reserved, or owners are present.
 */
export function requiredOwnerWriteDeny(config, layerName, relativePath) {
  if (config?.requireLayerOwners !== true || !layerName) return null;
  const layer = (config.layers ?? []).find((entry) => entry?.name === layerName);
  if (!layer) return null;
  if (layer.optional === true || layer.reserved === true || layer.allowEmpty === true) return null;
  const owners = Array.isArray(layer.owners)
    ? layer.owners.filter((entry) => typeof entry === 'string' && entry.length > 0)
    : [];
  if (owners.length > 0) return null;
  return unownedLayerWriteDeny(relativePath, layerName);
}

/**
 * Socket-style write-gate deny: two lines first. Pass/fail, no score.
 * Rule id stays on a following line, not the first sentence.
 */
export function formatWriteGateDeny({ file, reason, ruleId, nextAction, extraLines = [] }) {
  const target = file || 'this write';
  const why = String(reason || 'a bad import — the write doesn’t land').replace(/\s+/g, ' ').trim();
  // Import-plane denies keep the short "move / place" line unless the rule's own action
  // already says that. Extra planes (ArkRules, ArkRun, ArkOrder, invariants, policy, gate
  // availability) and missing evidence are not import problems: their own action is the only
  // right one.
  const extraPlane =
    /^(ARKRULE_|ARKRUN_|ARKORDER_|INVARIANT_|WRITE_GATE_|POLICY_|PARSE_|TSCONFIG_|RESOLVER_|MODULE_|EVIDENCE_)/.test(String(ruleId ?? ''));
  const next =
    nextAction && (extraPlane || /place|move|import|port/i.test(nextAction))
      ? nextAction
      : 'Move the import or run /ark-place. Do not weaken ark.config.json.';
  const lines = [`blocked ${target} — ${why}`, `Next: ${next}`];
  if (ruleId) lines.push(`[${ruleId}]`);
  for (const extra of extraLines) {
    if (extra) lines.push(extra);
  }
  return lines.join('\n');
}

/**
 * Fail-closed envelope for the one-shot PreToolUse hook (`ark-mcp --hook`).
 *
 * Claude Code, Grok Build, and Codex treat any exit code other than 2 as a
 * non-blocking error: the write lands. When the write gate itself cannot run
 * (ark.config.json missing / unparsable / invalid, a referenced ArkRules file
 * missing, dist/ missing or broken), exiting 1 would silently turn the hard
 * write gate off. "No checker, no write": governed source writes are denied
 * with the host's blocking contract instead.
 *
 * Plumbing cases stay fail-open, exactly like the healthy hook: no stdin or a
 * malformed payload, non-file tools, non-source files (so ark.config.json itself
 * can still be repaired), files outside the root, and node_modules.
 *
 * This section (like the whole module) must not import dist/ or the MCP runtime — it runs precisely when
 * those are the broken part.
 */
const FAIL_CLOSED_SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/** Same root resolution as the runtime: --root, then the first non-empty --root-env var. */
export function hookRootFromArgv(argv, env = process.env, cwd = process.cwd()) {
  let root = cwd;
  const rootEnv = [];
  for (let index = 2; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--root' && argv[index + 1]) root = path.resolve(argv[++index]);
    else if (value === '--root-env' && argv[index + 1]) {
      rootEnv.push(
        ...String(argv[++index])
          .split(',')
          .map((name) => name.trim())
          .filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
      );
    }
  }
  for (const name of rootEnv) {
    const value = env[name];
    if (typeof value === 'string' && value.trim() !== '') return path.resolve(value.trim());
  }
  return root;
}

function hookArgvConfig(argv) {
  let config = 'ark.config.json';
  let explicit = false;
  for (let index = 2; index < argv.length; index += 1) {
    if (argv[index] === '--config' && argv[index + 1]) {
      config = argv[++index];
      explicit = true;
    }
  }
  return { config, explicit };
}

async function contractReaches(root, config, file) {
  // Loaded only for a nested contract: the resident hook path must stay light.
  const [{ readArkConfig }, { isGovernedLocation }] = await Promise.all([
    import('./mcp-contract.mjs'),
    import('./scan-files.mjs'),
  ]);
  let contract;
  try {
    contract = readArkConfig(path.join(root, config), { required: true });
  } catch {
    // The run for this root reports the broken contract and fails closed.
    return true;
  }
  return isGovernedLocation(relativeToHookRoot(root, file), contract);
}

/**
 * Directories that a payload names for the session itself: `cwd`, then the workspaces (Cursor
 * `workspace_roots`, Antigravity `workspacePaths`, Grok `workspaceRoot`).
 */
function sessionDirectories(payload) {
  const cwd = hookPayloadCwd(payload);
  const workspaces = [payload.workspace_roots, payload.workspacePaths, payload.workspaceRoot].flat();
  return [
    ...(cwd ? [cwd] : []),
    ...workspaces.filter((item) => typeof item === 'string' && item.trim()).map((item) => path.resolve(item)),
  ];
}

/** Every directory of the session, the `--root-env` project included, and the contract above each. */
export function discoverSessionRoots(argv, payload, env = process.env, cwd = process.cwd()) {
  const base = hookRootFromArgv(argv, env, cwd);
  const { config } = hookArgvConfig(argv);
  const directories = [...new Set([...sessionDirectories(payload), base])].filter((item) => fs.existsSync(item));
  const roots = path.isAbsolute(config)
    ? fs.existsSync(config) ? [base] : []
    : directories.map((directory) => nearestConfigRoot(directory, config)).filter(Boolean);
  return { config, directories, roots: [...new Set(roots)] };
}

/**
 * Roots of the contracts that judge a write to `file`. The nearest config is the authority (#397:
 * a sibling worktree answers to its own contract). The contract of the session judges too, and
 * comes first, when its `include` reaches the file: a second config below it does not take the
 * file out of it.
 */
async function contractRootsOf(file, base, config) {
  const nearest = nearestConfigRoot(path.dirname(file), config);
  if (!nearest) return [];
  const session = nearestConfigRoot(base, config);
  if (
    !session ||
    canonicalPathLoose(session) === canonicalPathLoose(nearest) ||
    relativeToHookRoot(session, file) === null ||
    isInOtherProject(session, file, config) ||
    !(await contractReaches(session, config, file))
  ) {
    return [nearest];
  }
  return [session, nearest];
}

/**
 * Hook project roots, from the written files. Without a file in an Ark project: the first config
 * at or above `cwd`, `workspace_roots`, then the argv / `--root-env` root, the way `ark-check`
 * walks up. A patch can name files of several projects: `roots` has each of them, and each
 * contract must allow the write. `root` is the first.
 * `configFound: false` means the write is not inside any Ark project. `directory` is where the
 * relative paths of the payload start: its `cwd`, or the directory of the hook if that is in the
 * argv root, or that root.
 * @returns {Promise<{ root: string, roots: string[], directory: string, configFound: boolean, configExplicit: boolean }>}
 */
export async function discoverHookRoot({
  argv,
  hookInput,
  env = process.env,
  cwd = process.cwd(),
  grokHookEvent = Boolean(process.env.GROK_HOOK_EVENT),
}) {
  const base = hookRootFromArgv(argv, env, cwd);
  const { config, explicit } = hookArgvConfig(argv);
  let payload;
  try {
    payload = JSON.parse(hookInput ?? '');
  } catch {
    payload = undefined;
  }
  const directory =
    hookPayloadCwd(payload) ?? (relativeToHookRoot(base, cwd) === null ? base : cwd);
  const result = (roots, configFound) => ({
    root: roots[0],
    roots,
    directory,
    configFound,
    configExplicit: explicit,
  });
  if (path.isAbsolute(config)) return result([base], fs.existsSync(config));

  const directories = [];
  if (payload && typeof payload === 'object') {
    const roots = new Map();
    for (const target of hookPayloadTargets(normalizeHookPayload(payload, grokHookEvent)) ?? []) {
      if (typeof target !== 'string' || !target) continue;
      const file = path.resolve(directory, target);
      for (const root of await contractRootsOf(file, base, config)) {
        const identity = canonicalPathLoose(root);
        if (!roots.has(identity)) roots.set(identity, root);
      }
    }
    if (roots.size > 0) return result([...roots.values()], true);
    directories.push(...sessionDirectories(payload));
  }
  for (const directory of [...directories, base]) {
    const [root] = await contractRootsOf(path.join(directory, 'source.ts'), base, config);
    if (root) return result([root], true);
  }
  return result([base], false);
}

/** The payload with its `directory` as `cwd`, so that each later step reads one path in one way. */
export function withHookCwd(hookInput, directory) {
  try {
    const payload = JSON.parse(hookInput);
    if (hookPayloadCwd(payload)) return hookInput;
    return JSON.stringify({ ...payload, cwd: directory });
  } catch {
    return hookInput;
  }
}

/**
 * The write is outside any Ark project (no config found from the hook root or the
 * payload): ArkGate does not govern it, so the hook allows it.
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
export function hookOutsideArkProjectResponse({ hookInput, config = 'ark.config.json', grokHookEvent }) {
  const { answer, output } = captureHookOutput();
  let payload;
  try {
    payload = JSON.parse(hookInput ?? '');
  } catch {
    return answer;
  }
  emitHostAllow(output, normalizeHookPayload(payload, grokHookEvent));
  return {
    ...answer,
    stderr: `[ark-mcp] no ${config} found for this write; ArkGate does not govern it.\n`,
  };
}

/** Text of a patch payload: `command` in current Codex, the other fields in older hosts. */
export function patchText(toolInput) {
  const patch = toolInput.command ?? toolInput.patch ?? toolInput.input ?? toolInput.content;
  return Array.isArray(patch)
    ? patch.find((part) => typeof part === 'string' && part.includes('*** Begin Patch'))
    : patch;
}

/** File paths the hook payload would write, or null for non-file tools. */
function hookPayloadTargets(normalized) {
  const { toolName, toolInput } = normalized;
  if (toolName === 'ApplyPatch') {
    return codexPatchTargets(patchText(toolInput));
  }
  if (!['Write', 'Edit', 'MultiEdit'].includes(toolName)) return null;
  return typeof toolInput.file_path === 'string' ? [toolInput.file_path] : [];
}

function isGovernedCandidate(root, target) {
  if (!FAIL_CLOSED_SOURCE_FILE.test(target) || target.endsWith('.d.ts')) return false;
  const relative = relativeToHookRoot(root, target);
  if (relative === null) return false;
  return !relative.split(path.sep).includes('node_modules');
}

/**
 * Map an internal hook failure onto the host's blocking contract.
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
export function hookFailClosedResponse({ hookInput, error, root, grokHookEvent }) {
  const { answer, output } = captureHookOutput();
  let payload;
  try {
    payload = JSON.parse(hookInput ?? '');
  } catch {
    // Same as the healthy hook: no stdin / malformed payload never blocks.
    return answer;
  }
  const normalized = normalizeHookPayload(payload, grokHookEvent);
  const base = hookPayloadCwd(payload) ?? root;
  const targets = (hookPayloadTargets(normalized) ?? []).map((target) => path.resolve(base, target));
  const governed = targets.filter((target) => isGovernedCandidate(root, target));
  if (governed.length === 0) {
    emitHostAllow(output, normalized);
    return answer;
  }
  const reason = error instanceof Error ? error.message : String(error);
  const relative = relativeToHookRoot(root, governed[0]) ?? governed[0];
  const file = String(relative).split(path.sep).join('/');
  const message = formatWriteGateDeny({
    file,
    reason: `ArkGate write gate could not run: ${reason}`,
    ruleId: 'WRITE_GATE_UNAVAILABLE',
    nextAction:
      'Fix ark.config.json (or the ArkRules file it references), or run npm run build / reinstall arkgate from npm, then retry this write. No checker, no write — do not remove the hook to get past it.',
  });
  emitHostDeny(output, { ...normalized, message, file });
  return { ...answer, status: 2 };
}
