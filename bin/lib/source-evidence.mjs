/**
 * Per-file source evidence for the invariant-coverage and ArkRules-hint loaders.
 *
 * Both need every governed and test file, but only a few answers from each: the
 * structural hint flags, and whether the text names a declared invariant or
 * coverage symbol. Those answers are a function of (catalog, text), so they are
 * kept per file and an unchanged file is neither read nor held in memory.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { deriveArkRuleFileHints } from './arkrules-sensors.mjs';
import {
  readCacheFile,
  scanToolIdentity,
  settledBefore,
  writeCacheFile,
} from './scan-cache.mjs';

export const SOURCE_EVIDENCE_FILENAME = 'evidence-v1.json.gz';

const HINT_FLAGS = [
  ['orchestrationHeavy', 1],
  ['adapterThick', 2],
  ['persistenceWrite', 4],
];
const NAMES_INVARIANT = 8;
const NAMES_SYMBOL = 16;

function hintFromBits(bits) {
  const hint = {};
  for (const [flag, bit] of HINT_FLAGS) if (bits & bit) hint[flag] = true;
  return Object.keys(hint).length > 0 ? hint : null;
}

/** One pass over a text for all names, instead of one pass for each name. */
function namesAnyOf(names) {
  if (names.length === 0) return () => false;
  const pattern = new RegExp(
    [...new Set(names)].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  );
  return (text) => pattern.test(text);
}

/** Declared name of `Aggregate.method`: the last segment is what coverage searches for. */
function declaredSymbolNames(arkRules) {
  return (arkRules?.invariants ?? [])
    .map((inv) => inv?.coverage?.symbol)
    .filter((symbol) => typeof symbol === 'string')
    .map((symbol) => symbol.split('.').pop())
    .filter((name) => name.length > 0);
}

/**
 * @param {{
 *   root: string,
 *   arkRules: { invariants?: Array<{ id?: unknown, coverage?: { symbol?: unknown } }> },
 *   invariantIds: string[],
 *   withHints: boolean,
 *   cachePath: string | null,
 * }} options
 */
export function openSourceEvidence({ root, arkRules, invariantIds, withHints, cachePath }) {
  const symbolNames = declaredSymbolNames(arkRules);
  const namesInvariant = namesAnyOf(invariantIds);
  const namesSymbol = namesAnyOf(symbolNames);
  const startedAtMs = Date.now();
  const identity = cachePath
    ? createHash('sha256')
        .update(
          JSON.stringify([
            scanToolIdentity(),
            fs.realpathSync(root),
            invariantIds,
            symbolNames,
            withHints,
          ])
        )
        .digest('hex')
    : '';
  const stored = cachePath ? readCacheFile(cachePath) : null;
  const known = new Map(
    stored?.identity === identity && stored.entries && typeof stored.entries === 'object'
      ? Object.entries(stored.entries)
      : []
  );
  const inspected = new Map();
  let reused = 0;

  const deriveBits = (rel, text) => {
    let bits = 0;
    const hint = withHints ? deriveArkRuleFileHints(rel, text) : null;
    for (const [flag, bit] of HINT_FLAGS) if (hint?.[flag]) bits |= bit;
    if (namesInvariant(text)) bits |= NAMES_INVARIANT;
    if (namesSymbol(text)) bits |= NAMES_SYMBOL;
    return bits;
  };

  return {
    /**
     * Text a coverage scan can use from this file, or '' when it names nothing
     * the catalog declares. Throws like `readFileSync` when a read is needed.
     * @param {string} rel
     * @param {string} absolute
     * @param {fs.Stats} stat
     * @param {boolean} asTest
     */
    read(rel, absolute, stat, asTest) {
      const wanted = asTest ? NAMES_INVARIANT : NAMES_SYMBOL;
      const entry = known.get(rel);
      if (
        Array.isArray(entry) &&
        entry[0] === stat.mtimeMs &&
        entry[1] === stat.ctimeMs &&
        entry[2] === stat.size &&
        entry[4] === stat.ino &&
        Number.isInteger(entry[3])
      ) {
        inspected.set(rel, entry);
        reused += 1;
        return entry[3] & wanted ? fs.readFileSync(absolute, 'utf8') : '';
      }
      const text = fs.readFileSync(absolute, 'utf8');
      const bits = deriveBits(rel, text);
      inspected.set(rel, [stat.mtimeMs, stat.ctimeMs, stat.size, bits, stat.ino]);
      return bits & wanted ? text : '';
    },
    /** Structural hint of a file `read` already judged: null = none, undefined = not judged. */
    hint(rel) {
      const entry = inspected.get(rel);
      return entry ? hintFromBits(entry[3]) : undefined;
    },
    /** Persist when the tree moved. Unsettled files are left out, so they are re-read. */
    save() {
      if (!cachePath || (reused === inspected.size && reused === known.size)) return;
      const entries = {};
      for (const [rel, entry] of inspected) {
        if (settledBefore({ mtimeMs: entry[0], ctimeMs: entry[1] }, startedAtMs)) {
          entries[rel] = entry;
        }
      }
      writeCacheFile(cachePath, { identity, entries });
    },
  };
}
