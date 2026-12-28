/**
 * The TypeScript compiler API that ark-check would load for this project, so the extras
 * read the syntax tree in the editor too. Null when none is installed.
 */
import { createRequire } from 'node:module';
import type { TsAstLike } from '../domain/sourcePolicy';

const typeScriptByProject = new Map<string, TsAstLike | null>();

function loadTypeScriptFrom(requireFrom: NodeRequire): TsAstLike | null {
  for (const specifier of ['typescript', 'typescript-ark-host']) {
    try {
      const candidate = requireFrom(specifier) as TsAstLike;
      if (candidate && typeof candidate.createSourceFile === 'function') return candidate;
    } catch {
      /* try the next host */
    }
  }
  return null;
}

export function projectTypeScript(configPath: string): TsAstLike | null {
  if (typeScriptByProject.has(configPath)) return typeScriptByProject.get(configPath) ?? null;
  let loaded: TsAstLike | null = null;
  try {
    const requireFromProject = createRequire(configPath);
    loaded = loadTypeScriptFrom(requireFromProject);
    if (!loaded) {
      // Match bin/lib/typescript-host.mjs: if the project has no usable
      // TypeScript, fall back to ArkGate's own typescript-ark-host dependency.
      const arkgatePackage = requireFromProject.resolve('arkgate/package.json');
      loaded = loadTypeScriptFrom(createRequire(arkgatePackage));
    }
  } catch {
    loaded = null;
  }
  typeScriptByProject.set(configPath, loaded);
  return loaded;
}
