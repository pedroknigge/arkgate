/**
 * Generated files of the releases that wrote no install record.
 *
 * AGENTS.md, the workflow and the host rules are rendered per project, so one hash cannot name
 * them. This check takes out the parts that depend on the project, and only when they equal what
 * Ark renders for this project now. The rest must have the hash of the shipped template. One
 * changed character anywhere gives "not proven", and the file is then kept as customized.
 */
import { detectCiNode, githubWorkflow, packageManager } from './ci-and-commands.mjs';
import { detectDeployPathQuality } from './deploy-path.mjs';
import { detectPackageManager, pinnedArkgateRunner } from './package-manager.mjs';
import { compactRouterHost } from './gate-files.mjs';
import { contentHash } from './managed-record.mjs';

/** Releases that wrote no install record and whose templates are known below. */
const RELEASES = [
  '4.8.24', '4.8.25', '4.8.26', '4.8.27', '4.8.28', '4.8.29',
  '4.9.0', '4.9.1', '4.9.2', '4.9.3', '4.9.4', '4.9.5', '4.9.6', '4.9.7',
  '4.10.0', '4.10.1', '4.10.2',
];
const RELEASE_RUNNER = {
  npm: 'npx',
  pnpm: 'pnpm --config.verify-deps-before-run=false exec',
  yarn: 'yarn',
  bun: 'bunx',
};

/** File → template name. Each instruction-tier host gets the same rule text. */
const TEMPLATE_BY_PATH = {
  'AGENTS.md': 'agents',
  'docs/ark-codex-config.toml': 'codex-sample',
  '.github/workflows/ark-check.yml': 'workflow',
  '.cursor/rules/ark.mdc': 'cursor-rule',
  '.claude/settings.json': 'claude-hooks',
  '.codex/hooks.json': 'codex-hooks',
  '.cursor/hooks.json': 'cursor-hooks',
  '.grok/hooks/ark-write-gate.json': 'grok-hooks',
  '.agents/hooks.json': 'antigravity-hooks',
  'GEMINI.md': 'rule',
  '.windsurf/rules/ark.md': 'rule',
  '.clinerules/ark.md': 'rule',
  '.github/copilot-instructions.md': 'rule',
  '.kiro/steering/ark.md': 'rule',
  '.roo/rules/ark.md': 'rule',
  '.continue/rules/ark.md': 'rule',
};

/** Hash of each template after `skeleton`. */
const SHIPPED = {
  agents: [
    'sha256:a20b1c9452d189809e12994caf82be93ccfb1cbb7ecd8b172e93c9d37761abf4',
    'sha256:471dca9fb62474443118ac6bcdb746b077717adb50346689c524bc20ba2bd5f4',
    'sha256:c6f6aa63b43a134ee7867fdd1b43bf82dbbffcdbce9ddd5c03fb5614e33748f6',
  ],
  workflow: [
    'sha256:3ca79ca0d4d5a6c8f6a5e9118ca213af359b1915abd2a1a1d24dd321ccf20dee',
    'sha256:e709edc0fd8afb67c22755e337929b274a62475c2ba424145841ae3066db21a9',
    // Before 4.9.5, full and compact: npm, pnpm, Yarn.
    'sha256:0c8efd196b91a62d93bc83ce088bb7338de702c1910ae6e8738b3360cb388b01',
    'sha256:506b30deccabb61536fcbd79d8e50677e81db2cf6c99608dc5cd9265b4f94e80',
    'sha256:0cfedd56d7836b96a31eb7a445d1a12e891ec7a3c62e4ba24e6e358d6ed99384',
    'sha256:566d9d3afb92e8a06e3c859f292ccd12841a80b50cc6ef7a441f149fa5d4303b',
    'sha256:d02d8589c4e1aabee258b2ae10f5771794f20a1fa79e961cc04e6ad85d556c9d',
    'sha256:3d9d5ca57bfc24b0d8cc2bc55b84e0145082422464ff2774452ec67a93b26ece',
  ],
  'cursor-rule': ['sha256:fb0c9d8496133409bf38259c8febb312b9a281c9c28ea920ffaaf662f1ae4f47'],
  rule: ['sha256:dcbb91e64fa6f09619ac577f6936ca16f697cc7bbd80b40c9f5b42eadad5bc16'],
  'cursor-hooks': ['sha256:0286509b425c30f77e9c31e802297605738116f5a94a6dead92c6423997ccfa4'],
  'claude-hooks': ['sha256:313e5847800b2987c09993bd4e0f940679d47a1c3633215ab720c992a060edaf'],
  'codex-hooks': ['sha256:f6ac223e1ec5a8fac987e66f64b0ee8b2e505665621f153e37bf48bd3c575a6c'],
  'grok-hooks': [
    'sha256:4f08a38ad6d7acb8659e72394484b1e66ed34f75afd082fff84ee1d8676b7fa2',
    'sha256:8d315e6841abed534eafb4db2b768bfb2a0af8fca8c712f0d7504ae5b3948c4a',
  ],
  'antigravity-hooks': ['sha256:f85e361c34257b03d536113591549b5075c195f7cdc28cf0e3035747c62ed8ff'],
  // One text per runner: npx without a pin, npm, pnpm, Yarn, Bun.
  'codex-sample': [
    'sha256:e614fcebb1157a042c43b0cd47a59c4c0ce69a0709df66392515c134c719dc98',
    'sha256:5433c17abaeec2cbea23ab134104c1653f7f86249e3bca8ac0b18ea39730d3d1',
    'sha256:f7ae1f52fdc12c70908f9c2e9e5e8bdd04cf939c5c6d530eebddb08975b68c01',
    'sha256:6b77cdc0017416ceba2913f40882b4c6fd7508ddd3c73e9454c58d11f6488fb2',
    'sha256:19741180a444f9407aa2ed4f2e51c9216357b4f24cbf5f04c5e197438d630ea0',
  ],
};

/** The projection block of those releases, full and compact, after `projectionSkeleton`. */
const SHIPPED_PROJECTIONS = [
  'sha256:aea3274e91235f89e07a1c663b9755d2ee4f4242c231dbb1e3a133f673804f70',
  'sha256:a1731c11edc12974644dae5fecb9996a34b99729f13607e32a09baa908d62ede',
];

/** Parts between two fixed lines whose content comes from the project. */
const PROJECT_REGIONS = {
  agents: [
    ['### Contract layers\n', '\nWhen creating a **new** kind of code'],
    ['### Layers (summary)\n', '\n### Enforcement surfaces'],
    ['## Where new code belongs\n', '\nThe project is only considered Ark-enforced'],
  ],
  workflow: [['          fetch-depth: 0\n', '      - name: Restore ArkGate facts cache\n']],
};

/** The setup step that the workflow of a Bun project did not have. */
const SETUP_BUN_STEP = / *- uses: oven-sh\/setup-bun@.*\n/;

function region(text, [start, end]) {
  const from = text.indexOf(start);
  const to = from === -1 ? -1 : text.indexOf(end, from + start.length);
  return to === -1 ? null : { from: from + start.length, to, text: text.slice(from + start.length, to) };
}

function withoutProjectCommands(text, root) {
  const runners = [
    ...RELEASES.map((release) => pinnedArkgateRunner(release)),
    RELEASE_RUNNER[detectPackageManager(root)],
  ];
  let next = text;
  for (const runner of runners) next = next.replaceAll(`${runner} ark`, '<runner> ark');
  for (const release of RELEASES) {
    next = next
      .replaceAll(`"arkgate@${release}"`, '"arkgate@<version>"')
      .replace(`arkgateVersion=${release} `, 'arkgateVersion=<version> ')
      .replace(`**arkgateVersion:** \`${release}\``, '**arkgateVersion:** `<version>`');
  }
  return next.replaceAll(' --baseline .ark-baseline.json', '');
}

function withoutHost(text, host) {
  if (!host || host === 'none') return text;
  return text
    .replace(`compact-router host=${host} `, 'compact-router host=none ')
    .replace(` · **host:** \`${host}\``, '')
    .replace(`The selected host is \`${host}\`.`, 'The selected host is `none`.')
    .replace(`--skills-only --tools ${host}\``, '--skills-only --tools <host>`');
}

/** Those releases wrote `typecheck` and `lint` steps also when the root package has no such script. */
function workflowOfThoseReleases(root) {
  const { hasTypecheckScript, hasLintScript } = detectDeployPathQuality(root);
  return githubWorkflow(packageManager(root), detectCiNode(root), {
    typecheckScript: hasTypecheckScript ? 'typecheck' : null,
    lintScript: hasLintScript ? 'lint' : null,
  });
}

/** The template without its project parts, or null when a project part was edited. */
function skeleton({ root, relativePath, currentContent, targetContent }) {
  const template = TEMPLATE_BY_PATH[relativePath];
  if (!template) return null;
  let text = withoutProjectCommands(currentContent.replace(/\r\n/g, '\n'), root);
  const targets = [targetContent, ...(template === 'workflow' ? [workflowOfThoseReleases(root)] : [])].map((target) =>
    target.replace(/actions\/setup-node@v\d+/, 'actions/setup-node@v4')
  );
  for (const bounds of PROJECT_REGIONS[template] ?? []) {
    const found = region(text, bounds);
    if (!found) continue;
    const rendered = targets.flatMap((target) => {
      const text = region(target, bounds)?.text;
      return [text, text?.replace(SETUP_BUN_STEP, '')];
    });
    if (!rendered.includes(found.text)) return null;
    text = `${text.slice(0, found.from)}<project>${text.slice(found.to)}`;
  }
  return { template, text: template === 'agents' ? withoutHost(text, compactRouterHost(root)) : text };
}

/** True when the file is a generated file of the release before install records, not edited. */
export function isUnmodifiedLegacyGate(input) {
  const found = skeleton(input);
  return found !== null && SHIPPED[found.template].includes(contentHash(found.text));
}

/** A projection block without its version, host and commands, or null when its layer table was edited. */
function projectionSkeleton(block, target, root) {
  const layers = (text) => PROJECT_REGIONS.agents.map((bounds) => region(text, bounds)).find(Boolean);
  const text = withoutProjectCommands(block, root).replace(/ · \*\*host:\*\* `[a-z]+`/, '');
  const found = layers(text);
  if (!found || found.text !== layers(target)?.text) return null;
  return `${text.slice(0, found.from)}<project>${text.slice(found.to)}`;
}

/** True when `block` is what an older release rendered for this project, with no edit in it. */
export function isUnmodifiedProjection({ root, block, target, stamped, version }) {
  const restamped = block
    .replaceAll(`arkgate@${stamped} `, `arkgate@${version} `)
    .replace(`arkgateVersion=${stamped} `, `arkgateVersion=${version} `)
    .replace(`**arkgateVersion:** \`${stamped}\``, `**arkgateVersion:** \`${version}\``);
  if (restamped === target) return true;
  const text = projectionSkeleton(block, target, root);
  return text !== null && SHIPPED_PROJECTIONS.includes(contentHash(text));
}
