import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyCodexUpdatePatch, codexPatchTargets, codexPatchWrites } from '../../../bin/lib/codex-patch.mjs';
import {
  emitHostAllow,
  emitHostDeny,
  formatWriteGateDeny,
  hostAnswer,
  mapAntigravityToolCall,
  normalizeHookPayload,
  proposedSource,
  unclassifiedIncludedWriteDeny,
} from '../../../bin/lib/mcp-hook-payload.mjs';

describe('mcp-hook-payload (extracted)', () => {
  it('maps Antigravity write/replace tools onto Claude names', () => {
    expect(mapAntigravityToolCall(null)).toBeNull();
    expect(
      mapAntigravityToolCall({
        name: 'write_to_file',
        args: { TargetFile: 'src/a.ts', CodeContent: 'x' },
      })
    ).toMatchObject({ toolName: 'Write', toolInput: { file_path: 'src/a.ts', content: 'x' } });
    expect(
      mapAntigravityToolCall({
        name: 'replace_file_content',
        args: { TargetFile: 'src/a.ts', TargetContent: 'a', ReplacementContent: 'b' },
      })
    ).toMatchObject({ toolName: 'Edit', toolInput: { old_string: 'a', new_string: 'b' } });
    expect(
      mapAntigravityToolCall({
        name: 'multi_replace_file_content',
        args: {
          TargetFile: 'src/a.ts',
          ReplacementChunks: [{ TargetContent: 'a', ReplacementContent: 'b', AllowMultiple: true }],
        },
      })
    ).toMatchObject({ toolName: 'MultiEdit' });
    expect(
      mapAntigravityToolCall({ name: 'write_file', args: { Path: 'src/a.ts', Content: 'x', Overwrite: true } })
    ).toEqual({
      toolName: 'Write',
      toolInput: { file_path: 'src/a.ts', content: 'x', append: false },
      operation: 'write_file',
    });
    expect(
      mapAntigravityToolCall({ name: 'edit_file', args: { Path: 'src/a.ts', Target: 'a', Replacement: 'b' } })
    ).toEqual({
      toolName: 'Edit',
      toolInput: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
      operation: 'edit_file',
    });
  });

  it('gives Antigravity a deny as JSON with exit 0, and leaves every other answer alone', () => {
    const antigravity = JSON.stringify({ toolCall: { name: 'write_file', args: { Path: 'src/a.ts', Content: '' } } });
    const claude = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'src/a.ts', content: '' } });
    const deny = { status: 2, stdout: '', stderr: 'blocked src/a.ts\n' };
    expect(hostAnswer(deny, claude)).toBe(deny);
    expect(hostAnswer(deny, 'text')).toBe(deny);
    const allow = { status: 0, stdout: '{"decision":"allow"}\n', stderr: 'note\n' };
    expect(hostAnswer(allow, antigravity)).toBe(allow);
    // A deny without JSON, such as the stale global one, still has to block.
    const plain = hostAnswer(deny, antigravity);
    expect(plain.status).toBe(0);
    expect(JSON.parse(plain.stdout)).toEqual({ decision: 'deny', reason: 'blocked src/a.ts' });
    const rich = { decision: 'deny', reason: 'why', analysis: { valid: false }, repair: true, autoPatch: { source: 'x' } };
    expect(JSON.parse(hostAnswer({ ...deny, stdout: `${JSON.stringify(rich)}\n` }, antigravity).stdout)).toEqual({
      decision: 'deny',
      reason: 'why\nARK_AUTOPATCH_JSON:{"source":"x"}',
    });
  });

  it('normalizes Claude, Grok, and Cursor payloads', () => {
    const claude = normalizeHookPayload({
      tool_name: 'Write',
      tool_input: { file_path: 'src/a.ts', content: 'ok' },
    });
    expect(claude.toolName).toBe('Write');
    expect(claude.toolInput.file_path).toBe('src/a.ts');
    expect(claude.grokStyle).toBe(false);

    const grok = normalizeHookPayload({
      toolName: 'search_replace',
      toolInput: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
    });
    expect(grok.toolName).toBe('Edit');
    expect(grok.grokStyle).toBe(true);

    const cursor = normalizeHookPayload({
      tool_name: 'Write',
      tool_input: { file_path: 'src/a.ts', contents: 'cursor' },
    });
    expect(cursor.toolInput.content).toBe('cursor');
    expect(cursor.cursorStyle).toBe(true);
  });

  it('computes Write/Edit proposed source and formats deny copy', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ark-hook-'));
    const file = path.join(dir, 'a.ts');
    writeFileSync(file, 'hello world\n');
    expect(proposedSource('Write', { content: 'new' })).toBe('new');
    expect(proposedSource('Edit', { file_path: file, old_string: 'world', new_string: 'ark' })).toBe(
      'hello ark\n'
    );
    expect(proposedSource('Edit', { file_path: file, old_string: '', new_string: 'only' })).toBe('only');
    expect(
      proposedSource('Edit', { file_path: file, old_string: 'l', new_string: 'L', replace_all: true })
    ).toBe('heLLo worLd\n');
    const deny = formatWriteGateDeny({
      file: 'src/a.ts',
      reason: 'Domain imported fetch',
      ruleId: 'FORBIDDEN_GLOBAL',
    });
    expect(deny).toMatch(/^blocked src\/a\.ts/);
    expect(deny).toContain('[FORBIDDEN_GLOBAL]');
    expect(
      formatWriteGateDeny({
        file: 'src/a.ts',
        reason: 'x',
        extraLines: ['hint'],
        nextAction: 'Move the import to Domain.',
      })
    ).toContain('hint');
  });

  it('applies a complete Codex update patch inside the project root', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ark-codex-'));
    const rel = 'src/a.ts';
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'hello world\n');
    const patched = applyCodexUpdatePatch('hello world\n', ['@@', '-hello world', '+hello ark']);
    expect(patched).toBe('hello ark\n');
    const patch = [
      '*** Begin Patch',
      `*** Update File: ${rel}`,
      '@@',
      '-hello world',
      '+hello ark',
      '*** End Patch',
    ].join('\n');
    const result = codexPatchWrites(patch, dir);
    expect(result.complete).toBe(true);
    expect(result.writes).toHaveLength(1);
    expect(result.writes[0].content).toBe('hello ark\n');
  });

  it('reconstructs the full Codex grammar: End of File, implicit first hunk, Move to', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ark-codex-grammar-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src/a.ts'), 'one\ntwo\nthree\n');
    const run = (lines: string[]) =>
      codexPatchWrites(['*** Begin Patch', ...lines, '*** End Patch'].join('\n'), dir);

    const eof = run(['*** Update File: src/a.ts', '@@', ' three', '+four', '*** End of File']);
    expect(eof.complete).toBe(true);
    expect(eof.writes[0].content).toBe('one\ntwo\nthree\nfour\n');

    const implicit = run(['*** Update File: src/a.ts', '-one', '+ONE', '@@ two', '-three', '+THREE']);
    expect(implicit.complete).toBe(true);
    expect(implicit.writes[0].content).toBe('ONE\ntwo\nTHREE\n');

    const moved = run(['*** Update File: src/a.ts', '*** Move to: src/b.ts', '@@', '-two', '+TWO']);
    expect(moved.complete).toBe(true);
    expect(moved.writes).toEqual([
      expect.objectContaining({ path: 'src/b.ts', content: 'one\nTWO\nthree\n' }),
      expect.objectContaining({ path: 'src/a.ts', delete: true }),
    ]);

    // A second hunk without @@ and a stray EOF marker mid-hunk stay outside the grammar.
    expect(run(['*** Update File: src/a.ts', '@@', '-one', '+ONE', '*** End of File', '+x']).complete).toBe(
      false
    );
    expect(applyCodexUpdatePatch('a\n', ['@@', '-missing', '+x'])).toBeNull();
  });

  it('applies a hunk of any size, and hunks at one place in the order of the patch', () => {
    const lines = Array.from({ length: 150_000 }, (_, index) => `// ${index}`);
    const patched = applyCodexUpdatePatch('a\nb\n', ['@@', ' a', ...lines.map((line) => `+${line}`), ' b']);
    expect(patched).toBe(`a\n${lines.join('\n')}\nb\n`);
    expect(applyCodexUpdatePatch('a\nb\n', ['@@', '-a', '+A', '@@', '+x', '@@', '+y'])).toBe(
      'A\nb\nx\ny\n'
    );
  });

  it('gives no write for a file outside the root, and reads a file that moves into it', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'ark-codex-outside-'));
    const dir = path.join(base, 'root');
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src/a.ts'), 'one\n');
    writeFileSync(path.join(base, 'x.ts'), 'one\n');
    const run = (lines: string[]) =>
      codexPatchWrites(['*** Begin Patch', ...lines, '*** End Patch'].join('\n'), dir);
    const hunk = ['@@', '-one', '+ONE'];

    expect(run(['*** Update File: ../x.ts', '*** Move to: ../y.ts', ...hunk])).toEqual({
      writes: [],
      unread: [],
      complete: true,
    });
    expect(run(['*** Update File: ../x.ts', '*** Move to: src/b.ts', ...hunk])).toMatchObject({
      complete: true,
      writes: [{ path: 'src/b.ts', content: 'ONE\n' }],
    });
    const lost = run(['*** Update File: ../nope.ts', '*** Move to: src/b.ts', ...hunk]);
    expect(lost).toEqual({ writes: [], unread: [path.join(dir, 'src/b.ts')], complete: false });
    const leaving = run(['*** Update File: src/a.ts', '*** Move to: ../y.ts', ...hunk]);
    expect(leaving).toMatchObject({ complete: true, writes: [{ path: 'src/a.ts', delete: true }] });
    expect(leaving.writes).toHaveLength(1);
    expect(
      run(['*** Update File: src/a.ts', '*** Move to: ../y.ts', '@@', '-missing', '+x']).complete
    ).toBe(false);
  });

  it('follows the sections in order, as the Codex engine writes them', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ark-codex-order-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src/a.ts'), 'one\ntwo\n');
    writeFileSync(path.join(dir, 'src/b.ts'), '// it\u2019s \u2014 b\nend\n');
    const patch = (lines: string[]) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');
    const run = (lines: string[]) => codexPatchWrites(patch(lines), dir);
    const contents = (result: ReturnType<typeof run>) =>
      Object.fromEntries(result.writes.map((write) => [write.path, write.content ?? null]));
    const complete = (lines: string[], expected: object) => {
      const result = run(lines);
      expect(result, lines.join('\n')).toMatchObject({ complete: true, unread: [] });
      expect(contents(result)).toEqual(expected);
    };

    complete(['*** Add File: src/n.ts', '+one', '*** Add File: src/n.ts', '+two'], { 'src/n.ts': 'two\n' });
    complete(['*** Add File: src/.keep', '*** Add File: src/n.ts', '+x'], { 'src/.keep': '', 'src/n.ts': 'x\n' });
    complete(['*** Delete File: src/a.ts', '*** Add File: src/a.ts', '+x'], { 'src/a.ts': 'x\n' });
    complete(
      ['*** Update File: src/a.ts', '@@', '-one', '+ONE', '*** Update File: src/a.ts', '@@', '-two', '+TWO'],
      { 'src/a.ts': 'ONE\nTWO\n' }
    );
    complete(['*** Update File: src/a.ts', '*** Move to: src/b.ts', '@@', '-one', '+ONE'], {
      'src/b.ts': 'ONE\ntwo\n',
      'src/a.ts': null,
    });
    // The file keeps its own spelling of a context line.
    complete(['*** Update File: src/b.ts', '@@', " // it's - b", '+new'], {
      'src/b.ts': '// it\u2019s \u2014 b\nnew\nend\n',
    });
    complete(['  *** Add File: src/n.ts  ', '+x'], { 'src/n.ts': 'x\n' });
    complete(['*** Environment ID: main', '*** Add File: src/n.ts', '+x'], { 'src/n.ts': 'x\n' });

    const heredoc = `<<'EOF'\n${patch(['*** Add File: src/n.ts', '+x'])}\nEOF`;
    expect(codexPatchWrites(heredoc, dir)).toMatchObject({ complete: true, writes: [{ path: 'src/n.ts' }] });
  });

  it('keeps the readable sections, and every path, of a patch it cannot follow', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ark-codex-unread-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src/a.ts'), 'one\n');
    const patch = [
      '*** Begin Patch',
      '*** Update File: src/a.ts',
      '*** Move to: src/c.ts',
      '@@',
      '-missing',
      '+x',
      '*** Delete File: src/gone.ts',
      '*** Add File: src/n.ts',
      '+x',
      '*** End Patch',
    ].join('\n');
    const result = codexPatchWrites(patch, dir);
    expect(result.complete).toBe(false);
    expect(result.writes).toMatchObject([{ path: 'src/n.ts', content: 'x\n' }]);
    expect(result.unread.map((file) => path.relative(dir, file)).sort()).toEqual(
      ['src/a.ts', 'src/c.ts', 'src/gone.ts'].map((file) => path.normalize(file))
    );
    expect(codexPatchTargets(patch)).toEqual(['src/a.ts', 'src/c.ts', 'src/gone.ts', 'src/n.ts']);
    // A line that starts no known section can still be a section for another version of Codex.
    expect(codexPatchWrites(`${patch}\nlost`, dir).complete).toBe(false);
  });

  it('emits host allow JSON only for the matching style', () => {
    const lines = [];
    emitHostAllow({ stdout: (chunk) => lines.push(chunk) }, { antigravityStyle: true, cursorStyle: false });
    expect(JSON.parse(lines[0])).toEqual({ decision: 'allow' });
    lines.length = 0;
    emitHostAllow({ stdout: (chunk) => lines.push(chunk) }, { antigravityStyle: false, cursorStyle: true });
    expect(JSON.parse(lines[0])).toEqual({ permission: 'allow' });
    lines.length = 0;
    emitHostAllow({ stdout: (chunk) => lines.push(chunk) }, { antigravityStyle: false, cursorStyle: false });
    expect(lines).toEqual([]);
  });

  it('names an included file with no layer and emits host deny envelopes', () => {
    const deny = unclassifiedIncludedWriteDeny('src/loose/helper.ts');
    expect(deny.ruleId).toBe('CONFIG_UNCLASSIFIED_FILES');
    expect(deny.message).toContain('src/loose/helper.ts');
    expect(deny.nextAction).toContain('/ark-place');

    const stderr = [];
    const stdout = [];
    emitHostDeny(
      { stderr: (chunk) => stderr.push(chunk), stdout: (chunk) => stdout.push(chunk) },
      {
        antigravityStyle: false,
        cursorStyle: true,
        grokStyle: false,
        message: 'blocked src/loose/helper.ts — no layer',
        file: 'src/loose/helper.ts',
      }
    );
    expect(stderr.join('')).toContain('blocked src/loose/helper.ts');
    expect(JSON.parse(stdout[0])).toMatchObject({ permission: 'deny' });
  });
});
