/**
 * One source form, one verdict: ark-check, the PreToolUse hook and the ESLint plugin agree on
 * forms that a text match reads wrong (comment markers in strings, call text in strings,
 * nested type arguments, dynamic keys).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import plugin from '../../../src/eslint/index';
import { ensureBuiltDist } from '../../helpers/ensureDist';
import { lintText } from '../eslint/eslintHarness';

const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  layers: [
    {
      name: 'DomainModel',
      patterns: ['src/domain/**'],
      forbiddenGlobals: ['process.env', 'fetch', 'Date.now'],
    },
    { name: 'PureProcess', patterns: ['src/pure/**'], forbiddenGlobals: ['process', 'globalThis'] },
    { name: 'ApplicationOrchestration', patterns: ['src/app/**', 'src/main.ts'] },
    { name: 'Infrastructure', patterns: ['src/infra/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'Infrastructure', allowed: false }],
  arkRun: {
    mode: 'enforced',
    compositionRoots: ['src/main.ts'],
    managedLayers: ['ApplicationOrchestration'],
  },
  arkOrder: {
    mode: 'enforced',
    planeRoots: ['src/main.ts'],
    managedLayers: ['ApplicationOrchestration'],
    xiKeys: ['plan'],
    maxXiKeys: 3,
  },
};

const MAIN = `import { createStrictArkKernel } from 'arkgate/runtime';
import { createOrderPlane } from 'arkgate/order';
export const ark = createStrictArkKernel();
export const billingPlane = createOrderPlane({} as never);
`;
const SERVICE = `export class BillingService<T = unknown> { pay(value?: T) { return value; } }
export class BillingService$ { pay() { return 1; } }
`;

const EMIT = 'ARKRUN_UNDECLARED_EMIT';
const NEW = 'ARKRUN_DIRECT_NEW';
const UPDATE = 'ARKORDER_GENERIC_UPDATE';
const XI = 'ARKORDER_XI_FIELD_WRITE';
const KEYS = 'ARKORDER_TOO_MANY_PARAMS';
const GLOBAL = 'FORBIDDEN_GLOBAL';
const EDGE = 'LAYER_IMPORT_VIOLATION';

type Case = [name: string, source: string, expected: string[]];

const ark = (code: string) => `import { ark } from '../main';\n${code}\n`;
const service = (code: string) =>
  `import { BillingService, BillingService$ } from './service';\nexport const used = [BillingService, BillingService$];\n${code}\n`;
const plane = (code: string) => `import { billingPlane } from '../main';\n${code}\n`;
const prisma = (code: string) =>
  `import { prisma } from '@prisma/client';\nconst rest = {};\n${code}\n`;

const SEND = "ark.send('App.Undeclared.A', {})";

const APP: Case[] = [
  ['send-plain', ark(`export const f = () => ${SEND};`), [EMIT]],
  [
    'send-after-glob-string',
    ark(`export const accept = 'image/*';\nexport const f = () => ${SEND};\n/** doc */`),
    [EMIT],
  ],
  ['send-after-protocol-string', ark(`export const f = ['//cdn.x/y', ${SEND}];`), [EMIT]],
  ['send-after-regex', ark(`export const r = /\\/*$/;\nexport const f = () => ${SEND};\n/** x */`), [EMIT]],
  ['send-in-interpolation', ark(`export const f = () => \`v \${${SEND}}\`;`), [EMIT]],
  ['send-in-string', ark(`export const doc = "call ${SEND}";\nexport { ark };`), []],
  ['send-in-comment', ark(`// ${SEND}\nexport { ark };`), []],
  ['send-nested-type-arguments', ark("ark.send<Map<string, number>>('App.Undeclared.A', {});"), [EMIT]],
  ['send-bracket-member', ark("ark['send']('App.Undeclared.A', {});"), [EMIT]],
  [
    'send-declared-with-template',
    ark(`export const declared = { sends: [\`App.Undeclared.A\`] };\nark.register(class {}, declared);\n${SEND};`),
    [],
  ],
  [
    'send-declared-with-quoted-key',
    ark(`export const declared = { "sends": ['App.Undeclared.A'] };\nark.register(class {}, declared);\n${SEND};`),
    [],
  ],
  ['new-plain', service('export const s = new BillingService();'), [NEW]],
  [
    'new-after-glob-string',
    service("export const accept = 'image/*';\nexport const s = new BillingService();\n/** doc */"),
    [NEW],
  ],
  ['new-in-string', service("export const doc = 'new BillingService()';"), []],
  ['new-nested-type-arguments', service('export const s = new BillingService<Map<string, Array<Array<string>>>>();'), [NEW]],
  ['new-without-arguments', service('export const s = new BillingService;'), [NEW]],
  ['new-dollar-name', service('export const s = new BillingService$();'), [NEW]],
  ['update-plain', plane("billingPlane.update({ plan: 'x' });"), [UPDATE]],
  [
    'update-after-glob-string',
    plane("export const accept = 'image/*';\nbillingPlane.update({ plan: 'x' });\n/** x */"),
    [UPDATE],
  ],
  ['update-in-string', plane("export const doc = \"billingPlane.update({ plan: 'x' })\";\nexport { billingPlane };"), []],
  [
    'write-after-glob-string',
    prisma(
      "const m = 'image/*';\nawait prisma.subscription.update({ where: { id: 1 }, data: { plan: 'pro' } });\n/** x */\nexport { m };"
    ),
    [XI],
  ],
  [
    'write-filter-only',
    prisma("await prisma.subscription.update({ where: { plan: 'pro' }, data: { seats: 3 } });"),
    [],
  ],
  [
    'write-upsert-create',
    prisma("await prisma.subscription.upsert({ where: { id: 1 }, create: { plan: 'a' }, update: { seats: 1 } });"),
    [],
  ],
  [
    'write-unrelated-object',
    prisma("export const view = () => { return { plan: 'x' }; };\nawait prisma.log.create({ data: { a: 1 } });"),
    [],
  ],
  [
    'write-computed-key-after-spread',
    prisma("await prisma.subscription.update({ where: { id: 1 }, data: { ...rest, [\"plan\"]: 'pro' } });"),
    [XI],
  ],
  ['release-nested-keys', plane('billingPlane.release({ plan: { a: 1, b: 2, c: 3, d: 4 } }, {});'), []],
  [
    'release-by-name',
    plane('const xi = { a: 1, b: 2, c: 3, d: 4 };\nbillingPlane.release(xi, {});'),
    [KEYS],
  ],
];

const DOMAIN: Case[] = [
  ['env-static', 'export const v = process.env.HOME;', [GLOBAL]],
  ['env-dynamic', 'export const v = (k: string) => process.env[k];', [GLOBAL]],
  ['env-dynamic-template', 'export const v = (k: string) => process.env[`APP_${k}`];', [GLOBAL]],
  ['env-dynamic-as', 'export const v = (k: string) => (process.env as Record<string, string | undefined>)[k];', [GLOBAL]],
  ['env-dynamic-bang', 'export const v = (k: string) => process.env![k];', [GLOBAL]],
  ['env-dynamic-parens', 'export const v = (k: string) => (process.env)[k];', [GLOBAL]],
  ['env-dynamic-assertion', 'export const v = (k: string) => (<any>process.env)[k].x.y;', [GLOBAL]],
  ['env-dynamic-global-this', 'export const v = (k: string) => globalThis.process.env[k];', [GLOBAL]],
  ['date-dynamic', 'export const v = (k: string) => (Date as any)[k]();', []],
  ['math-dynamic', 'export const v = (k: string) => (Math as any)[k]();', []],
  ['global-this-dynamic', 'export const v = (k: string) => (globalThis as any)[k];', []],
  ['env-shadowed', 'export const v = (process: any, k: string) => process.env[k];', []],
  ['import-defer', "export const v = async () => await import.defer('../infra/db');", [EDGE]],
  ['import-meta-resolve', "export const v = () => (import.meta as any).resolve('../infra/db');", []],
];

const PURE: Case[] = [
  ['process-dynamic', 'export const v = (k: string) => (process as any)[k];', [GLOBAL]],
  ['process-env-dynamic', 'export const v = (k: string) => process.env[k];', [GLOBAL]],
  ['global-this-dynamic', 'export const v = (k: string) => (globalThis as any)[k];', [GLOBAL]],
];

const CASES = [
  ...APP.map((entry) => ['src/app', ...entry] as const),
  ...DOMAIN.map((entry) => ['src/domain', ...entry] as const),
  ...PURE.map((entry) => ['src/pure', ...entry] as const),
].map(([folder, name, source, expected]) => ({
  file: `${folder}/${name}.ts`,
  source,
  expected,
}));

const JUDGED = new Set([EMIT, NEW, UPDATE, XI, KEYS, GLOBAL, EDGE]);
let root = '';
/** The same project before the writes: the hook judges what a write adds. */
let hookRoot = '';
let checked = new Map<string, string[]>();

function run(args: string[], input = ''): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      args,
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) =>
        resolve({ status: error ? Number(error.code ?? 1) : 0, stdout, stderr })
    );
    child.stdin?.end(input);
  });
}

beforeAll(async () => {
  ensureBuiltDist();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-source-forms-')));
  hookRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-source-forms-hook-')));
  const files: Record<string, string> = {
    'package.json': '{"name":"fx","private":true,"type":"module"}',
    'ark.config.json': JSON.stringify(CONFIG),
    'src/main.ts': MAIN,
    'src/app/service.ts': SERVICE,
    'src/infra/db.ts': 'export const db = 1;\n',
  };
  const write = (target: string, file: string, source: string) => {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.writeFileSync(path.join(target, file), source);
  };
  for (const [file, source] of Object.entries(files)) {
    write(root, file, source);
    write(hookRoot, file, source);
  }
  for (const { file, source } of CASES) write(root, file, source);
  // The editor reads the syntax tree when the project has a TypeScript compiler API.
  fs.mkdirSync(path.join(root, 'node_modules'));
  const host = createRequire(import.meta.url).resolve('typescript-ark-host/package.json');
  fs.symlinkSync(path.dirname(host), path.join(root, 'node_modules/typescript'), 'dir');

  const { stdout } = await run([
    path.resolve('bin/ark-check.mjs'),
    '--root', root, '--config', 'ark.config.json', '--json', '--no-cache',
  ]);
  const result = JSON.parse(stdout) as { violations: Array<{ ruleId: string; file: string }> };
  checked = new Map(CASES.map(({ file }) => [file, []]));
  for (const { ruleId, file } of result.violations) {
    if (JUDGED.has(ruleId)) checked.get(file)?.push(ruleId);
  }
}, 180_000);

afterAll(() => {
  for (const dir of [root, hookRoot]) if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

describe('one source form, one verdict', () => {
  it.each(CASES)('ark-check: $file', ({ file, expected }) => {
    expect(checked.get(file)).toEqual(expected);
  });

  it('the write hook gives the verdict of ark-check', async () => {
    const queue = [...CASES];
    const wrong: string[] = [];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { file, source, expected } = next;
        const { status, stderr } = await run(
          [path.resolve('bin/ark-mcp.mjs'), '--hook', '--root', hookRoot, '--config', 'ark.config.json'],
          JSON.stringify({
            hook_event_name: 'PreToolUse',
            tool_name: 'Write',
            cwd: hookRoot,
            tool_input: { file_path: path.join(hookRoot, file), content: source },
          })
        );
        // A send is judged against the declarations of the whole project, not of one write.
        const denied = expected.some((id) => id !== EMIT);
        if (status !== (denied ? 2 : 0) || (denied && !stderr.includes(expected[0]!))) {
          wrong.push(`${file}: exit ${status} ${stderr.slice(0, 300)}`);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    expect(wrong).toEqual([]);
  }, 240_000);

  // The harness parses JavaScript only; realEslint.test.ts has the TypeScript forms.
  const javascript = CASES.filter(
    ({ file, source }) => !/: string|: any| as |<any>|<Map|import\.defer/.test(source) && !file.includes('shadowed')
  );

  it.each(javascript)('ESLint: $file', ({ file, source, expected }) => {
    const rules = Object.fromEntries(
      ['no-forbidden-globals', 'no-arkrun-direct-new', 'no-arkorder-generic-update']
        .map((rule) => [`ark/${rule}`, 'error' as const])
    );
    const ids = lintText(plugin as never, path.join(root, file), source, { rules }).map(
      (message) => message.diagnostic?.ruleId ?? message.ruleId
    );
    // Undeclared sends need the whole project: the editor does not judge them.
    expect(ids).toEqual(expected.filter((id) => id !== EMIT && id !== EDGE));
  });
});
