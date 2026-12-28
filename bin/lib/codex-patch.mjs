/**
 * Codex `apply_patch` text → the files it leaves behind.
 *
 * The parser follows the Codex engine and never gives up on the whole patch: a section that it
 * cannot read goes to `unread`, and the other sections still give their writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isInOtherProject, relativeOnDisk } from './hook-paths.mjs';

const FILE_DIRECTIVE = /^\*\*\* (Add|Update|Delete) File: (.+)$/;
const MOVE_DIRECTIVE = /^\*\*\* Move to: (.+)$/;
const BEGIN_PATCH = '*** Begin Patch';
const END_PATCH = '*** End Patch';
const END_OF_FILE = '*** End of File';
const HEREDOC_START = /^<<(['"]?)EOF\1$/;

const textLines = (text) => text.replace(/\r\n/g, '\n').split('\n');

/** The path a directive line names, `null` for another line. Spaces around the line do not count. */
function directivePath(line) {
  const text = line.trim();
  const match = text.match(FILE_DIRECTIVE);
  return (match ? match[2] : text.match(MOVE_DIRECTIVE)?.[1])?.trim() ?? null;
}

/** Every path that a line of the patch may name as a target, also in a section nobody can read. */
export function codexPatchTargets(patch) {
  if (typeof patch !== 'string') return [];
  return textLines(patch).map(directivePath).filter((target) => target !== null);
}

/** The lines between Begin Patch and End Patch. Codex also accepts the patch in a heredoc. */
function patchBody(patch) {
  let lines = textLines(patch.trim());
  if (HEREDOC_START.test(lines[0]) && lines.at(-1).endsWith('EOF')) {
    lines = textLines(lines.slice(1, -1).join('\n').trim());
  }
  const begins = lines[0].trim() === BEGIN_PATCH;
  const ends = lines.length > 1 && lines.at(-1).trim() === END_PATCH;
  lines = lines.slice(begins ? 1 : 0, ends ? -1 : undefined);
  if (lines[0]?.trim().startsWith('*** Environment ID:')) lines.shift();
  return { lines, framed: begins && ends };
}

/**
 * One section for each file directive. A directive may have spaces around it, but not inside an
 * update hunk, where a leading space makes it a context line.
 */
function patchSections(lines) {
  const sections = [];
  const stray = [];
  for (let index = 0; index < lines.length; ) {
    const match = lines[index].trim().match(FILE_DIRECTIVE);
    if (!match) {
      if (lines[index].trim() !== '') stray.push(lines[index]);
      index += 1;
      continue;
    }
    const section = { action: match[1], path: match[2].trim(), body: [] };
    sections.push(section);
    index += 1;
    if (section.action === 'Update') {
      const move = lines[index]?.match(MOVE_DIRECTIVE);
      if (move) {
        section.moveTo = move[1].trim();
        index += 1;
      }
    }
    const isNext = (line) =>
      FILE_DIRECTIVE.test(section.action === 'Update' ? line.trimEnd() : line.trim());
    for (; index < lines.length && !isNext(lines[index]); index += 1) section.body.push(lines[index]);
  }
  return { sections, stray };
}

/** Codex compares ASCII text with typographic text: the last of its match passes. */
function asciiPunctuation(line) {
  return line
    .trim()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018-\u201B]/g, "'")
    .replace(/[\u201C-\u201F]/g, '"')
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ');
}

const MATCH_PASSES = [(line) => line, (line) => line.trimEnd(), (line) => line.trim(), asciiPunctuation];

/** Codex-style sequence seek: each pass is less strict than the one before it. */
function seekSequence(source, pattern, start, eof) {
  if (pattern.length === 0) return start;
  const lastStart = source.length - pattern.length;
  for (const normalize of MATCH_PASSES) {
    const wanted = pattern.map(normalize);
    const matchesAt = (at) => wanted.every((line, index) => normalize(source[at + index]) === line);
    if (eof && lastStart >= start && matchesAt(lastStart)) return lastStart;
    for (let at = start; at <= lastStart; at += 1) {
      if (matchesAt(at)) return at;
    }
  }
  return -1;
}

/**
 * Parse one Update File body into chunks. The first chunk may omit its `@@` header;
 * `*** End of File` may close a chunk; a bare empty line is an empty context line.
 * Returns null for any line outside the Codex apply_patch grammar.
 */
function parseUpdateChunks(lines) {
  const chunks = [];
  let chunk = null;
  const open = (anchors) => {
    chunk = { anchors, entries: [], eof: false };
    chunks.push(chunk);
  };
  for (const line of lines) {
    if (line.startsWith('@@')) {
      const anchor = line.slice(2).trim();
      // `@@ class A` then `@@ method()`: the second anchor is below the first.
      if (chunk && chunk.entries.length === 0) chunk.anchors.push(anchor);
      else open([anchor]);
    } else if (line === END_OF_FILE) {
      if (!chunk || chunk.entries.length === 0 || chunk.eof) return null;
      chunk.eof = true;
    } else if (chunk?.eof) {
      if (line.trim() !== '') return null;
    } else if (line === '' || /^[ +-]/.test(line)) {
      if (!chunk) open([]);
      chunk.entries.push(line === '' ? ' ' : line);
    } else {
      return null;
    }
  }
  return chunks.length > 0 && chunks.at(-1).entries.length > 0 ? chunks : null;
}

export function applyCodexUpdatePatch(current, lines) {
  const chunks = parseUpdateChunks(lines);
  if (!chunks) return null;
  const source = current.split('\n');
  // Codex matches against the file's lines without the final newline's empty tail.
  if (source.at(-1) === '') source.pop();
  const replacements = [];
  let cursor = 0;
  for (const { anchors, entries, eof } of chunks) {
    for (const anchor of anchors.filter(Boolean)) {
      const at = seekSequence(source, [anchor], cursor, false);
      if (at < 0) return null;
      cursor = at + 1;
    }
    let oldLines = entries.filter((line) => !line.startsWith('+')).map((line) => line.slice(1));
    let newLines = entries.filter((line) => !line.startsWith('-')).map((line) => line.slice(1));
    if (oldLines.length === 0) {
      // Pure insertion lands at the end of the file (Codex semantics).
      replacements.push([source.at(-1) === '' ? source.length - 1 : source.length, 0, newLines]);
      continue;
    }
    let found = seekSequence(source, oldLines, cursor, eof);
    if (found < 0 && oldLines.at(-1) === '') {
      // An empty last context line stands for the end of the file.
      oldLines = oldLines.slice(0, -1);
      if (newLines.at(-1) === '') newLines = newLines.slice(0, -1);
      found = seekSequence(source, oldLines, cursor, eof);
    }
    if (found < 0) return null;
    // A context line keeps the text of the file, not the spelling of the patch.
    const matched = source.slice(found, found + oldLines.length);
    const kept = entries.flatMap((line) => {
      if (line.startsWith('+')) return [line.slice(1)];
      const current = matched.shift() ?? '';
      return line.startsWith('-') ? [] : [current];
    });
    replacements.push([found, oldLines.length, kept.slice(0, newLines.length)]);
    cursor = found + oldLines.length;
  }
  // Concatenation, not `splice(..., ...added)`: a call has a limit on its arguments.
  const parts = [];
  let next = 0;
  for (const [at, removed, added] of replacements.sort((left, right) => left[0] - right[0])) {
    parts.push(source.slice(next, at), added);
    next = at + removed;
  }
  const result = parts.concat([source.slice(next)]).flat();
  return result.length > 0 ? `${result.join('\n')}\n` : '';
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Added lines. A line without `+` ends the section in Codex; here it stays in the judged text. */
function addedText(body) {
  const lines = [...body];
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  return {
    content: lines.map((line) => `${line.startsWith('+') ? line.slice(1) : line}\n`).join(''),
    complete: lines.every((line) => line.startsWith('+')),
  };
}

/**
 * Every write of a patch, its paths relative to `base`, with the text each file has after the last
 * section that names it. Files that `root` does not own are not governed by its contract and give
 * no write. `unread` lists the absolute targets of the sections that Ark could not follow exactly.
 */
export function codexPatchWrites(patch, root, base = root, config = 'ark.config.json') {
  if (typeof patch !== 'string') return { writes: [], unread: [], complete: false };
  const absolute = (target) => path.resolve(base, target);
  const { lines, framed } = patchBody(patch);
  const { sections, stray } = patchSections(lines);
  const unread = new Set();
  const cannotRead = (target) => {
    if (typeof target === 'string' && relativeOnDisk(root, absolute(target)) !== null) {
      unread.add(absolute(target));
    }
  };
  /** Absolute path → text after the patch, `null` for a deleted file, `undefined` when unknown. */
  const after = new Map();
  const onDisk = (target) => path.resolve(root, relativeOnDisk(root, absolute(target)) ?? absolute(target));
  const currentText = (file) => (after.has(file) ? after.get(file) : readText(file));

  const leave = (file, text) => {
    // The newest state is the last entry: a move gives its destination, then its source.
    after.delete(file);
    after.set(file, text);
  };
  const giveUp = (section, ...files) => {
    for (const file of files) leave(file, undefined);
    [section.path, section.moveTo, ...section.body.map(directivePath)].forEach(cannotRead);
  };

  for (const section of sections) {
    const file = onDisk(section.path);
    if (section.action === 'Add') {
      const { content, complete } = addedText(section.body);
      leave(file, content);
      if (!complete) [section.path, ...section.body.map(directivePath)].forEach(cannotRead);
      continue;
    }
    const current = currentText(file);
    if (section.action === 'Delete') {
      const isPresent = after.has(file) ? current !== null : fs.existsSync(file);
      if (!isPresent || section.body.some((line) => line.trim() !== '')) giveUp(section);
      if (isPresent) leave(file, null);
      continue;
    }
    const content = typeof current === 'string' ? applyCodexUpdatePatch(current, section.body) : null;
    const destination = section.moveTo === undefined ? file : onDisk(section.moveTo);
    if (content === null) {
      giveUp(section, file, destination);
      continue;
    }
    leave(destination, content);
    // The engine writes the new path and then removes the old one, also when they are the same.
    if (section.moveTo !== undefined) leave(file, null);
  }

  stray.map(directivePath).forEach(cannotRead);
  const writes = [];
  for (const [filePath, content] of after) {
    const relative = relativeOnDisk(root, filePath);
    if (relative === null || content === undefined || isInOtherProject(root, filePath, config)) continue;
    if (content === null && !fs.existsSync(filePath)) continue;
    writes.push({
      path: relative.split(path.sep).join('/'),
      filePath,
      ...(content === null ? { delete: true } : { content }),
    });
  }
  const complete = framed && sections.length > 0 && stray.length === 0 && unread.size === 0;
  return { writes, unread: [...unread], complete };
}
