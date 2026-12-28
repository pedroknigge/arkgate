/**
 * Files that a shell command names as a write target: redirects, heredocs, `sed -i`, `perl -i`,
 * `tee`, `git apply` / `patch`, `cp` / `mv`. Best effort by design. It does not see a write by an
 * interpreter (`node -e`, `python`), a script, `xargs`, a glob, or a path in a variable.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readShellCommands } from './shell-command.mjs';

/** Cheap test before any parse: most commands stop here. */
const CANDIDATE = />|\b(?:sed|perl|tee|patch|apply|cp|mv)\b/;
const MAX_PATCH_BYTES = 2 * 1024 * 1024;
const WRAPPERS = new Set(['command', 'sudo', 'env', 'nohup', 'nice', 'builtin', 'exec']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);

export function mayWriteFiles(command) {
  return CANDIDATE.test(command);
}

/** The program and its arguments, without assignments and wrappers such as `sudo`. */
function programOf(words) {
  let index = 0;
  for (; index < words.length; index += 1) {
    const { value, literal } = words[index];
    if (!literal) return null;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(value) || WRAPPERS.has(value)) continue;
    if (index > 0 && value.startsWith('-')) continue;
    break;
  }
  const word = words[index];
  return word ? { name: path.posix.basename(word.value), args: words.slice(index + 1) } : null;
}

/** Operands and options. `valued` lists the options that take the next word. */
function splitArgs(args, valued) {
  const operands = [];
  const options = [];
  let onlyOperands = false;
  for (let index = 0; index < args.length; index += 1) {
    const { value } = args[index];
    if (onlyOperands || !value.startsWith('-') || value === '-') operands.push(args[index]);
    else if (value === '--') onlyOperands = true;
    else {
      options.push({ name: value, value: valued.test(value) ? args[++index] : undefined });
    }
  }
  return { operands, options };
}

function inPlaceTargets(args, { inPlace, script }) {
  const { operands, options } = splitArgs(args, script);
  if (!options.some(({ name }) => inPlace.test(name))) return [];
  const files = operands.filter((word) => word.value !== '');
  // Without -e / -f the first operand is the program text.
  return options.some(({ name }) => script.test(name) || /^--(?:expression|file)=/.test(name)) ? files : files.slice(1);
}

function copyTargets(args, resolve) {
  const { operands, options } = splitArgs(args, /^(?:-t|--target-directory|-S|--suffix)$/);
  const named = options.find(({ name }) => /^(?:-t|--target-directory)(?:=|$)/.test(name));
  const directory = named?.value ?? (named ? { value: named.name.split('=')[1] ?? '', literal: true } : undefined);
  const destination = directory ?? operands[operands.length - 1];
  const sources = directory ? operands : operands.slice(0, -1);
  if (!destination?.literal || sources.length === 0) return [];
  const absolute = resolve(destination.value);
  const intoDirectory =
    directory || sources.length > 1 || destination.value.endsWith('/') ||
    (absolute && fs.statSync(absolute, { throwIfNoEntry: false })?.isDirectory());
  if (!intoDirectory) return [destination];
  return sources
    .filter((word) => word.literal)
    .map((word) => ({ value: path.join(destination.value, path.basename(word.value)), literal: true }));
}

/** `+++` lines of a patch, without the first `strip` path parts. */
function patchedFiles(text, strips) {
  const files = new Set();
  for (const [, name] of text.matchAll(/^\+\+\+ ([^\t\n]+)/gm)) {
    if (name.trim() === '/dev/null') continue;
    for (const strip of strips) files.add(name.trim().split('/').slice(strip).join('/'));
  }
  return [...files].filter(Boolean).map((value) => ({ value, literal: true }));
}

function readPatch(word, resolve) {
  const file = word?.literal ? resolve(word.value) : null;
  const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : null;
  return stat?.isFile() && stat.size <= MAX_PATCH_BYTES ? fs.readFileSync(file, 'utf8') : '';
}

/** Value of `-x value`, `--name value` or `--name=value`, or undefined. */
function optionWord(options, pattern) {
  const found = options.findLast(({ name }) => pattern.test(name.split('=')[0]));
  if (!found) return undefined;
  return found.value ?? { value: found.name.slice(found.name.indexOf('=') + 1), literal: true };
}

function patchTargets(program, redirects, resolve) {
  const isGit = program.name === 'git';
  const at = isGit ? program.args.findIndex((word) => word.value === 'apply') : -1;
  const { operands, options } = splitArgs(
    program.args.slice(at + 1),
    isGit ? /^(?:-p|-C|--exclude|--include|--directory)$/ : /^(?:-p|-i|-d|-o|-F|-r|--input|--directory|--output)$/
  );
  const has = (pattern) => options.some(({ name }) => pattern.test(name));
  if (has(/^--(?:check|stat|numstat|summary|cached|dry-run)$/) && !has(/^--apply$/)) return [];
  if (!isGit && has(/^-C$/)) return [];
  // The directory that the program changes to before it reads a path.
  const moves = isGit
    ? splitArgs(program.args.slice(0, at), /^(?:-C|-c|--git-dir|--work-tree)$/).options.filter(({ name }) => name === '-C').map(({ value }) => value)
    : [optionWord(options, /^(?:-d|--directory)$/)].filter(Boolean);
  const inside = isGit ? optionWord(options, /^--directory$/) : undefined;
  if ([...moves, inside].some((word) => word && !word.literal)) return [];
  const base = moves.reduce((directory, word) => path.resolve(directory, word.value), resolve('.') ?? '');
  if (!base) return [];
  const there = (value) => path.resolve(base, value);
  const moved = (words) => words.filter((word) => word.literal).map((word) => ({ value: there(word.value), literal: true }));
  if (!isGit) {
    const written = optionWord(options, /^(?:-o|--output)$/) ?? operands[0];
    if (written) return written.value === '-' ? [] : moved([written]);
  }
  const strip = options.map(({ name, value }) => (name === '-p' ? value?.value : name.match(/^(?:-p|--strip=)(\d+)$/)?.[1])).find(Boolean);
  const strips = strip === undefined ? (isGit ? [1] : [0, 1]) : [Number(strip)];
  const text = [
    ...redirects.filter((entry) => entry.type === 'heredoc').map((entry) => entry.body),
    ...redirects.filter((entry) => entry.type === 'input').map((entry) => readPatch(entry.target, resolve)),
    ...(isGit ? operands : [optionWord(options, /^(?:-i|--input)$/)]).map((word) => readPatch(word, there)),
  ].join('\n');
  return moved(
    patchedFiles(text, strips).map(({ value }) => ({ value: path.join(inside?.value ?? '', value), literal: true }))
  );
}

/** Text that the command itself writes: one literal heredoc into `cat` or `tee`. */
function literalContent(program, redirects) {
  const heredocs = redirects.filter((entry) => entry.type === 'heredoc');
  if (heredocs.length !== 1 || !heredocs[0].bodyLiteral) return undefined;
  if (redirects.some((entry) => entry.type === 'input')) return undefined;
  const plainCat = program.name === 'cat' && program.args.length === 0;
  return plainCat || program.name === 'tee' ? heredocs[0].body : undefined;
}

function writesOf({ words, redirects, separator }, resolve, previous) {
  const program = programOf(words);
  // The output of a pipe or of a later stage is not the heredoc.
  const content = program && separator !== '|' && previous !== '|' ? literalContent(program, redirects) : undefined;
  const writes = redirects
    .filter((entry) => entry.type === 'output')
    .map(({ target, append, fd }) => ({
      target,
      content: append || fd !== '1' || program?.name !== 'cat' ? undefined : content,
    }));
  if (!program) return writes;
  const add = (targets, text) => writes.push(...targets.map((target) => ({ target, content: text })));
  const { name, args } = program;
  if (name === 'sed' || name === 'gsed') {
    add(inPlaceTargets(args, { inPlace: /^(?:-[nErsuz]*i|--in-place)/, script: /^(?:-[nErsuz]*[ef]|--expression|--file)$/ }));
  } else if (name === 'perl') {
    add(inPlaceTargets(args, { inPlace: /^-[pnlwasE0]*i/, script: /^-[pnlwasi0]*[eE]$/ }));
  } else if (name === 'tee') {
    const { operands, options } = splitArgs(args, /^$/);
    add(operands, options.length > 0 ? undefined : content);
  } else if (name === 'cp' || name === 'mv') add(copyTargets(args, resolve));
  else if (name === 'patch' || (name === 'git' && args.some((word) => word.value === 'apply'))) {
    add(patchTargets(program, redirects, resolve));
  }
  return writes;
}

/**
 * @param {string} command
 * @param {string} cwd
 * @returns {Array<{ file: string, content?: string, moved: boolean }>} absolute literal targets;
 *   `content` when the command holds the complete new text, `moved` after a `cd` in the command
 */
export function shellWriteTargets(command, cwd, depth = 0) {
  const found = [];
  let base = cwd;
  let previous = '';
  for (const entry of readShellCommands(command)) {
    const at = base;
    const resolve = (value) => (path.isAbsolute(value) ? value : at && path.resolve(at, value));
    for (const { target, content } of writesOf(entry, resolve, previous)) {
      const file = target.literal && target.value ? resolve(target.value) : null;
      if (file) found.push({ file, content, moved: at !== cwd });
    }
    const program = programOf(entry.words);
    if (program?.name === 'cd' || program?.name === 'pushd') {
      const [to] = splitArgs(program.args, /^$/).operands;
      base = to?.literal ? resolve(to.value) : null;
    } else if (SHELLS.has(program?.name) && depth === 0) {
      const script = program.args[program.args.findIndex((word) => /^-[a-z]*c$/.test(word.value)) + 1];
      if (script?.literal && program.args.length > 1 && at) {
        found.push(...shellWriteTargets(script.value, at, 1).map((write) => ({ ...write, moved: true })));
      }
    }
    previous = entry.separator;
  }
  return found;
}
