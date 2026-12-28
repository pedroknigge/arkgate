/**
 * The one-file write gate judges a specifier with the module resolution of ark-check:
 * TypeScript itself, with the explicit tsconfig or the one nearest to the importer.
 * A target that is not written yet is judged by the paths TypeScript looked for.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  layerForRelativePath,
  matchingLayersForRelativePath,
} from '../ark-layer-match.mjs';
import { isCandidateSourceInScope } from './prepare-change.mjs';
import {
  ASSET_DECLARATION,
  openCandidateTree,
  openSpecifierResolver,
  relativeFallbackCandidates,
} from './resolved-candidate-facts.mjs';
import { canonicalPathLoose } from './hook-paths.mjs';

const SOURCE_EXT = /\.[cm]?[jt]sx?$/i;
const DECLARATION_EXT = /\.d\.[cm]?ts$/i;
/** The bundler gives the text or the address of the file, never its module. */
const NOT_A_MODULE_QUERY = /[?&](?:raw|url)(?:[&=]|$)/;

/**
 * Every file whose content or existence decides the compiler options of `root`: the
 * `tsconfig.json` probes up to the first one that exists, the explicit tsconfig, and what each of them extends.
 */
export function tsconfigInputPaths(ts, root, explicit) {
  if (!ts?.sys || !ts.readConfigFile || !ts.parseJsonConfigFileContent) return [];
  const inputs = new Set();
  for (let directory = path.resolve(root); ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'tsconfig.json');
    inputs.add(candidate);
    if (ts.sys.fileExists(candidate) || path.dirname(directory) === directory) break;
  }
  if (explicit) inputs.add(path.resolve(root, explicit));
  const observed = (read) => (fileName) => {
    inputs.add(path.resolve(fileName));
    return read(fileName);
  };
  const readFile = observed(ts.sys.readFile);
  for (const top of [...inputs].filter((candidate) => ts.sys.fileExists(candidate))) {
    try {
      const read = ts.readConfigFile(top, readFile);
      if (read.error) continue;
      ts.parseJsonConfigFileContent(
        read.config,
        {
          useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
          readDirectory: () => [],
          fileExists: observed(ts.sys.fileExists),
          readFile,
        },
        path.dirname(top),
        undefined,
        top
      );
    } catch {
      // A malformed config is still an input.
    }
  }
  return [...inputs];
}

function isRelative(specifier) {
  return /^\.{1,2}(?:[/\\]|$)/.test(specifier);
}

/** Project-relative path, or undefined outside the project. */
function relativeInside(root, absolute) {
  const relative = path.relative(root, absolute);
  if (relative === '' || path.isAbsolute(relative) || /^\.\.(?:[/\\]|$)/.test(relative)) return undefined;
  return relative.split(path.sep).join('/');
}

function isProjectCode(relative) {
  return relative !== undefined && !relative.split('/').includes('node_modules');
}

/**
 * Of the names one path can have (`money.ts`, `money/index.ts`), the one whose layer
 * pattern is most specific: an explicit `money.ts` beats `src/lib/**`.
 */
function mostSpecific(relatives, layers) {
  let best;
  for (const relPath of relatives) {
    const layer = layerForRelativePath(relPath, layers);
    if (!layer) continue;
    const score =
      matchingLayersForRelativePath(relPath, layers).find((row) => row.layer === layer)?.score ?? -1;
    if (!best || score > best.score) best = { relPath, layer, score };
  }
  return best && { relPath: best.relPath, layer: best.layer, onDisk: false };
}

/**
 * True for a path that only a catch-all (`*` or `baseUrl`) gives, when the project has no
 * such folder: an npm package that is not installed must not look like `src/<package>`.
 */
function isCatchAllGuess(session, options, specifier, absolute) {
  const bases = (options.paths?.['*'] ?? []).map((target) =>
    path.resolve(options.baseUrl ?? options.pathsBasePath ?? session.root, target.replaceAll('*', () => specifier))
  );
  if (options.baseUrl) bases.push(path.resolve(options.baseUrl, specifier));
  if (!bases.some((base) => absolute.startsWith(base))) return false;
  const [first] = specifier.split('/');
  const segments = absolute.split(path.sep);
  const at = segments.lastIndexOf(first);
  return at === -1 || !session.directoryExists(segments.slice(0, at + 1).join(path.sep));
}

/**
 * Resolver for the write gate: `(specifier, importer, proposedFile)` or `(sourceFile)` →
 * `{ relPath, layer, onDisk }`. `proposedFile` counts as written; it defaults to the importer.
 * `noLayerEdge` marks project code that gives ark-check no layer edge (an asset, a lone
 * declaration, code of another workspace package that no layer owns). `unbuilt` marks a file
 * that only the build of a workspace package writes.
 *
 * Call `refresh()` before each verdict: answers are kept until then.
 */
export function createImportTargetResolver(ts, root, config, { tsconfig } = {}) {
  const layers = config?.layers ?? [];
  if (layers.length === 0) return undefined;
  const canonicalRoot = canonicalPathLoose(root);
  const sessions = new Map();
  const answers = new Map();
  const unjudged = new Map();
  let tree;

  const sessionFor = (proposed) => {
    let session = sessions.get(proposed);
    if (!session) {
      session = openSpecifierResolver({
        root: canonicalRoot,
        ts,
        tsconfig,
        layers,
        ...(proposed ? { present: [proposed] } : {}),
      });
      sessions.set(proposed, session);
    }
    return session;
  };

  /** Like ark-check, a link names a file only when no include entry reaches the real one. */
  const governedPath = (absolute) => {
    const real = relativeInside(canonicalRoot, canonicalPathLoose(absolute));
    const lexical = relativeInside(path.resolve(root), path.resolve(root, absolute));
    if (real === undefined || !lexical || real === lexical) return real;
    return !isCandidateSourceInScope(config, real) && isCandidateSourceInScope(config, lexical)
      ? lexical
      : real;
  };

  const sourceFile = (value) => {
    const relPath = governedPath(path.resolve(root, value));
    if (!relPath) return undefined;
    const onDisk = fs.statSync(path.join(canonicalRoot, relPath), { throwIfNoEntry: false })?.isFile();
    return { relPath, layer: layerForRelativePath(relPath, layers), onDisk: onDisk === true };
  };

  const projectTarget = (target, throughPackage) => {
    let relPath = target;
    let layer = layerForRelativePath(target, layers);
    if (layer === undefined && !isCandidateSourceInScope(config, target)) {
      // A governed link can lead to it. Only a walk of the governed tree finds that link.
      tree ??= openCandidateTree({ root: canonicalRoot, config });
      const real = path.join(canonicalRoot, ...target.split('/'));
      relPath = tree.fileAliases.get(real)?.relative ?? target;
      layer = layerForRelativePath(relPath, layers);
    }
    return {
      relPath,
      layer,
      onDisk: true,
      ...(layer === undefined && throughPackage ? { noLayerEdge: true } : {}),
    };
  };

  const onDiskTarget = (session, specifier, containing) => {
    const { file, target, real, throughPackage, asset } = session.resolve(specifier, containing);
    if (asset) return { hit: { relPath: asset, noLayerEdge: true } };
    if (!file) return undefined;
    if (target) return { hit: projectTarget(target, throughPackage) };
    const relPath = relativeInside(canonicalRoot, real);
    return {
      hit: isProjectCode(relPath) ? { relPath, onDisk: true, noLayerEdge: true } : undefined,
    };
  };

  /** Judge a target TypeScript does not find: an asset, or a file that comes later. */
  const missingTarget = (session, specifier, containing) => {
    const relative = isRelative(specifier);
    const options = relative ? {} : session.optionsFor(containing);
    const directories = new Map();
    const realRelative = (absolute) => {
      if (!relativeInside(canonicalRoot, absolute)) return undefined;
      const directory = path.dirname(absolute);
      let realDirectory = directories.get(directory);
      if (realDirectory === undefined) {
        realDirectory = canonicalPathLoose(directory);
        directories.set(directory, realDirectory);
      }
      const relPath = relativeInside(canonicalRoot, path.join(realDirectory, path.basename(absolute)));
      return isProjectCode(relPath) ? relPath : undefined;
    };
    const lookups = [...session.lookups(specifier, containing)];
    if (relative) lookups.push(...relativeFallbackCandidates(specifier, containing));
    /** One entry per target path, in TypeScript's order. */
    const byStem = new Map();
    const name = path.posix.basename(specifier);
    for (const lookup of lookups) {
      const absolute = path.resolve(lookup);
      const relPath = SOURCE_EXT.test(absolute) ? realRelative(absolute) : undefined;
      if (!relPath) continue;
      const asset = ASSET_DECLARATION.test(absolute)
        ? absolute.replace(ASSET_DECLARATION, '$1')
        : absolute.replace(SOURCE_EXT, '');
      if (path.basename(asset) === name && session.fileExists(asset)) {
        return { relPath: realRelative(asset), onDisk: true, noLayerEdge: true };
      }
      if (DECLARATION_EXT.test(relPath)) continue;
      if (!relative && isCatchAllGuess(session, options, specifier, absolute)) continue;
      const stem = relPath.replace(SOURCE_EXT, '').replace(/\/index$/, '');
      if (!byStem.has(stem)) byStem.set(stem, []);
      byStem.get(stem).push(relPath);
    }
    for (const relatives of byStem.values()) {
      const hit = mostSpecific(relatives, layers);
      if (hit) return hit;
    }
    if (relative || session.resolve(specifier, containing).external) return undefined;
    // A project file by its path from the root, through an alias that only a bundler knows.
    const written = relativeFallbackCandidates(`./${specifier}`, path.join(canonicalRoot, 'root.ts'))
      .map((candidate) => (session.fileExists(candidate) ? realRelative(candidate) : undefined))
      .find((relPath) => relPath !== undefined && isCandidateSourceInScope(config, relPath));
    return written && { relPath: written, layer: layerForRelativePath(written, layers), onDisk: true };
  };

  const specifierTarget = (specifier, importer, proposedFile) => {
    if (!ts?.resolveModuleName) return undefined; // The gate refuses the write without a host.
    const containing = path.join(
      canonicalRoot,
      ...((importer && governedPath(path.resolve(root, importer))) || 'snippet.ts').split('/')
    );
    const proposed = proposedFile && governedPath(path.resolve(root, proposedFile));
    const session = sessionFor(proposed);
    const query = specifier.indexOf('?');
    const name = query > 0 ? specifier.slice(0, query) : specifier;
    const found = onDiskTarget(session, name, containing);
    const hit = found ? found.hit : missingTarget(session, name, containing);
    if (query > 0 && hit?.onDisk && NOT_A_MODULE_QUERY.test(specifier)) {
      return { relPath: hit.relPath, onDisk: true, noLayerEdge: true };
    }
    if (!found && !hit?.layer && !isRelative(name) && session.reasons.length > 0) {
      unjudged.set(specifier, session.reasons[0]);
    }
    return hit && !found && session.resolve(name, containing).unbuilt ? { ...hit, unbuilt: true } : hit;
  };

  const resolveTarget = (specifierOrFile, importer, proposedFile = importer) => {
    if (!specifierOrFile || typeof specifierOrFile !== 'string') return undefined;
    const key = `${proposedFile ?? ''}\0${importer ?? ''}\0${specifierOrFile}`;
    if (answers.has(key)) return answers.get(key);
    let hit;
    if (importer) {
      hit = specifierTarget(specifierOrFile, importer, proposedFile);
    } else if (!isRelative(specifierOrFile)) {
      // One argument: the written file itself, or an import of source that has no path.
      hit = sourceFile(specifierOrFile);
      if (!path.isAbsolute(specifierOrFile) && !hit?.layer && !hit?.onDisk) {
        hit = specifierTarget(specifierOrFile) ?? hit;
      }
    }
    answers.set(key, hit);
    return hit;
  };
  resolveTarget.refresh = () => {
    sessions.clear();
    answers.clear();
    unjudged.clear();
    tree = undefined;
  };
  /** Specifiers that found nothing while a tsconfig could not be read, with the reason. */
  resolveTarget.unjudged = () =>
    [...unjudged].map(([specifier, reason]) => ({ specifier, ...reason }));
  return resolveTarget;
}
