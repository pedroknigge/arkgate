/** What two TypeScript module lookups in one immutable pass may safely share. */
import path from 'node:path';

/**
 * One fresh cache per lookup around a shared `package.json` cache. TypeScript's own
 * directory cache reuses a self-name result across nested package scopes, so only
 * parsed manifests, which do not depend on the importer, are carried over.
 */
export function createPackageAwareCaches(ts, host) {
  if (typeof ts.createModuleResolutionCache !== 'function') return () => undefined;
  const canonicalFileName = host.useCaseSensitiveFileNames
    ? (value) => value
    : (value) => value.toLowerCase();
  const create = (packages) =>
    ts.createModuleResolutionCache(
      host.getCurrentDirectory(),
      canonicalFileName,
      undefined,
      packages
    );
  const packages = create().getPackageJsonInfoCache?.();
  return packages ? () => create(packages) : () => undefined;
}

/**
 * The directory a specifier's resolution really depends on.
 *
 * A relative specifier depends on its containing directory. A package or `paths`
 * specifier only depends on the enclosing `package.json` and `node_modules`, so every
 * directory up to the nearest one that has either shares one answer. Classic
 * resolution also looks for loose files in each ancestor and never shares.
 */
export function createResolutionScopes(ts, root, host) {
  const scopes = new Map();
  const packageScope = (directory) => {
    let scope = scopes.get(directory);
    if (scope !== undefined) return scope;
    const parent = path.dirname(directory);
    const ownsLookup =
      host.fileExists(path.join(directory, 'package.json')) ||
      host.directoryExists(path.join(directory, 'node_modules'));
    scope = ownsLookup || directory === root || parent === directory ? directory : packageScope(parent);
    scopes.set(directory, scope);
    return scope;
  };
  return (specifier, directory, options) => {
    const { moduleResolution } = options;
    const shared =
      moduleResolution !== undefined &&
      moduleResolution !== ts.ModuleResolutionKind?.Classic &&
      !specifier.startsWith('.') &&
      !path.isAbsolute(specifier);
    return shared ? packageScope(directory) : directory;
  };
}
