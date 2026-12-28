/**
 * The project files that Ark generates, and how a shared host file merges with its template.
 * Install and `ark upgrade` both read it. It imports neither, so neither has to load the other.
 */
import { projectDirInRepository } from './ci-workflow-files.mjs';
import {
  agentInstructions,
  codexTomlSnippet,
  compactAgentInstructions,
  cursorRule,
  detectCiNode,
  githubWorkflow,
  instructionRule,
  packageManager,
} from './ci-and-commands.mjs';
import { detectDeployPathQuality } from './deploy-path.mjs';
import { CLAUDE_STYLE_HOOK_FILES } from './gate-files.mjs';
import {
  addMissingArkHooks,
  mergeAntigravityArkHook,
  mergeClaudeStyleArkHooks,
  mergeCursorArkHook,
} from './hook-merge.mjs';
import {
  antigravityHooks,
  claudeSettings,
  codexHooks,
  cursorHooks,
  grokHooks,
} from './hook-templates.mjs';
import {
  SKILL_TOOL_TARGETS,
  arkPackageVersion,
  canonicalSkillPath,
  skillTemplates,
  stampSkill,
  usesCanonicalSkillCatalog,
} from './skill-install.mjs';

export const GENERATED_WORKFLOW = '.github/workflows/ark-check.yml';

/**
 * Canonical, side-effect-free catalog of project assets emitted by the gate installer.
 * Upgrade consumes this same allowlist; a manifest can record identities but can never
 * introduce a new write path. MCP registrations are not assets: see mcp-registration.mjs.
 */
export function buildManagedAssetCatalog({
  root,
  tools,
  compact = false,
  skillsOnly = false,
  codexMcpSnippet = false,
}) {
  const selectedTools = tools instanceof Set ? tools : new Set(tools ?? []);
  const assets = [];
  // Path-keyed: codex + antigravity both target `.agents/skills/*/SKILL.md` (and
  // antigravity + gemini share GEMINI.md). Duplicate plan entries caused apply to
  // write once then fail the second pre-image assert (field: web-predial-ar).
  const byPath = new Map();
  const add = (relativePath, content, kind = 'gate', scope = 'whole-file') => {
    const existing = byPath.get(relativePath);
    if (existing) {
      // Shared destinations (codex+antigravity skills, antigravity+gemini GEMINI.md)
      // must agree on bytes; silent first-wins would hide divergent host templates.
      if (existing.content !== content || existing.kind !== kind || existing.scope !== scope) {
        throw new Error(
          `managed asset catalog conflict at ${JSON.stringify(relativePath)}: ` +
            `hosts produced different content/kind/scope for the same path`
        );
      }
      return;
    }
    const asset = {
      relativePath,
      content,
      kind,
      scope,
      templateId: `${kind}:${relativePath}`,
    };
    byPath.set(relativePath, asset);
    assets.push(asset);
  };

  if (!skillsOnly) {
    const compactHost = compact ? [...selectedTools][0] ?? null : null;
    add(
      'AGENTS.md',
      compact ? compactAgentInstructions(root, compactHost) : agentInstructions(root)
    );
    // GitHub does not read a workflow below the repository top: see repositoryTopWorkflow.
    if (projectDirInRepository(root) === '.') {
      add(
        GENERATED_WORKFLOW,
        githubWorkflow(packageManager(root), detectCiNode(root), detectDeployPathQuality(root))
      );
    }
    if (selectedTools.has('cursor')) {
      add('.cursor/hooks.json', cursorHooks(root));
      if (!compact) add('.cursor/rules/ark.mdc', cursorRule(root));
    }
    if (selectedTools.has('claude')) add('.claude/settings.json', claudeSettings(root));
    if (selectedTools.has('codex')) {
      add('.codex/hooks.json', codexHooks(root));
      if (!compact && codexMcpSnippet) add('docs/ark-codex-config.toml', codexTomlSnippet(root));
    }
    if (selectedTools.has('grok')) add('.grok/hooks/ark-write-gate.json', grokHooks(root));
    if (selectedTools.has('antigravity')) {
      add('.agents/hooks.json', antigravityHooks(root));
      // Still useful for Gemini CLI / legacy Gemini consumers sharing the tree.
      add('GEMINI.md', instructionRule(root));
    }
    if (selectedTools.has('windsurf')) add('.windsurf/rules/ark.md', instructionRule(root));
    if (selectedTools.has('cline')) add('.clinerules/ark.md', instructionRule(root));
    if (selectedTools.has('copilot')) {
      add('.github/copilot-instructions.md', instructionRule(root));
    }
    if (selectedTools.has('kiro')) add('.kiro/steering/ark.md', instructionRule(root));
    if (selectedTools.has('roo')) add('.roo/rules/ark.md', instructionRule(root));
    if (selectedTools.has('continue')) add('.continue/rules/ark.md', instructionRule(root));
    if (selectedTools.has('gemini')) add('GEMINI.md', instructionRule(root));
  }

  const version = arkPackageVersion();
  const skills = skillTemplates().map(([name, content]) => [name, stampSkill(content, version)]);
  const skillPaths = new Set();
  if (!compact) {
    const skillTools = [...selectedTools].filter((tool) => SKILL_TOOL_TARGETS[tool]);
    const writeCanonical = skillTools.some((tool) => usesCanonicalSkillCatalog(tool));
    if (writeCanonical) {
      for (const [name, content] of skills) {
        const relativePath = canonicalSkillPath(name);
        skillPaths.add(relativePath);
        add(relativePath, content, 'skill');
      }
    }
    for (const tool of skillTools) {
      if (usesCanonicalSkillCatalog(tool)) continue;
      const target = SKILL_TOOL_TARGETS[tool];
      for (const [name, content] of skills) {
        const relativePath = target(name);
        skillPaths.add(relativePath);
        add(relativePath, content, 'skill');
      }
    }
  }
  return { assets, skills, skillPaths, version };
}

/**
 * Shared host files Ark merges into (keeps sibling servers / hooks / keys, and a hook launcher of
 * the project). `force` also puts the generated hook arguments back.
 */
export function mergeableGateFile(relativePath, force) {
  if (relativePath === '.grok/hooks/ark-write-gate.json' && !force) {
    return { fn: (existing, generated) => addMissingArkHooks(relativePath, existing, generated) ?? existing };
  }
  const merge = (fn) => (existing, generated) => fn(existing, generated, { resetArgs: Boolean(force) });
  if (relativePath === '.cursor/hooks.json') return { fn: merge(mergeCursorArkHook), forceReplaces: false };
  if (relativePath === '.agents/hooks.json') return { fn: merge(mergeAntigravityArkHook), forceReplaces: false };
  if (CLAUDE_STYLE_HOOK_FILES.includes(relativePath) || relativePath === '.grok/hooks/ark-write-gate.json') {
    return { fn: merge(mergeClaudeStyleArkHooks), forceReplaces: true };
  }
  return null;
}
