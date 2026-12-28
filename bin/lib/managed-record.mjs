/**
 * `ark.managed.json`: content identities of the files that Ark generated.
 *
 * A record has one of two origins. `ark upgrade` writes the full contract (hosts, profile,
 * consent). An install writes `origin: "install"`: only proof that a file still has the bytes
 * that Ark wrote, so a later upgrade can update it, or that it was deleted, so the upgrade asks
 * before it creates it again. An install record never selects a host.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { arkCommand } from './package-manager.mjs';
import { shellQuote } from './start-install-recovery.mjs';
import { resolveProjectArkgatePackageJson } from './upgrade-package-decision.mjs';
import { normalizeToolsList, skillContentIdentity } from './skill-install.mjs';

export const MANAGED_MANIFEST_PATH = 'ark.managed.json';
export const MANIFEST_VERSION = '1.0';
const INSTALL_ORIGIN = 'install';

export function contentHash(content) {
  if (content == null) return null;
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

/**
 * Content identity for managed assets. Skill kind delegates to skill-install so
 * doctor stale detection and upgrade classify never drift (single hasher).
 */
export function managedContentIdentity(content, kind = 'gate') {
  if (kind === 'skill') return skillContentIdentity(content);
  return contentHash(Buffer.from(String(content).replace(/\r\n/g, '\n')));
}

export function serializeManifest(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function isInstallRecord(manifest) {
  return manifest?.origin === INSTALL_ORIGIN;
}

function readText(root, relativePath) {
  try {
    return fs.readFileSync(path.join(root, relativePath), 'utf8');
  } catch {
    return null;
  }
}

function entryIdentity(entry, content) {
  return managedContentIdentity(content, entry.templateId.startsWith('skill:') ? 'skill' : 'gate');
}

/** Entries whose file still has the recorded content. */
export function unmodifiedEntries(root, entries) {
  return entries.filter((entry) => {
    const content = readText(root, entry.path);
    return content !== null && entryIdentity(entry, content) === entry.contentIdentity;
  });
}

function readRecord(root) {
  const text = readText(root, MANAGED_MANIFEST_PATH);
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    const usable =
      Array.isArray(value?.assets) &&
      value.assets.every((entry) => typeof entry?.path === 'string' && typeof entry.templateId === 'string');
    return usable ? { text, value } : null;
  } catch {
    return null;
  }
}

/** True when `ark upgrade` manages this project, so its record selects the hosts. */
export function hasUpgradeRecord(root) {
  return fs.existsSync(path.join(root, MANAGED_MANIFEST_PATH)) && !isInstallRecord(readRecord(root)?.value);
}

/** Paths that are on disk exactly as Ark recorded them. */
export function unmodifiedPaths(root, record = readRecord(root)) {
  return new Set(unmodifiedEntries(root, record?.value.assets ?? []).map((entry) => entry.path));
}

/** Entries after Ark itself wrote `contentAfter(path)`; null means that the file is gone. */
function rewriteEntries(assets, unmodified, contentAfter) {
  return assets.flatMap((entry) => {
    const content = contentAfter(entry.path);
    if (content === undefined) return entry;
    if (content === null) return [];
    if (!unmodified.has(entry.path)) return entry;
    return {
      ...entry,
      baseHash: contentHash(Buffer.from(content)),
      contentIdentity: entryIdentity(entry, content),
    };
  });
}

/**
 * Run an Ark command that rewrites generated files in place (a runner, a baseline flag, the
 * AGENTS.md block). A file that was unmodified before stays recorded as unmodified.
 */
export function withManagedRecord(root, write) {
  const record = readRecord(root);
  if (!record) return write();
  const unmodified = unmodifiedPaths(root, record);
  const result = write();
  const next = serializeManifest({
    ...record.value,
    assets: rewriteEntries(record.value.assets, unmodified, (file) =>
      unmodified.has(file) ? (readText(root, file) ?? undefined) : undefined
    ),
  });
  if (JSON.stringify(JSON.parse(next)) !== JSON.stringify(record.value)) {
    fs.writeFileSync(path.join(root, MANAGED_MANIFEST_PATH), next);
  }
  return result;
}

/**
 * Record text after a host removal, or null when it does not change.
 * @param {string} root
 * @param {string} host
 * @param {Map<string, string|null>} contents new content per path, null for a deleted file
 */
export function recordWithoutHost(root, host, contents) {
  const record = readRecord(root);
  if (!record) return null;
  const { value } = record;
  const unmodified = unmodifiedPaths(root, record);
  const next = {
    ...value,
    hosts: Array.isArray(value.hosts) ? value.hosts.filter((name) => name !== host) : [],
    assets: rewriteEntries(value.assets, unmodified, (file) => contents.get(file)),
  };
  return JSON.stringify(next) === JSON.stringify(value) ? null : serializeManifest(next);
}

/**
 * Record the catalog files that are on disk exactly as this install generated them. Entries of
 * other files stay; a record that `ark upgrade` wrote keeps its contract.
 */
export function recordInstall(root, { assets, hosts, profile, updateOnly = false }) {
  const manifestFile = path.join(root, MANAGED_MANIFEST_PATH);
  const record = readRecord(root);
  if (!record && (updateOnly || fs.existsSync(manifestFile))) return;
  const add = !updateOnly && (!record || isInstallRecord(record.value));
  const byPath = new Map((record?.value.assets ?? []).map((entry) => [entry.path, entry]));
  for (const asset of assets) {
    if (!add && !byPath.has(asset.relativePath)) continue;
    const content = readText(root, asset.relativePath);
    if (content === null) continue;
    const contentIdentity = managedContentIdentity(content, asset.kind);
    if (contentIdentity !== managedContentIdentity(asset.content, asset.kind)) continue;
    byPath.set(asset.relativePath, {
      path: asset.relativePath,
      templateId: asset.templateId,
      scope: asset.scope,
      baseHash: contentHash(Buffer.from(content)),
      contentIdentity,
    });
  }
  const entries = [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path));
  const next = record
    ? { ...record.value, assets: entries }
    : { schemaVersion: MANIFEST_VERSION, origin: INSTALL_ORIGIN, profile, hosts, assets: entries };
  const text = serializeManifest(next);
  if (text !== record?.text) fs.writeFileSync(manifestFile, text);
}

function isSameDirectory(left, right) {
  try {
    return fs.realpathSync(left) === fs.realpathSync(right);
  } catch {
    return path.resolve(left) === path.resolve(right);
  }
}

/**
 * An `arkgate` command of this project that works when it is pasted where the user is. A package
 * runner finds the installed package only in the project, so another directory gets its path.
 */
export function projectArkCommand(root, argsStr) {
  const installed = isSameDirectory(root, process.cwd()) ? null : resolveProjectArkgatePackageJson(root);
  const cli = path.join(path.dirname(installed ?? ''), 'bin', 'ark.mjs');
  if (installed === null || !fs.existsSync(cli)) return arkCommand(root, 'arkgate', argsStr);
  return `node ${shellQuote(cli)} ${argsStr}`;
}

/** Preview command that replaces customized generated files. The user names each file. */
export function acceptPathCommand(root, paths, { tools } = {}) {
  const where = isSameDirectory(root, process.cwd()) ? '' : ` --root ${shellQuote(path.resolve(root))}`;
  const selection = tools ? ` --tools ${shellQuote([...normalizeToolsList(tools)].join(','))}` : '';
  return projectArkCommand(
    root,
    `upgrade --no-install${where}${selection} --accept-path ${shellQuote(paths.join(','))}`
  );
}
