/**
 * Suggested improvements / what’s new after `ark upgrade` (advisory).
 *
 * Product capability list so consumers know what to try or inspect after
 * installing this package line. Always notAScore / never a gate input.
 * Pure constants — no git, no LLM, no invented residual.
 */

import { compareSemverCore } from './upgrade-package-decision.mjs';

export const UPGRADE_WHATS_NEW_SCHEMA_VERSION = '1.0';

/**
 * Closed list of post-upgrade suggestions for this product line.
 * Ids are stable for agents; titles/try/inspect are human-facing.
 *
 * @returns {{
 *   schemaVersion: typeof UPGRADE_WHATS_NEW_SCHEMA_VERSION,
 *   notAScore: true,
 *   neverGateInput: true,
 *   title: string,
 *   items: Array<{
 *     id: string,
 *     since: string,
 *     title: string,
 *     try: string,
 *     inspect: string,
 *     why: string,
 *   }>,
 * }}
 */
export function buildUpgradeWhatsNewSuggestions() {
  return {
    schemaVersion: UPGRADE_WHATS_NEW_SCHEMA_VERSION,
    notAScore: true,
    neverGateInput: true,
    title: 'Suggested improvements — try or inspect after this package',
    items: [
      {
        id: 'optional-mcp',
        since: '4.10.3',
        title: 'The MCP server is optional',
        try: 'npx arkgate-check --install-agent-gates --with-mcp',
        inspect: 'The ark entry in .mcp.json, .cursor/mcp.json or .codex/config.toml',
        why:
          'Each agent session starts its own MCP process. The write hook, the CLI and CI do not need it. New installs leave it out; a registration that is there stays, and starts with node directly.',
      },
      {
        id: 'turn-end-check',
        since: '4.10.3',
        title: 'Turn-end check for shell writes',
        try: 'npx arkgate upgrade (a preview), then the apply command that it prints',
        inspect: 'npx arkgate-check --doctor --all: the turn-end line per host. In Codex, open /hooks and trust each new or changed hook',
        why:
          'A heredoc or sed -i does not pass the write hook. The turn-end hook compares the work tree with the start of the session and gives the agent the first new violation. It is not a write boundary; required CI stays the gate.',
      },
      {
        id: 'five-door-autonomy',
        since: '4.6.1',
        title: 'Five doors (invoke = write or map)',
        try: '/ark-adopt · /ark-place · /ark-autopilot · /ark-explore · /ark-upgrade · /ark-runtime · /ark-order',
        inspect: 'Skill bodies + doctor next action (first-class doors only)',
        why:
          'Invoking a door is the approval. The CLI is sensor + gate — it does not apply the change. Explore maps only. Closed catalog: first-class doors only. Contener · Guiar · Ordenar.',
      },
      {
        id: 'team-parliament',
        since: '4.6.1',
        title: 'Team parliament (law vs feature)',
        try: 'npx arkgate-check --changed --base origin/dev',
        inspect: 'doctor.stewardNudge · ark status --vs · optional stewards[] (GitHub handle or email)',
        why:
          'Product PRs must not amend ark.config.json. Law-only PRs use --contract-session. Doctor asks for stewards or shows list drift. Display names are not identity.',
      },
      {
        id: 'plain-language-doctor',
        since: '4.6.0',
        title: 'Doctor in plain language',
        try: 'npx arkgate-check --doctor',
        inspect: 'Status light + leftover design work (not a score)',
        why:
          'Doctor and the HTML report use common words (import rules, leftover design work, pre-write block). ArkGate and ArkRules stay as product names.',
      },
      {
        id: 'shared-agent-homes',
        since: '4.6.0',
        title: 'Shared agent skills (home)',
        try: 'npx arkgate-check --install-agent-gates --skills-only --agent-homes --force',
        inspect: 'doctor.agentHomeGaps (Claude/Grok ~/.*/skills and Antigravity ~/.gemini/config/skills when those catalogs exist)',
        why:
          'Project skills follow this pin. Shared homes stay on the newest ArkGate on the machine (additive; never downgrade). Orphan 2.x global skills stop coaching the wrong version.',
      },
      {
        id: 'codex-hard-write',
        since: '4.6.4',
        title: 'Codex complete local apply_patch block',
        try: 'npx arkgate-check --install-agent-gates --tools codex --force',
        inspect:
          '.codex/hooks.json trust + doctor.writePath after a runtime-observed apply_patch',
        why:
          'After upgrade, refresh the project hook, restart Codex or local Desktop, and trust the exact hook definition. Only a complete observed apply_patch is hard; hosted, specialized, shell/direct, incomplete, and human paths still rely on required CI.',
      },
      {
        id: 'deep-module-coach',
        since: '4.5.5',
        title: 'Deep-module coach (hot paths + deepening)',
        try: 'npx arkgate-check --doctor',
        inspect:
          'doctor.deepModuleCoach (JSON) or HTML data-advisory="deepModuleCoach"',
        why:
          'See recent-churn hot paths and deepening candidates projected only from existing residual. Always notAScore; never invents paths; never flips the gate.',
      },
      {
        id: 'improvement-compass',
        since: '4.5.5',
        title: 'Improvement compass (residual lenses)',
        try: 'npx arkgate-check --doctor',
        inspect: 'doctor.improvementCompass or HTML data-advisory="improvementCompass"',
        why:
          'Named residual architecture lenses (SoC, DIP, domain, …) from evidence you already have — not a score; never flips valid / strict-merge / goal.met.',
      },
      {
        id: 'session-status-honesty',
        since: '4.5.5',
        title: 'Session recipe + status honesty',
        try: 'npx arkgate status --json',
        inspect: 'status.improvementCompass.mode (full | subset | unavailable)',
        why:
          'Bind identity → status → act. Incomplete facts never invent green residual; when mode is not full, run doctor for the full residual map.',
      },
      {
        id: 'two-axis-done',
        since: '4.5.5',
        title: 'Two-axis done (Enforce green ≠ feature done)',
        try: 'Read node_modules/arkgate/docs/agent-guide.md “Two-axis done” and your ticket/spec',
        inspect: 'Architecture residual (doctor/compass) vs feature residual (your acceptance)',
        why:
          'Gate green only clears architecture residual. Feature/ticket acceptance stays outside the package — no package LLM verdict for “done.”',
      },
      {
        id: 'upgrade-self-service',
        since: '4.5.5',
        title: 'Upgrade self-service honesty',
        try: 'npx arkgate upgrade --json',
        inspect: 'selfService (write-path labels + customized preserve)',
        why:
          'After managed upgrade, learn write-path hard|advisory|unavailable per host and whether customized content was preserved — without a maintainer ticket. Soft hosts never claim hard.',
      },
      {
        id: 'registry-aware-upgrade',
        since: '4.5.6',
        title: 'Registry-aware package upgrade (FX field truth)',
        try: 'npx arkgate upgrade --apply',
        inspect:
          'packageInstallSkipped / reasonCode / registryLatest / suggestedInstallCmd (JSON)',
        why:
          'When CLI version equals node_modules but npm registry is ahead, upgrade no longer false-skips. Offline/registry-unknown stays honest with a copy-paste install command.',
      },
      {
        id: 'skill-drift-refresh',
        since: '4.5.6',
        title: 'Skill content drift + opt-in refresh',
        try: 'npx arkgate upgrade --json',
        inspect: 'skillDrift (+ --refresh-skills for customized skill rewrite consent)',
        why:
          'See stale/customized/missing skill counts. Customized skills stay preserved unless you pass --refresh-skills; never silent overwrite of true edits.',
      },
      {
        id: 'mcp-multi-project',
        since: '4.5.6',
        title: 'Multi-project MCP process honesty',
        try: 'ark_identity with project.expectedRoot; read processPackage on every tool',
        inspect: 'processPackage.processPackageMismatch / processStale + nextAction',
        why:
          'One user, many checkouts: after package bump, restart MCP so process arkgateVersion matches install. A stale process is non-authoritative and project tools fail closed until restart.',
      },
      {
        id: 'process-version-recovery',
        since: '4.6.4',
        title: 'Stale MCP / global CLI recovery',
        try: 'npx arkgate upgrade --json',
        inspect:
          'processPackage.processStale + PROCESS_PACKAGE_STALE; project-local CLI handoff for stale global upgrade',
        why:
          'A long-lived MCP on an older package can no longer return authoritative project evidence. A newer global ArkGate that is older than this project automatically hands `ark upgrade` to the project-local CLI instead of staying stuck on PATH.',
      },
    ],
  };
}

/**
 * Human lines for upgrade preview/apply stdout: the items that are new after `since`, or `all`.
 * @param {ReturnType<typeof buildUpgradeWhatsNewSuggestions>} [whatsNew]
 * @param {{ since?: string|null, all?: boolean }} [options]
 * @returns {string[]}
 */
export function formatUpgradeWhatsNewSuggestions(whatsNew, { since, all = true } = {}) {
  const payload = whatsNew && typeof whatsNew === 'object' ? whatsNew : buildUpgradeWhatsNewSuggestions();
  const known = Array.isArray(payload.items) ? payload.items : [];
  const items = all ? known : known.filter((item) => since && item?.since && compareSemverCore(since, item.since) < 0);
  const rest = known.length - items.length;
  const more = rest > 0 ? [`  ${rest} older suggestion(s): add --verbose or --json.`] : [];
  if (items.length === 0) return [];
  const lines = [
    payload.title || 'Suggested improvements — try or inspect after this package',
    '  (advisory only — not a score; never changes gate verdicts)',
  ];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;
    lines.push(`  • ${title}`);
    if (typeof item.try === 'string' && item.try.trim()) {
      lines.push(`      try: ${item.try.trim()}`);
    }
    if (typeof item.inspect === 'string' && item.inspect.trim()) {
      lines.push(`      inspect: ${item.inspect.trim()}`);
    }
    if (typeof item.why === 'string' && item.why.trim()) {
      lines.push(`      why: ${item.why.trim()}`);
    }
  }
  return [...lines, ...more];
}
