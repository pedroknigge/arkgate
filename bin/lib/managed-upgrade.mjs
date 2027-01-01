import fs from 'node:fs';
import path from 'node:path';

import { planProjectionUpgrade, withoutProjection } from './agent-projection-command.mjs';
import { hookFileProblem, offeredHookModes, planHookFileUpgrade } from './hook-merge.mjs';
import { buildManagedAssetCatalog, mergeableGateFile } from './managed-asset-catalog.mjs';
import {
  MCP_REGISTRATION_FILES,
  arkMcpRegistrationState,
  refreshArkMcpRegistration,
} from './mcp-registration.mjs';
import {
  formatManagedUpgradeSelfServiceHonesty,
  projectManagedUpgradeSelfServiceHonesty,
} from './managed-upgrade-honesty.mjs';
import {
  ABSENT_LOCAL_REASON,
  architectureVerificationDetail,
  architectureVerificationOk,
  blockedAssetReason,
  gitignoredPathSet,
} from './upgrade-outcome.mjs';
import {
  buildUpgradeWhatsNewSuggestions,
  formatUpgradeWhatsNewSuggestions,
} from './upgrade-whats-new.mjs';
import { isArkAgentsContent } from './gate-files.mjs';
import { isUnmodifiedLegacyGate } from './legacy-gate-identity.mjs';
import {
  MANAGED_MANIFEST_PATH,
  MANIFEST_VERSION,
  acceptPathCommand,
  contentHash as hash,
  isInstallRecord,
  managedContentIdentity,
  projectArkCommand,
  serializeManifest,
  unmodifiedEntries,
} from './managed-record.mjs';
import { readProjectInstalledArkgateVersion } from './mcp-process-package.mjs';
import { shellQuote } from './start-install-recovery.mjs';
import {
  KNOWN_TOOLS,
  arkPackageVersion,
  detectActiveAgentHost,
  isVersionOlder,
  normalizeToolsList,
  planSkillInstall,
} from './skill-install.mjs';

export {
  projectHostWritePathActivation,
  projectManagedUpgradeSelfServiceHonesty,
} from './managed-upgrade-honesty.mjs';
export { managedContentIdentity };

const AFTER_CONTENT = Symbol('managed-after-content');
// Exact normalized identities shipped by the last pre-manifest release and by 4.8.24 to
// 4.10.2, which wrote no install record. They are
// content proof, not version claims: any user edit changes the hash and is preserved.
const LEGACY_SKILL_IDENTITIES = new Set([
  'sha256:3686d7b03ff625b9e8e7a08eef9758785b8dd3ed4bc76ceee831cfcfcc121388',
  'sha256:46f9661f7a25113687084c8eeb6868d6a358959dd875c2177dc4676bf87a1eb9',
  'sha256:49fcf32420f5ab7c9a4dbd4bcd60d4977c780bfe370d6303d0040a699ebb29f8',
  'sha256:19bec67a229c9109e7dddf79e9fd19dd2d2868f1f8afd4a81e849233415a8aa1',
  'sha256:5d51060fd8d17d6cf66e2c3bca4b928dcc4aed3f4a5d456435f0db9f8f5e57bf',
  'sha256:bd6a3edc06010519329570d12bed22036e042b9193551a5b25204c3edd32f19a',
  'sha256:4ae6f271ad466ac76f892536390735442ee12f0fc49bcc9493b309cc7e0068c2',
  'sha256:9adbd4c2d0ae87340991b830df9d126459f02662ec32fab2c75325fef9a14033',
  'sha256:1648d292c781cbc1701435e9c06547ffae5fe40ac6eedb58bac69f960b91a7f5',
  'sha256:29589c6178bef6ef2e2f78fa989976935fa99892a9857aa05df0b849603ec195',
  'sha256:cdc5a7f6836aad55ae7d6aa965d9d1adf1add5f88551342f4fad8963dc4b0814',
  'sha256:e209ffc7a354916d9b54fcd05a74aadf9d72a6363db3b44354dd3d1a8d5f350e',
  'sha256:a5783e492e97fb82cac18bf934071dadeeb3d1ecca2d7bed02ce4328abc5de7d',
  'sha256:7d34ec510e115502f52951f8c725504e6792fe9649a31a36c237660099650f5d',
  'sha256:621c378cd52abbece9b820101c237e9162d3643f529930757f5ac933fea6f549',
  'sha256:0cd74d87ea2839d1f5bc3b9addb039162627ae06ca968791be3f92866784641b',
  'sha256:48978ac4d19abf5176eb3d25cf1013902dd7aa01f294089bf30313177dba9108',
  'sha256:c354f2396e99ec9b94b416806fb17e6b08edfb13a0be7aa4e6cea93d122c7a1e',
  'sha256:a970eac5a6be4ab87a0b5c9280401664432b7da027ddc83191f0c1a1a5b9ea62',
  'sha256:16498c1bc033f45324cea30c39aad74ce4364a59b1c4eb23dd5ed052bdc8ca82',
  'sha256:83ebd7aa7c6719a8cdbf9aeed0c290111e8ee9f8974ff8c5fed22d50dadfa449',
  'sha256:44c651efb4203680adee6e97c818b9beb6b845fbf72acf6670d25b76a87a393d',
  'sha256:5a7fd5a17bae53482f014ad2b0cc15911ee4d4335f723d884572ca94496b9344',
  'sha256:a40b9109825b5dac93d8b8c3848b65bf851c2aaffec02e30c0b95b8c1fab9b7f',
  'sha256:225cce60d80ca3542d0c8fd90ae7d19707150552b27f30f6a082769359e945cb',
  'sha256:31267d184c8d3848d739cd88df439843d62d1273c2504224dedd8c4de238f096',
  'sha256:60f77c686ff44009b04406c4fdc929ce70607676e57bf65de060dfeecd1355cc',
  'sha256:cc7ade8a527fed2abd71cc7d61f5a7c0bed50006d2f69592733a138ff7e89cbb',
  'sha256:dcf7cfc69a5a94b1af64a07709b3b27db2c8c3fbc7b8bf2314ab0639faa76f7c',
  'sha256:6c88dc323c70e9b373c582f92c7cd418efe233254e1f86b74572e8485b1e40ea',
  'sha256:62b6fe4108417bca30afb36eb8fc1e10c9c490a7ee1905cfa2aa0cda0b7d5fb1',
  'sha256:314c628137a2677759711f8d22c1e1d37b53cce6d5c4a762f8900627ef0e7735',
  'sha256:c6358b6eb053579234cadc267d21a92428c47cd57b5b2c63b5ec6b98553ac8d8',
  'sha256:5e6a3136af071f3a47b994eb10468124cb38724cff380c2cee7456438955cc7b',
]);

function isSafeRelativePath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) return false;
  if (path.isAbsolute(relativePath) || relativePath.includes('\0') || relativePath.includes('\\')) {
    return false;
  }
  const normalized = path.posix.normalize(relativePath);
  return normalized === relativePath && normalized !== '.' && !normalized.startsWith('../');
}

function assertSafeTarget(root, relativePath) {
  if (!isSafeRelativePath(relativePath)) throw new Error(`unsafe managed path: ${relativePath}`);
  const target = path.resolve(root, relativePath);
  const rel = path.relative(path.resolve(root), target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`managed path escapes project root: ${relativePath}`);
  }
  let cursor = path.resolve(root);
  for (const segment of relativePath.split('/').slice(0, -1)) {
    cursor = path.join(cursor, segment);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`managed path crosses symlink: ${relativePath}`);
    if (stat && !stat.isDirectory()) throw new Error(`managed path parent is not a directory: ${relativePath}`);
  }
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error(`managed path is a symlink: ${relativePath}`);
  if (stat?.isDirectory()) throw new Error(`managed path is a directory: ${relativePath}`);
  if (stat && !stat.isFile()) throw new Error(`managed path is not a regular file: ${relativePath}`);
  if (stat?.isFile() && stat.nlink > 1) throw new Error(`managed path is hard-linked: ${relativePath}`);
  return target;
}

/** The part of a managed path that is a link, or null. The user made the link, so Ark leaves it. */
function linkedPart(root, relativePath) {
  const parts = relativePath.split('/').map((_, index, all) => all.slice(0, index + 1).join('/'));
  return (
    parts.find((part) => fs.lstatSync(path.join(root, part), { throwIfNoEntry: false })?.isSymbolicLink()) ?? null
  );
}

const linkReason = (link) =>
  `\`${link}\` is a link, and Ark does not write through a link. Edit the file yourself, or replace the link with a copy and run the upgrade again.`;

/** Content for a decision only, so a link is followed. */
function readThroughLink(root, relativePath) {
  const file = path.join(root, relativePath);
  if (linkedPart(root, relativePath) === null) return readFile(file);
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(file) : null;
}

function readFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error(`refusing non-regular managed read: ${file}`);
  if (stat.nlink !== 1) throw new Error(`refusing hard-linked managed read: ${file}`);
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function compactRouterHost(root) {
  const content = readThroughLink(root, 'AGENTS.md');
  return content?.toString('utf8').match(/<!--\s*arkgate:compact-router host=([a-z]+)\s*-->/)?.[1] ?? null;
}

function hasArkText(root, relativePath) {
  const content = readThroughLink(root, relativePath);
  return Boolean(content && /\bark(?:gate)?\b/i.test(content.toString('utf8')));
}

const HOST_SIGNALS = {
  claude: ['.claude/settings.json', '.claude/skills/ark-upgrade/SKILL.md'],
  cursor: ['.cursor/mcp.json', '.cursor/hooks.json', '.cursor/rules/ark.mdc'],
  codex: ['.codex/hooks.json', '.codex/config.toml'],
  grok: ['.grok/config.toml', '.grok/hooks/ark-write-gate.json', '.grok/skills/ark-upgrade/SKILL.md'],
  antigravity: ['.agents/hooks.json', '.agents/mcp_config.json'],
  opencode: ['opencode.json', '.opencode/skills/ark-upgrade/SKILL.md'],
  fx: [],
  windsurf: ['.windsurf/rules/ark.md', '.windsurf/workflows/ark-upgrade.md'],
  cline: ['.clinerules/ark.md', '.clinerules/workflows/ark-upgrade.md'],
  copilot: ['.github/copilot-instructions.md', '.github/prompts/ark-upgrade.prompt.md'],
  kiro: ['.kiro/steering/ark.md'],
  roo: ['.roo/rules/ark.md'],
  continue: ['.continue/rules/ark.md'],
  gemini: ['GEMINI.md'],
};

function detectedManagedHosts(root) {
  return KNOWN_TOOLS.filter((host) =>
    (HOST_SIGNALS[host] ?? []).some((relativePath) => hasArkText(root, relativePath))
  );
}

function normalizeHosts(hosts) {
  const normalized = [...new Set(normalizeToolsList(hosts))].sort();
  const invalid = normalized.filter((host) => !KNOWN_TOOLS.includes(host));
  if (invalid.length > 0) throw new Error(`unknown managed host(s): ${invalid.join(', ')}`);
  return normalized;
}

/** Manifests written before MCP registrations left the manifest still name those files. */
function allKnownPaths(root) {
  const { assets } = buildManagedAssetCatalog({ root, tools: KNOWN_TOOLS, codexMcpSnippet: true });
  return new Set([...assets.map((asset) => asset.relativePath), ...MCP_REGISTRATION_FILES]);
}

function readManifest(root) {
  const file = assertSafeTarget(root, MANAGED_MANIFEST_PATH);
  const content = readFile(file);
  if (!content) return { file, content: null, value: null };
  let value;
  try {
    value = JSON.parse(content.toString('utf8'));
  } catch {
    throw new Error(`${MANAGED_MANIFEST_PATH} is not valid JSON`);
  }
  if (value?.schemaVersion !== MANIFEST_VERSION) {
    throw new Error(`${MANAGED_MANIFEST_PATH} has an unsupported schemaVersion`);
  }
  if (!['compact', 'full'].includes(value.profile) || !Array.isArray(value.hosts) || !Array.isArray(value.assets)) {
    throw new Error(`${MANAGED_MANIFEST_PATH} has an invalid shape`);
  }
  value.hosts = normalizeHosts(value.hosts);
  const known = allKnownPaths(root);
  const seen = new Set();
  for (const asset of value.assets) {
    if (
      !asset ||
      !isSafeRelativePath(asset.path) ||
      !known.has(asset.path) ||
      seen.has(asset.path) ||
      typeof asset.templateId !== 'string' ||
      !['whole-file', 'toml-section'].includes(asset.scope) ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.baseHash) ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.contentIdentity) ||
      (asset.hookModes !== undefined && !Array.isArray(asset.hookModes))
    ) {
      throw new Error(`${MANAGED_MANIFEST_PATH} contains an invalid asset identity`);
    }
    seen.add(asset.path);
  }
  value.assets = value.assets.filter((asset) => !MCP_REGISTRATION_FILES.includes(asset.path));
  value.assets.sort((left, right) => left.path.localeCompare(right.path));
  return { file, content, value };
}

/**
 * Best-effort managed manifest load for install-agent-gates force/preserve paths.
 * Returns null when missing or invalid (never throws).
 * @param {string} root
 * @returns {{ schemaVersion: string, profile: string, hosts: string[], assets: object[] } | null}
 */
export function tryReadManagedManifest(root) {
  try {
    const { value } = readManifest(path.resolve(root));
    return value;
  } catch {
    return null;
  }
}

/**
 * Recompute `ark.managed.json` identities from on-disk content after a force
 * gate install (or any out-of-band rewrite of managed assets). Without this,
 * a prior upgrade planDigest is silently invalidated and apply fails with
 * "managed upgrade plan digest mismatch".
 *
 * @param {string} root
 * @param {{ tools?: string[]|string|Set<string>, profile?: 'compact'|'full' }} [options]
 * @returns {{ planDigest: string, profile: string, hosts: string[], assetCount: number, wrote: boolean }}
 */
export function syncManagedManifestFromDisk(root, options = {}) {
  const resolvedRoot = path.resolve(root);
  const plan = planManagedUpgrade(resolvedRoot, {
    tools: options.tools,
    profile: options.profile,
    acceptConflicts: options.acceptConflicts === true,
  });
  const file = assertSafeTarget(resolvedRoot, MANAGED_MANIFEST_PATH);
  const previous = readFile(file);
  const next = Buffer.from(plan.manifestContent);
  if (previous && hash(previous) === hash(next)) {
    return {
      planDigest: plan.planDigest,
      profile: plan.profile,
      hosts: plan.hosts,
      assetCount: plan.assets.length,
      wrote: false,
    };
  }
  ensureParentDirectories(resolvedRoot, MANAGED_MANIFEST_PATH, []);
  fs.writeFileSync(file, plan.manifestContent);
  return {
    planDigest: plan.planDigest,
    profile: plan.profile,
    hosts: plan.hosts,
    assetCount: plan.assets.length,
    wrote: true,
  };
}

/**
 * True when an existing managed asset is customized/conflicted vs the recorded
 * identity — install-agent-gates --force must preserve these (same contract as
 * content-identity upgrade).
 *
 * Force preserve also applies by content-identity when the asset is missing from
 * ark.managed.json (incomplete manifest must not clobber customized AGENTS.md).
 */
export function isManagedAssetCustomizedOnDisk(root, relativePath, desiredContent, kind = 'gate') {
  const file = path.join(path.resolve(root), relativePath);
  const currentFile = readFile(file);
  if (currentFile == null) return false;
  const currentContent = currentFile.toString('utf8');

  const recorded =
    tryReadManagedManifest(root)?.assets.find((asset) => asset.path === relativePath) ?? null;

  if (!recorded) {
    if (kind === 'skill' || !currentContent.trim()) return false;
  }
  // Without a record, any divergence from the desired template that is not proven to be ours
  // is a user edit.
  const { state } = classifyManagedAsset({
    recorded,
    currentContent,
    targetContent: desiredContent ?? '',
    kind,
    isShipped: () =>
      isUnmodifiedLegacyGate({
        root,
        relativePath,
        currentContent,
        targetContent: desiredContent ?? '',
      }),
  });
  return state === 'customized' || state === 'conflicted';
}

function resolveSelection(root, options, manifest) {
  const explicit = normalizeToolsList(options.tools);
  const compactHost = compactRouterHost(root);
  let hosts;
  let sessionHost = null;
  if (explicit.length > 0) {
    const kept = manifest
      ? normalizeHosts(manifest.hosts)
      : detectedManagedHosts(root);
    // Preview/apply default is hosts-keep: --tools unions, never retires other hosts.
    hosts = normalizeHosts([...kept, ...explicit]);
  } else if (manifest) hosts = normalizeHosts(manifest.hosts);
  else if (compactHost !== null) hosts = compactHost === 'none' ? [] : normalizeHosts([compactHost]);
  else {
    hosts = detectedManagedHosts(root);
    if (hosts.length === 0) {
      const active = detectActiveAgentHost();
      if (active && KNOWN_TOOLS.includes(active)) {
        hosts = [active];
        sessionHost = active;
      }
    }
  }
  const profile = options.profile ?? manifest?.profile ?? (compactHost !== null ? 'compact' : 'full');
  if (!['compact', 'full'].includes(profile)) throw new Error(`unknown managed profile: ${profile}`);
  if (profile === 'compact' && hosts.length > 1) {
    throw new Error('compact managed profile accepts exactly one host');
  }
  return { hosts: [...hosts].sort(), profile, sessionHost };
}

/**
 * Registered Ark MCP servers. The host file, not the manifest, records that the user wants
 * one, so an absent registration is not listed and never created. Only the launch command of
 * a generated registration changes; a custom one, or one behind a link, stays as it is.
 */
function planMcpRegistrations(root) {
  return MCP_REGISTRATION_FILES.flatMap((relativePath) => {
    let currentFile;
    try {
      currentFile = fs.readFileSync(path.join(root, relativePath));
    } catch {
      return [];
    }
    const text = currentFile.toString('utf8');
    let { state } = arkMcpRegistrationState(relativePath, text);
    if (state === 'absent') return [];
    try {
      readFile(assertSafeTarget(root, relativePath));
    } catch {
      state = 'custom';
    }
    const desired = state === 'managed' ? refreshArkMcpRegistration(relativePath, text, root) : text;
    const willApply = desired !== text;
    const after = Buffer.from(desired);
    return {
      path: relativePath,
      templateId: `mcp:${relativePath}`,
      kind: 'mcp',
      scope: 'mcp-registration',
      state: state === 'custom' ? 'customized' : willApply ? 'stale' : 'current',
      managed: state === 'managed',
      requiresConsent: false,
      ...(willApply ? { reason: 'mcp-launch-refresh' } : {}),
      action: willApply ? 'update' : 'none',
      willApply,
      blocked: false,
      beforeHash: hash(currentFile),
      afterHash: hash(after),
      beforeIdentity: managedContentIdentity(text, 'mcp'),
      afterIdentity: managedContentIdentity(desired, 'mcp'),
      containerBeforeHash: hash(currentFile),
      [AFTER_CONTENT]: after,
    };
  });
}

/**
 * Ark projection blocks in instruction files that the project owns. An edited block stays and is
 * named; a file that Ark generated as a whole is an asset of its own.
 */
function planProjections(root, wholeFiles) {
  return planProjectionUpgrade(root).flatMap(({ relativePath, edited, before, after }) => {
    if (wholeFiles.has(relativePath)) return [];
    let writable = true;
    try {
      readFile(assertSafeTarget(root, relativePath));
    } catch {
      writable = false;
    }
    const link = linkedPart(root, relativePath);
    const willApply = writable && !edited;
    return {
      path: relativePath,
      templateId: `projection:${relativePath}`,
      kind: 'projection',
      scope: 'projection-block',
      state: willApply ? 'stale' : 'customized',
      managed: true,
      requiresConsent: false,
      reason: willApply
        ? 'projection-refresh'
        : link !== null
          ? linkReason(link)
          : 'It has your edits, or the contract changed after Ark rendered it.',
      action: willApply ? 'update' : 'none',
      willApply,
      blocked: false,
      beforeHash: hash(before),
      afterHash: hash(after),
      beforeIdentity: managedContentIdentity(before),
      afterIdentity: managedContentIdentity(after),
      containerBeforeHash: hash(before),
      ...(willApply
        ? {}
        : link !== null
          ? { linked: true }
          : { nextCommand: projectArkCommand(root, `agents-md --write --root ${shellQuote(root)}`) }),
      [AFTER_CONTENT]: Buffer.from(after),
    };
  });
}

/** The oldest release that stamped a skill on disk, or null: the version before this upgrade. */
function oldestSkillVersion(contents) {
  return contents
    .map((content) => content.match(/^arkVersion:\s*(\d+\.\d+\.\d+\S*)/m)?.[1])
    .filter(Boolean)
    .reduce((oldest, version) => (oldest === null || isVersionOlder(version, oldest) ? version : oldest), null);
}

export function classifyManagedAsset({
  recorded,
  currentContent,
  targetContent: desired,
  kind,
  gitignored = false,
  isShipped = () => false,
}) {
  const targetIdentity = managedContentIdentity(desired, kind);
  if (currentContent == null) {
    // Fresh worktree: a recorded per-machine file (gitignored .mcp.json) is
    // absent by nature. Recreate it. A deleted tracked file still needs consent.
    if (recorded && gitignored === true) {
      return { state: 'absent-local', managed: true, requiresConsent: false };
    }
    return { state: 'missing', managed: true, requiresConsent: Boolean(recorded) };
  }
  const currentIdentity = managedContentIdentity(currentContent, kind);
  if (currentIdentity === targetIdentity) {
    return { state: 'current', managed: true, requiresConsent: false };
  }
  if (!recorded) {
    if (kind === 'skill' ? LEGACY_SKILL_IDENTITIES.has(currentIdentity) : isShipped()) {
      return { state: 'stale', managed: true, requiresConsent: false };
    }
    return { state: 'customized', managed: false, requiresConsent: false };
  }
  if (currentIdentity === recorded.contentIdentity) {
    return { state: 'stale', managed: true, requiresConsent: false };
  }
  if (targetIdentity === recorded.contentIdentity) {
    return { state: 'customized', managed: true, requiresConsent: false };
  }
  return { state: 'conflicted', managed: true, requiresConsent: true };
}

/**
 * The user applied a plan that names this file and keeps their edits. It then counts as customized
 * against this template, and the next change of the template asks again. A hook file that still
 * starts another version is never settled.
 */
function settlesConflict(asset, { state }) {
  return state === 'conflicted' && offeredHookModes(asset.relativePath, asset.content) === undefined;
}

/** Identity of the AGENTS.md template without its Ark block and its version, which each release changes. */
function outsideIdentityOf(asset) {
  if (asset.relativePath !== 'AGENTS.md') return undefined;
  return managedContentIdentity(withoutProjection(asset.content).replace(/arkgate@\d[^\s"'`]*/g, 'arkgate@*'));
}

function manifestEntry(asset, baseHash, contentIdentity) {
  const hookModes = offeredHookModes(asset.relativePath, asset.content);
  const outsideIdentity = outsideIdentityOf(asset);
  return {
    path: asset.relativePath,
    templateId: asset.templateId,
    scope: asset.scope,
    baseHash,
    contentIdentity,
    ...(hookModes ? { hookModes } : {}),
    ...(outsideIdentity ? { outsideIdentity } : {}),
  };
}

function summaryFor(assets, manifestChanged) {
  const states = {};
  for (const asset of assets) states[asset.state] = (states[asset.state] ?? 0) + 1;
  const applying = assets.filter((asset) => asset.willApply);
  const wouldWrite = applying.length;
  // Same-body stamp drift (arkVersion / description prefix) stays state=current
  // and is scheduled via planSkillInstall stamp-refresh — not a second pipeline.
  const metadataRefresh = applying.filter(
    (asset) => asset.state === 'current' && asset.reason === 'stamp-refresh'
  ).length;
  // Files, not assets: an instruction file and its Ark block share one path.
  const customizedPreserved = new Set(
    assets.filter((asset) => asset.state === 'customized').map((asset) => asset.path)
  ).size;
  const fileChanges = applying.length;
  return {
    total: assets.length,
    managedAssets: assets.length,
    states,
    wouldWrite,
    metadataRefresh,
    customizedPreserved,
    fileChanges,
    manifestChanged,
    changed: fileChanges + (manifestChanged ? 1 : 0),
    blocked: assets.filter((asset) => asset.blocked).length,
  };
}

/** One project has one digest, also when a symlink leads to it. */
function realDirectory(root) {
  try {
    return fs.realpathSync(root);
  } catch {
    return path.resolve(root);
  }
}

function managedPlanDigest(plan) {
  const payload = {
    schemaVersion: plan.schemaVersion,
    root: realDirectory(plan.root),
    profile: plan.profile,
    hosts: plan.hosts,
    acceptConflicts: plan.acceptConflicts,
    manifestBeforeHash: plan.manifestBeforeHash,
    manifestAfterHash: hash(Buffer.from(plan.manifestContent)),
    assets: plan.assets.map((asset) => ({
      path: asset.path,
      action: asset.action,
      willApply: asset.willApply,
      blocked: asset.blocked,
      beforeHash: asset.beforeHash,
      afterHash: asset.afterHash,
      containerBeforeHash: asset.containerBeforeHash,
      containerAfterHash: hash(asset[AFTER_CONTENT]),
    })),
  };
  return hash(Buffer.from(JSON.stringify(payload)));
}

function normalizePathList(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  return list.map((entry) => entry.trim().replace(/^\.\//, '')).filter(Boolean);
}

function ownsAgentsFile(root) {
  const text = readThroughLink(root, 'AGENTS.md')?.toString('utf8');
  return text === undefined || isArkAgentsContent(text);
}

/** Why Ark cannot put its hooks in this host file, or null. Its other content is not Ark's to replace. */
function mergeProblem(asset, currentContent) {
  const merge = currentContent?.trim() ? mergeableGateFile(asset.relativePath, true) : null;
  if (!merge || merge.fn(currentContent, asset.content) !== null) return null;
  return `Ark cannot update this file, because ${hookFileProblem(currentContent)}. Repair it, then run the upgrade again.`;
}

/** New bytes for a file that the user gave up: Ark's part of a shared host file, else the template. */
function acceptedContent(asset, currentContent, problem) {
  if (currentContent === null) return asset.content;
  if (problem) throw new Error(`${asset.relativePath}: ${problem} --accept-path does not replace your other content.`);
  if (asset.relativePath === 'AGENTS.md' && !isArkAgentsContent(currentContent)) {
    throw new Error(
      'AGENTS.md is a file of the project, not of Ark, so --accept-path does not replace it. ' +
        '`arkgate agents-md --write` refreshes only the Ark block in it.'
    );
  }
  return mergeableGateFile(asset.relativePath, true)?.fn(currentContent, asset.content) ?? asset.content;
}

/** A generated file behind a link stays, and the plan names the link. */
function linkedAsset(root, catalogAsset, recorded) {
  const link = linkedPart(root, catalogAsset.relativePath);
  const content = readThroughLink(root, catalogAsset.relativePath)?.toString('utf8') ?? null;
  const identity = content === null ? null : managedContentIdentity(content, catalogAsset.kind);
  const targetIdentity = managedContentIdentity(catalogAsset.content, catalogAsset.kind);
  const beforeHash = hash(content);
  return {
    path: catalogAsset.relativePath,
    templateId: catalogAsset.templateId,
    kind: catalogAsset.kind,
    scope: catalogAsset.scope,
    state: identity === targetIdentity ? 'current' : content === null ? 'missing' : 'customized',
    managed: Boolean(recorded),
    requiresConsent: false,
    linked: true,
    reason: linkReason(link),
    action: 'none',
    willApply: false,
    blocked: false,
    beforeHash,
    afterHash: beforeHash,
    beforeIdentity: identity,
    afterIdentity: identity,
    containerBeforeHash: beforeHash,
  };
}

export function planManagedUpgrade(root, options = {}) {
  const resolvedRoot = path.resolve(root);
  const manifestRead = readManifest(resolvedRoot);
  const installRecord = isInstallRecord(manifestRead.value);
  const contract = installRecord ? null : manifestRead.value;
  const manifestAssets = manifestRead.value?.assets ?? [];
  // An install record proves that a file has no edit, or that somebody deleted it.
  const recordedAssets = installRecord
    ? [
        ...unmodifiedEntries(resolvedRoot, manifestAssets),
        ...manifestAssets.filter((entry) => !fs.existsSync(path.join(resolvedRoot, entry.path))),
      ]
    : manifestAssets;
  const acceptPaths = new Set(normalizePathList(options.acceptPaths));
  const selection = resolveSelection(resolvedRoot, options, contract);
  const mcpRegistrations = planMcpRegistrations(resolvedRoot);
  const catalog = buildManagedAssetCatalog({
    root: resolvedRoot,
    tools: selection.hosts,
    compact: selection.profile === 'compact',
    codexMcpSnippet: mcpRegistrations.some((asset) => asset.path === '.codex/config.toml'),
  });
  const recordedByPath = new Map(recordedAssets.map((asset) => [asset.path, asset]));
  const assets = [...mcpRegistrations];
  const nextEntries = [];
  const selectedPaths = new Set();
  const wholeFiles = new Set();
  const skillContents = [];
  const ignoredPaths = gitignoredPathSet(
    resolvedRoot,
    catalog.assets.map((asset) => asset.relativePath)
  );

  for (const catalogAsset of catalog.assets) {
    selectedPaths.add(catalogAsset.relativePath);
    if (linkedPart(resolvedRoot, catalogAsset.relativePath) !== null) {
      const recorded = recordedByPath.get(catalogAsset.relativePath);
      const asset = linkedAsset(resolvedRoot, catalogAsset, recorded);
      if (acceptPaths.has(asset.path)) throw new Error(`${asset.path}: ${asset.reason}`);
      assets.push(asset);
      wholeFiles.add(asset.path);
      if (recorded) nextEntries.push(recorded);
      continue;
    }
    const file = assertSafeTarget(resolvedRoot, catalogAsset.relativePath);
    const currentFile = readFile(file);
    const currentContent = currentFile?.toString('utf8') ?? null;
    const recorded = recordedByPath.get(catalogAsset.relativePath) ?? null;
    const targetIdentity = managedContentIdentity(catalogAsset.content, catalogAsset.kind);
    const hookUpgrade = planHookFileUpgrade({
      relativePath: catalogAsset.relativePath,
      classified: classifyManagedAsset({
        recorded,
        currentContent,
        targetContent: catalogAsset.content,
        kind: catalogAsset.kind,
        gitignored: ignoredPaths.has(catalogAsset.relativePath),
        isShipped: () =>
          isUnmodifiedLegacyGate({
            root: resolvedRoot,
            relativePath: catalogAsset.relativePath,
            currentContent,
            targetContent: catalogAsset.content,
          }),
      }),
      currentContent,
      targetContent: catalogAsset.content,
      offered: recorded?.hookModes,
    });
    let { classified, desiredContent, reason, recordsTemplate } = hookUpgrade;
    const problem = mergeProblem(catalogAsset, currentContent);
    if (problem) {
      classified = { state: 'customized', managed: Boolean(recorded), requiresConsent: false };
      reason = problem;
    } else if (
      classified.state === 'conflicted' &&
      recorded.outsideIdentity &&
      recorded.outsideIdentity === outsideIdentityOf(catalogAsset)
    ) {
      // Only the Ark block or the version changed, and the block is an asset of its own.
      classified = { state: 'customized', managed: true, requiresConsent: false };
      recordsTemplate = true;
    }
    const accept = acceptPaths.delete(catalogAsset.relativePath);
    const edited = ['customized', 'conflicted', 'missing'].includes(classified.state);
    if (accept && (edited || reason === 'hook-groups-updated')) {
      classified = { state: 'accepted', managed: true, requiresConsent: false };
      desiredContent = acceptedContent(catalogAsset, currentContent, problem);
      reason = 'accepted-path';
    }
    const accepted = options.acceptConflicts === true;
    if (accepted && classified.state === 'conflicted') {
      desiredContent =
        mergeableGateFile(catalogAsset.relativePath, true)?.fn(currentContent, catalogAsset.content) ?? desiredContent;
      if (desiredContent !== catalogAsset.content) reason = 'accepted-path';
    }
    if (catalogAsset.kind === 'skill' && currentContent != null) skillContents.push(currentContent);
    // FX04: --refresh-skills opt-in rewrites customized *skill* assets to package
    // templates. Conflicted still needs --accept-conflicts. Never silent default.
    const refreshSkills = options.refreshSkills === true;
    const skillRefresh =
      refreshSkills &&
      catalogAsset.kind === 'skill' &&
      classified.state === 'customized';
    // HS01 / #284: identity-current skill whose arkVersion / description prefix
    // lagged the package — reuse planSkillInstall stamp-refresh, do not reclassify.
    const stampRefresh =
      catalogAsset.kind === 'skill' &&
      classified.state === 'current' &&
      currentContent != null &&
      planSkillInstall({
        existingContent: currentContent,
        targetContent: desiredContent,
        packageVersion: catalog.version ?? arkPackageVersion(),
        scope: 'repo',
      }).reason === 'stamp-refresh';
    const canApply =
      classified.state === 'stale' ||
      classified.state === 'absent-local' ||
      classified.state === 'accepted' ||
      skillRefresh ||
      stampRefresh ||
      (classified.state === 'missing' && (!recorded || accepted)) ||
      (classified.state === 'conflicted' && accepted);
    const blocked = classified.requiresConsent && !accepted && !skillRefresh;
    const kept = blocked && Boolean(recorded) && settlesConflict(catalogAsset, classified);
    if (canApply || !['customized', 'conflicted'].includes(classified.state)) {
      wholeFiles.add(catalogAsset.relativePath);
    }
    const explanation = blocked
      ? blockedAssetReason(classified.state)
      : classified.state === 'absent-local'
        ? ABSENT_LOCAL_REASON
        : null;
    const asset = {
      path: catalogAsset.relativePath,
      templateId: catalogAsset.templateId,
      kind: catalogAsset.kind,
      scope: catalogAsset.scope,
      ...classified,
      ...(stampRefresh
        ? { reason: 'stamp-refresh' }
        : (explanation ?? reason)
          ? { reason: explanation ?? reason }
          : {}),
      action: canApply ? (currentContent == null ? 'create' : 'update') : 'none',
      willApply: canApply,
      blocked,
      ...(kept ? { kept } : {}),
      ...(problem ? { unreadable: true } : {}),
      // Raw scoped bytes. state/willApply use identity, not these hashes.
      beforeHash: hash(currentContent == null ? null : Buffer.from(currentContent)),
      afterHash: hash(Buffer.from(desiredContent)),
      beforeIdentity:
        currentContent == null ? null : managedContentIdentity(currentContent, catalogAsset.kind),
      afterIdentity: managedContentIdentity(desiredContent, catalogAsset.kind),
      containerBeforeHash: hash(currentFile),
      [AFTER_CONTENT]: Buffer.from(desiredContent),
    };
    assets.push(asset);

    if (canApply || classified.state === 'current') {
      const baseContent = canApply ? desiredContent : currentContent;
      // Of a user hook file the manifest records the template that was merged into it, and nothing
      // new while the file still starts another version.
      const identity = !reason
        ? managedContentIdentity(baseContent, catalogAsset.kind)
        : reason === 'accepted-path' || recordsTemplate
          ? targetIdentity
          : recorded?.contentIdentity;
      if (identity) nextEntries.push(manifestEntry(catalogAsset, hash(Buffer.from(baseContent)), identity));
    } else if (recorded && (recordsTemplate || kept)) {
      nextEntries.push(manifestEntry(catalogAsset, recorded.baseHash, targetIdentity));
    } else if (recorded) {
      nextEntries.push(recorded);
    }
  }

  if (acceptPaths.size > 0) {
    throw new Error(
      `--accept-path names no generated file of this selection: ${[...acceptPaths].join(', ')}. ` +
        `Files: ${[...selectedPaths].sort().join(', ')}`
    );
  }

  for (const recorded of contract?.assets ?? []) {
    if (selectedPaths.has(recorded.path)) continue;
    nextEntries.push(recorded);
    assets.push({
      path: recorded.path,
      templateId: recorded.templateId,
      scope: recorded.scope,
      kind: 'retired',
      state: 'retired',
      managed: true,
      requiresConsent: false,
      action: 'none',
      willApply: false,
      blocked: false,
      beforeHash: recorded.baseHash,
      afterHash: null,
      beforeIdentity: recorded.contentIdentity ?? null,
      afterIdentity: null,
      containerBeforeHash: null,
    });
  }

  assets.push(...planProjections(resolvedRoot, wholeFiles));
  assets.sort((left, right) => left.path.localeCompare(right.path));
  nextEntries.sort((left, right) => left.path.localeCompare(right.path));
  const nextManifest = {
    schemaVersion: MANIFEST_VERSION,
    profile: selection.profile,
    hosts: selection.hosts,
    assets: nextEntries,
  };
  const manifestContent = serializeManifest(nextManifest);
  const manifestChanged = manifestRead.content?.toString('utf8') !== manifestContent;
  const summary = summaryFor(assets, manifestChanged);
  const plan = {
    schemaVersion: MANIFEST_VERSION,
    root: resolvedRoot,
    readOnly: true,
    applied: false,
    manifestPath: MANAGED_MANIFEST_PATH,
    profile: selection.profile,
    hosts: selection.hosts,
    sessionHost: selection.sessionHost,
    previousVersion: oldestSkillVersion(skillContents),
    acceptConflicts: options.acceptConflicts === true,
    refreshSkills: options.refreshSkills === true,
    assets,
    summary,
    nextManifest,
    manifestBeforeHash: hash(manifestRead.content),
    manifestContent,
  };
  plan.planDigest = managedPlanDigest(plan);
  const known = new Set(manifestAssets.map((entry) => entry.path));
  for (const asset of assets) {
    if (!(asset.state === 'customized' || asset.blocked) || !selectedPaths.has(asset.path)) continue;
    if (asset.kind === 'projection' || asset.unreadable || asset.linked) continue;
    if (asset.path === 'AGENTS.md' && !ownsAgentsFile(resolvedRoot)) continue;
    asset.reason ??= known.has(asset.path) ? 'Your edits stay.' : UNPROVEN;
    asset.nextCommand = acceptPathCommand(resolvedRoot, [asset.path], { tools: options.tools });
  }
  return plan;
}

const UNPROVEN = 'It stays: there is no install record for it, so Ark cannot prove that it has no edits.';

/**
 * FX03 — skill content drift honesty (counts by state + sample paths).
 * Skills only; never claims "skills upgraded" when only package pin moved.
 */
export function buildSkillDriftSummary(plan) {
  const assets = Array.isArray(plan?.assets) ? plan.assets : [];
  const skills = assets.filter((a) => a?.kind === 'skill');
  const byState = {};
  for (const skill of skills) {
    const state = typeof skill.state === 'string' ? skill.state : 'unknown';
    byState[state] = (byState[state] ?? 0) + 1;
  }
  const sample = (state, limit = 5) =>
    skills
      .filter((s) => s.state === state)
      .map((s) => s.path)
      .sort()
      .slice(0, limit);
  const customized = byState.customized ?? 0;
  const stale = byState.stale ?? 0;
  const missing = byState.missing ?? 0;
  const current = byState.current ?? 0;
  const wouldRefresh = skills.filter((s) => s.willApply === true).length;
  return {
    schemaVersion: '1.0',
    notAScore: true,
    skillCount: skills.length,
    byState,
    stale,
    customized,
    missing,
    current,
    wouldRefresh,
    samplePaths: {
      stale: sample('stale'),
      customized: sample('customized'),
      missing: sample('missing'),
    },
    note:
      customized > 0 && wouldRefresh === 0
        ? 'Skills on disk differ from package templates (customized preserved). Use --refresh-skills to opt in to rewrite customized skills; never silent overwrite.'
        : stale > 0
          ? 'Some skills are stale vs package templates and will refresh on apply.'
          : skills.length === 0
            ? 'No managed skill assets in this upgrade selection.'
            : 'Skill content matches package templates or is scheduled for write.',
  };
}

/**
 * FX07 — active host vs managed --tools / manifest hosts.
 */
export function buildHostSelectionHonesty(plan) {
  const hosts = Array.isArray(plan?.hosts) ? plan.hosts.map((h) => String(h).toLowerCase()) : [];
  let active = null;
  try {
    active = detectActiveAgentHost();
  } catch {
    active = null;
  }
  const activeNorm =
    typeof active === 'string' && active.trim() ? active.trim().toLowerCase() : null;
  const known = activeNorm && KNOWN_TOOLS.includes(activeNorm);
  const inSelection = Boolean(activeNorm && hosts.includes(activeNorm));
  const note =
    known && !inSelection
      ? `Detected host "${activeNorm}" is not in managed tools [${hosts.join(', ') || 'none'}]. Re-run with --tools ${[...new Set([...hosts, activeNorm])].sort().join(',')} so that host's skills/hooks are in the plan.`
      : known && inSelection
        ? `Detected host "${activeNorm}" is in the managed selection.`
        : activeNorm
          ? `Detected host "${activeNorm}" is outside the known managed tool set.`
          : 'No active agent host detected for this process.';
  return {
    schemaVersion: '1.0',
    notAScore: true,
    activeHost: activeNorm,
    managedHosts: hosts,
    activeInSelection: inSelection,
    suggestTools:
      known && !inSelection
        ? [...new Set([...hosts, activeNorm])].sort().join(',')
        : null,
    note,
  };
}

/**
 * FX05 — post-upgrade verification block (advisory sensors only).
 */
export function buildPostUpgradeChecks(root, options = {}) {
  const resolvedRoot = path.resolve(root);
  const checks = [];
  const projectVersion = readProjectInstalledArkgateVersion(resolvedRoot);
  const cli = typeof options.cliVersion === 'string' ? options.cliVersion : arkPackageVersion();
  const pinOk =
    projectVersion != null && cli != null ? projectVersion === cli : null;
  checks.push({
    id: 'package-pin-cli',
    ok: pinOk,
    detail:
      pinOk === true
        ? `Installed arkgate@${projectVersion} matches CLI ${cli}.`
        : pinOk === false
          ? `Installed arkgate@${projectVersion} ≠ CLI ${cli}; re-run install or restart using project-local CLI.`
          : `Could not compare pin (installed=${projectVersion ?? 'missing'}, cli=${cli ?? 'unknown'}).`,
  });
  checks.push({
    id: 'architecture-verification',
    ok: architectureVerificationOk(options.verification),
    detail: architectureVerificationDetail(options.verification),
  });
  checks.push({
    id: 'package-version-truth',
    ok: options.dualTruth?.dualTruth === true ? false : options.dualTruth ? true : null,
    detail:
      options.dualTruth?.dualTruth === true
        ? options.dualTruth.note || 'Package pin dual-truth detected.'
        : options.dualTruth
          ? 'Package pin truth is consistent for this apply.'
          : 'Package version truth not evaluated.',
  });
  checks.push({
    id: 'doctor-compass-coach',
    ok: null,
    detail:
      'Run `npx arkgate-check --doctor --json` and confirm doctor.improvementCompass + doctor.deepModuleCoach (notAScore).',
  });
  checks.push({
    id: 'agents-md-projection',
    ok: null,
    detail: 'Run `npx arkgate agents-md --check` (or --write) so AGENTS.md matches the package projection.',
  });
  checks.push({
    id: 'status-mode',
    ok: null,
    detail: 'Run `npx arkgate status --json` and read honesty mode; incomplete facts never invent green residual.',
  });
  return {
    schemaVersion: '1.0',
    notAScore: true,
    neverGateInput: true,
    checks,
    mcpNote:
      'If you used Ark MCP this session: restart/retarget after the package bump. A stale process is non-authoritative and project tools return PROCESS_PACKAGE_STALE; always pass project.expectedRoot + expectedProjectId. Prefer project-local CLI until identity and package versions align.',
  };
}

export function formatSkillDriftHuman(skillDrift) {
  if (!skillDrift) return [];
  const lines = [
    `Skill drift: ${skillDrift.skillCount} skill(s) — current ${skillDrift.current}, stale ${skillDrift.stale}, customized ${skillDrift.customized}, missing ${skillDrift.missing}, would refresh ${skillDrift.wouldRefresh}.`,
  ];
  if (skillDrift.note) lines.push(`  ${skillDrift.note}`);
  return lines;
}

export function formatHostSelectionHuman(hostSelection) {
  if (!hostSelection?.note) return [];
  return [`Host selection: ${hostSelection.note}`];
}

function publicPlan(plan, overrides = {}) {
  const assets = plan.assets.map(
    ({ containerBeforeHash: _container, [AFTER_CONTENT]: _content, ...asset }) => asset
  );
  const base = {
    schemaVersion: plan.schemaVersion,
    root: plan.root,
    readOnly: overrides.readOnly ?? plan.readOnly,
    applied: overrides.applied ?? plan.applied,
    manifestPath: plan.manifestPath,
    planDigest: plan.planDigest,
    profile: plan.profile,
    hosts: plan.hosts,
    previousVersion: plan.previousVersion,
    acceptConflicts: plan.acceptConflicts,
    assets,
    summary: plan.summary,
  };
  // DF05: self-service honesty (write-path labels + customized preserve) on every public plan.
  // Not part of planDigest — advisory projection only; never invents hard write on soft hosts.
  const selfService = projectManagedUpgradeSelfServiceHonesty({
    hosts: base.hosts,
    assets,
    summary: base.summary,
  });
  // Suggested improvements / what’s new — product capabilities to try after install/upgrade.
  // Always notAScore; never a gate input; not part of planDigest.
  const whatsNew = buildUpgradeWhatsNewSuggestions();
  return {
    ...base,
    ...overrides,
    // DF05 projection always present unless an override supplies a replacement.
    selfService: overrides.selfService ?? selfService,
    whatsNew: overrides.whatsNew ?? whatsNew,
  };
}

function ensureParentDirectories(root, relativePath, createdDirectories) {
  let directory = path.resolve(root);
  for (const segment of relativePath.split('/').slice(0, -1)) {
    directory = path.join(directory, segment);
    if (!fs.lstatSync(directory, { throwIfNoEntry: false })) {
      fs.mkdirSync(directory);
      createdDirectories.push(directory);
    }
    // Re-check after every creation so a swapped parent cannot redirect the
    // next mkdir (or the staged bytes) outside the project root.
    assertSafeTarget(root, relativePath);
  }
}

/** True while the process that staged a file can still use it. */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
}

/** Remove the staged files of an apply that was killed, beside the paths of this plan only. */
function removeDeadStages(root, relativePaths) {
  for (const relativePath of new Set(relativePaths)) {
    try {
      const file = assertSafeTarget(root, relativePath);
      const prefix = `${path.basename(file)}.arkgate-`;
      for (const name of fs.readdirSync(path.dirname(file))) {
        const [, pid] = name.startsWith(prefix) ? (/^(\d+)-\d+\.tmp$/.exec(name.slice(prefix.length)) ?? []) : [];
        if (pid && !isRunning(Number(pid))) fs.rmSync(path.join(path.dirname(file), name));
      }
    } catch {
      // No such directory, or not a place that Ark writes to.
    }
  }
}

let temporarySequence = 0;
function stageFile(file, content, mode = 0o644) {
  const temporary = `${file}.arkgate-${process.pid}-${temporarySequence += 1}.tmp`;
  const descriptor = fs.openSync(
    temporary,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
    mode
  );
  try {
    fs.writeFileSync(descriptor, content);
    fs.fsyncSync(descriptor);
  } catch (error) {
    fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
    throw error;
  } finally {
    try {
      fs.closeSync(descriptor);
    } catch {
      // The failure path already closed it before removing the incomplete stage.
    }
  }
  return temporary;
}

function assertAssetUnchanged(root, asset) {
  const file = assertSafeTarget(root, asset.path);
  if (hash(readFile(file)) !== asset.containerBeforeHash) {
    throw new Error(`refusing stale managed upgrade plan: ${asset.path} changed after preview`);
  }
}

export function applyManagedUpgrade(root, plan, expectedPlanDigest) {
  const resolvedRoot = path.resolve(root);
  if (realDirectory(resolvedRoot) !== realDirectory(plan.root)) {
    throw new Error('managed upgrade plan root mismatch');
  }
  removeDeadStages(resolvedRoot, [...plan.assets.map((asset) => asset.path), MANAGED_MANIFEST_PATH]);
  const wouldWrite = plan.summary.wouldWrite ?? 0;
  // A file that waits for consent never stops the others, but the user must have seen the plan.
  if (
    plan.summary.blocked > 0 &&
    (!expectedPlanDigest ||
      (expectedPlanDigest === plan.planDigest && wouldWrite === 0 && !plan.summary.manifestChanged))
  ) {
    return publicPlan(plan, { blocked: true, reasonCode: 'managed-consent-required' });
  }
  // Content already matches: unbound --apply is a no-op (exit success), not a digest error.
  if (!expectedPlanDigest || expectedPlanDigest !== plan.planDigest) {
    if (wouldWrite === 0 && (plan.summary.blocked ?? 0) === 0 && !expectedPlanDigest) {
      return publicPlan(plan, {
        readOnly: true,
        applied: false,
        blocked: false,
        nothingToApply: true,
      });
    }
    throw new Error('managed upgrade plan digest mismatch; run a new preview and use its exact nextCommand');
  }

  const writes = plan.assets.filter((asset) => asset.willApply);
  const adopted = plan.assets.filter((asset) => asset.state === 'current' && !asset.willApply && !asset.linked);
  for (const asset of [...writes, ...adopted]) assertAssetUnchanged(resolvedRoot, asset);
  const manifestFile = assertSafeTarget(resolvedRoot, MANAGED_MANIFEST_PATH);
  if (hash(readFile(manifestFile)) !== plan.manifestBeforeHash) {
    throw new Error(`refusing stale managed upgrade plan: ${MANAGED_MANIFEST_PATH} changed after preview`);
  }

  const createdDirectories = [];
  const operations = writes.map((asset) => ({
    file: path.join(resolvedRoot, asset.path),
    content: asset[AFTER_CONTENT],
    expectedHash: asset.containerBeforeHash,
    label: asset.path,
  }));
  if (plan.summary.manifestChanged) {
    operations.push({
      file: manifestFile,
      content: plan.manifestContent,
      expectedHash: plan.manifestBeforeHash,
      label: MANAGED_MANIFEST_PATH,
      manifest: true,
    });
  }
  const staged = [];
  const committed = [];
  try {
    for (const operation of operations) {
      assertSafeTarget(resolvedRoot, operation.label);
      ensureParentDirectories(resolvedRoot, operation.label, createdDirectories);
      assertSafeTarget(resolvedRoot, operation.label);
      const previous = readFile(operation.file);
      if (hash(previous) !== operation.expectedHash) {
        throw new Error(`refusing stale managed upgrade plan: ${operation.label} changed after preview`);
      }
      const mode = fs.lstatSync(operation.file, { throwIfNoEntry: false })?.mode ?? 0o644;
      operation.previous = previous;
      operation.mode = mode;
      operation.temporary = stageFile(operation.file, operation.content, mode);
      staged.push(operation);
    }
    for (const operation of operations) {
      assertSafeTarget(resolvedRoot, operation.label);
      if (operation.manifest) {
        for (const asset of adopted) assertAssetUnchanged(resolvedRoot, asset);
      }
      if (hash(readFile(operation.file)) !== operation.expectedHash) {
        throw new Error(`refusing stale managed upgrade plan: ${operation.label} changed after preview`);
      }
      fs.renameSync(operation.temporary, operation.file);
      operation.temporary = null;
      committed.push(operation);
    }
  } catch (error) {
    const rollbackConflicts = [];
    for (const operation of committed.reverse()) {
      let unchanged = false;
      try {
        assertSafeTarget(resolvedRoot, operation.label);
        unchanged = hash(readFile(operation.file)) === hash(operation.content);
      } catch {
        unchanged = false;
      }
      if (!unchanged) rollbackConflicts.push(operation.label);
      else if (operation.previous == null) fs.rmSync(operation.file, { force: true });
      else {
        const rollback = stageFile(operation.file, operation.previous, operation.mode);
        fs.renameSync(rollback, operation.file);
      }
    }
    for (const directory of createdDirectories.reverse()) {
      try {
        fs.rmdirSync(directory);
      } catch {
        // A non-empty pre-existing sibling means the directory must remain.
      }
    }
    if (rollbackConflicts.length > 0) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}; rollback preserved concurrent changes in: ${rollbackConflicts.join(', ')}`,
        { cause: error }
      );
    }
    throw error;
  } finally {
    for (const operation of staged) {
      if (operation.temporary) fs.rmSync(operation.temporary, { force: true });
    }
  }
  return publicPlan(plan, { readOnly: false, applied: true, blocked: false });
}

export function managedUpgradeJson(plan, overrides = {}) {
  return JSON.stringify(publicPlan(plan, overrides), null, 2);
}

function assetNote(asset) {
  if (asset.blocked) return asset.kept ? ' (your edits stay; the template changed too)' : ' (consent required)';
  if (asset.state === 'absent-local') return ' (gitignored; recreated without consent)';
  if (asset.state === 'accepted') return ' (you named this file; its local edits are replaced)';
  if (asset.reason === 'hook-groups-updated') return ' (Ark hooks only; your launcher and your other keys stay)';
  if (asset.kind === 'projection') return asset.willApply ? ' (Ark block only)' : ` (Ark block${asset.linked ? '' : ' with local edits'})`;
  return '';
}

/** Files, and Ark blocks, that this plan does not bring up to date. */
function keptAssets(plan) {
  return plan.assets.filter(
    (asset) =>
      (asset.linked && asset.state !== 'current') ||
      ((asset.nextCommand || asset.unreadable) && (asset.blocked || asset.state === 'customized'))
  );
}

/** Files that stay, one reason each, and the command that gives them up. */
function formatKeptFiles(plan, { tools } = {}) {
  const kept = keptAssets(plan);
  if (kept.length === 0) return [];
  const templates = kept.filter((asset) => asset.kind !== 'projection' && !asset.unreadable && !asset.linked);
  const lines = ['These files stay as they are:'];
  for (const asset of kept) {
    lines.push(`  ${asset.path}${asset.kind === 'projection' ? ' (Ark block)' : ''} — ${asset.reason}`);
  }
  if (templates.length > 0) {
    lines.push(
      'To replace a file with the current template (its edits are lost), name it. This is a preview:',
      `  ${acceptPathCommand(plan.root, templates.map((asset) => asset.path), { tools })}`
    );
  }
  const block = kept.find((asset) => asset.kind === 'projection' && !asset.linked);
  if (block) lines.push('To render the Ark block again:', `  ${block.nextCommand}`);
  return lines;
}

/** Details of a plan. The caller prints the result and the next action after them. */
export function renderManagedUpgrade(plan, options = {}) {
  console.log(options.heading ?? (plan.applied ? 'Ark managed upgrade applied.' : 'Ark managed upgrade preview — this preview changed no file.'));
  console.log(`Profile: ${plan.profile}; hosts: ${plan.hosts.join(', ') || 'shared only'}.`);
  const quiet = (asset) => !options.verbose && asset.state === 'current' && !asset.willApply;
  for (const asset of plan.assets) {
    if (!quiet(asset)) console.log(`  ${String(asset.state).padEnd(12)} ${asset.path}${assetNote(asset)}`);
  }
  const summary = plan.summary;
  const wouldWrite = summary.wouldWrite ?? 0;
  const customizedPreserved = summary.customizedPreserved ?? summary.states?.customized ?? 0;
  const blocked = summary.blocked ?? 0;
  console.log(
    `Managed assets: ${summary.managedAssets ?? plan.assets.length}; current: ${summary.states?.current ?? 0}` +
      `; ${plan.applied ? 'written' : 'would write'}: ${wouldWrite}` +
      (summary.metadataRefresh ? `; metadata refresh: ${summary.metadataRefresh}` : '') +
      `; customized preserved: ${customizedPreserved}; conflicts/deletions kept: ${blocked}.`
  );
  const honesty = plan.selfService ?? projectManagedUpgradeSelfServiceHonesty(plan);
  for (const line of [
    ...formatManagedUpgradeSelfServiceHonesty(honesty),
    ...formatSkillDriftHuman(options.skillDrift ?? buildSkillDriftSummary(plan)),
    ...formatHostSelectionHuman(options.hostSelection ?? buildHostSelectionHonesty(plan)),
    ...formatUpgradeWhatsNewSuggestions(plan.whatsNew ?? buildUpgradeWhatsNewSuggestions(), {
      since: options.previousVersion ?? plan.previousVersion,
      all: options.verbose === true,
    }),
    ...formatKeptFiles(plan, options),
  ]) {
    console.log(line);
  }
}

/** One sentence: what this run did to the project files, or would do. */
export function managedUpgradeResult(plan) {
  const { wouldWrite = 0, blocked = 0, manifestChanged } = plan.summary;
  if (plan.applied) {
    return `Applied ${wouldWrite} content write(s)${manifestChanged ? ', managed manifest' : ''}.`;
  }
  const stays = new Set(keptAssets(plan).map((asset) => asset.path)).size;
  if (wouldWrite > 0 || blocked > 0) return `Planned writes: ${wouldWrite}; files that stay: ${stays}.`;
  const customized = plan.summary.customizedPreserved ?? 0;
  return `Nothing to apply — managed content matches arkgate@${arkPackageVersion()} (${customized} customized preserved).`;
}
