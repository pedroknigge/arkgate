/**
 * Importer graph for the flat-parent doctor suggestion.
 *
 * Prefers the importer index the scan projected from resolved facts (ADR 0037),
 * then raw resolved dependency facts. Without either it scans the text and resolves each
 * specifier like ark-check, so an `@/…` or workspace importer is never invisible.
 * Advisory input only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { importerGraphFromIndex } from './import-graph-projection.mjs';
import { createResolver } from './outside-importers.mjs';

const SPEC_MARKS = [' from "', " from '", ' from `', 'require("', "require('", 'import("', "import('"];

function withoutComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i + 1 < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i = Math.min(text.length, i + 2);
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Every string module specifier in `text` (relative and bare). */
function moduleSpecifiers(text) {
  const specs = [];
  const source = withoutComments(String(text));
  let i = 0;
  while (i < source.length) {
    let at = -1;
    let mark = '';
    for (const candidate of SPEC_MARKS) {
      const found = source.indexOf(candidate, i);
      if (found !== -1 && (at === -1 || found < at)) {
        at = found;
        mark = candidate;
      }
    }
    if (at === -1) break;
    const quote = mark[mark.length - 1];
    const start = at + mark.length;
    const end = source.indexOf(quote, start);
    if (end === -1) break;
    const spec = source.slice(start, end);
    if (spec.length > 0) specs.push(spec);
    i = end + 1;
  }
  return specs;
}

function readText(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return '';
  }
}

function addEdge(graph, target, importer) {
  let set = graph.get(target);
  if (!set) {
    set = new Set();
    graph.set(target, set);
  }
  set.add(importer);
}

/**
 * target file → every file that imports it (value and type-only edges; a
 * peerIsolation wall judges both).
 * @param {{ root: string, files: string[], facts?: object, ts?: object }} input
 */
export function flatParentImporterGraph({ root, files, facts, ts }) {
  if (facts?.importGraph) return importerGraphFromIndex(facts.importGraph);
  const graph = new Map();
  const fileSet = new Set(files);
  const dependencies = Array.isArray(facts?.dependencies) ? facts.dependencies : null;
  if (dependencies && dependencies.length > 0) {
    for (const dep of dependencies) {
      if (dep?.resolution !== 'resolved-project' || typeof dep.target !== 'string') continue;
      if (typeof dep.from !== 'string' || dep.from === dep.target) continue;
      addEdge(graph, dep.target, dep.from);
    }
    return graph;
  }
  const resolve = createResolver(ts, root, fileSet);
  for (const file of files) {
    for (const spec of moduleSpecifiers(readText(root, file))) {
      const target = resolve(spec, file);
      if (target && target !== file) addEdge(graph, target, file);
    }
  }
  return graph;
}
