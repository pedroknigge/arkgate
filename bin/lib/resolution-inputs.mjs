/** Changed files that can send the imports of unchanged files to other targets. */
import fs from 'node:fs';
import path from 'node:path';
import { gitShowText, listChangedPaths, readFilesAt, runGit } from './git-change-scope.mjs';

/** Fields of package.json that decide where an import goes. */
const RESOLUTION_FIELDS = ['name', 'imports', 'exports', 'main', 'module', 'types', 'typings', 'typesVersions', 'tsconfig'];

const isTsconfig = (file) => /^[tj]sconfig(?:\..+)?\.json$/.test(path.posix.basename(file));

/** A file that can send the imports of unchanged files to other targets. */
export const isResolutionInput = (file) => path.posix.basename(file) === 'package.json' || isTsconfig(file);

function resolutionFieldsOf(text) {
  try {
    const value = JSON.parse(text);
    return JSON.stringify(RESOLUTION_FIELDS.map((field) => value[field]));
  } catch {
    return text;
  }
}

/**
 * True when `file` in `directory` can move an import now. A dependency or a script in package.json
 * moves none: only the resolution fields count. `readBefore` gives the text at the base, or null.
 */
export function changesResolution(directory, file, readBefore) {
  if (!isResolutionInput(file)) return false;
  if (path.posix.basename(file) !== 'package.json') return true;
  const absolute = path.join(directory, file);
  const now = fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : null;
  return resolutionFieldsOf(readBefore(file)) !== resolutionFieldsOf(now);
}

const COMMENTS_AND_STRINGS = /("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/** The specifiers in `extends` of a tsconfig, which can have comments. */
function extendsOf(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const [, value = ''] =
    /"extends"\s*:\s*(\[[^\]]*\]|"[^"]*")/.exec(text.replace(COMMENTS_AND_STRINGS, '$1')) ?? [];
  return [...value.matchAll(/"([^"]+)"/g)].map(([, target]) => target);
}

/** The path from the repository root of a file, behind its links when it exists. */
function inRepository(top, file) {
  const real = fs.existsSync(file) ? fs.realpathSync(file) : file;
  return path.relative(top, real).split(path.sep).join('/');
}

/**
 * The path from the repository root of the config that `extends` names, also when it is deleted. A
 * path that ends in `/` is a package: its `exports` or its `tsconfig` field names the file.
 */
function extendedConfig(top, file, target) {
  const isFile = (name) => fs.statSync(name, { throwIfNoEntry: false })?.isFile() === true;
  const named = target.endsWith('.json') ? target : `${target}.json`;
  if (target.startsWith('.') || path.isAbsolute(target)) {
    const written = path.resolve(top, path.dirname(file), target);
    return inRepository(top, isFile(written) ? written : path.resolve(top, path.dirname(file), named));
  }
  const [name] = /^(?:@[^/]+\/)?[^/]+/.exec(target);
  for (let directory = path.join(top, path.dirname(file)); ; directory = path.dirname(directory)) {
    const installed = path.join(directory, 'node_modules');
    if (fs.existsSync(path.join(installed, name))) {
      const written = [target, named, `${target}/tsconfig.json`].map((one) => path.join(installed, one)).find(isFile);
      return written ? inRepository(top, written) : `${inRepository(top, path.join(installed, name))}/`;
    }
    if (path.relative(top, directory) === '' || path.dirname(directory) === directory) return undefined;
  }
}

/** The tsconfigs in `starts`, and each config that they extend, directly or through another. */
function configChain(top, starts) {
  const chain = new Set(starts);
  for (const file of chain) {
    for (const target of extendsOf(path.join(top, file))) {
      const extended = extendedConfig(top, file, target);
      if (extended) chain.add(extended);
    }
  }
  return chain;
}

/**
 * Changed files that decide where the imports of this root go: its own ones, the ones of the
 * directories above it, and each config that these tsconfigs extend. `tsconfig` is the one that the
 * command names. When Git cannot list this root either, the check that needs the changed paths
 * reports it.
 */
export function changedResolutionInputs(root, baseRef, tsconfig) {
  const answer = runGit(root, ['rev-parse', '--show-prefix', '--show-cdup']);
  const [prefix = '', up = ''] = String(answer.stdout ?? '').split('\n');
  const top = path.join(fs.realpathSync(root), up);
  const listed = listChangedPaths(top, baseRef);
  if (!listed.ok) return listChangedPaths(root, baseRef).ok ? ['a file above this project that Git did not list'] : [];
  const fork = runGit(top, ['merge-base', baseRef, 'HEAD']).stdout?.trim();
  const reaches = (file) => file.startsWith(prefix) || prefix.startsWith(file.slice(0, file.lastIndexOf('/') + 1));
  /** A folder that is new, or that is no more, holds no unchanged file that an import can leave. */
  const comesOrGoes = (file) => {
    const folder = path.posix.dirname(file);
    return folder !== '.' && (gitShowText(top, fork || baseRef, folder) === null || !fs.existsSync(path.join(top, folder)));
  };
  const changed = listed.paths.filter((file) => /\.jsonc?$/.test(file));
  const inputs = changed.filter((file) => reaches(file) && isResolutionInput(file));
  let texts = new Map();
  try {
    texts = readFilesAt(top, fork || baseRef, inputs);
  } catch {
    // A partial clone without a network cannot read the old text: each input then counts as changed.
  }
  const moved = inputs.filter((file) => changesResolution(top, file, (name) => texts.get(name)) && !comesOrGoes(file));
  if (moved.length === changed.length) return moved;
  const configs = runGit(top, [
    'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*sconfig*.json',
  ]).stdout;
  const starts = String(configs ?? '').split('\0').filter((file) => reaches(file) && isTsconfig(file));
  if (tsconfig) starts.push(inRepository(top, path.resolve(root, tsconfig)));
  const chain = configChain(top, starts);
  const packages = [...chain].filter((entry) => entry.endsWith('/'));
  /** A package.json gives no compiler option: only its resolution fields count. */
  const extended = (file) =>
    path.posix.basename(file) !== 'package.json' &&
    (chain.has(file) || packages.some((folder) => file.startsWith(folder)));
  return changed.filter((file) => moved.includes(file) || (extended(file) && !comesOrGoes(file)));
}
