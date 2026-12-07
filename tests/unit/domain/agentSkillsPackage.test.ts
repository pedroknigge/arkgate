/**
 * ACS05 — Agent Skills packaging (Domain pure + on-disk layout parity).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  AGENT_SKILL_ENTRY_FILENAME,
  AGENT_SKILLS_PACKAGE_RELATIVE_ROOT,
  ARK_AGENT_SKILLS_PACKAGE_SCHEMA_VERSION,
  ARK_SKILL_NAMES,
  ARK_SKILL_NAME_COUNT,
  ARK_FIRST_CLASS_SKILL_NAMES,
  ARK_SKILL_STUB_REDIRECTS,
  ARK_SKILL_NORTH_STAR,
  ARK_SKILL_CAPACITY,
  ARK_SKILL_REQUIRED_SURFACES,
  ARK_SKILL_CAPACITY_DEDICATED_DOORS,
  FLAT_SKILL_TEMPLATES_RELATIVE_ROOT,
  arkSkillStubRedirect,
  isFirstClassArkSkillName,
  agentSkillEntryRelativePath,
  agentSkillPackageFileRelativePath,
  flatSkillTemplateFileRelativePath,
  isArkSkillName,
  isValidAgentSkillName,
  normalizeSkillContent,
  parseSkillDescriptionVersion,
  parseSkillDocument,
  stampSkillDescription,
  stripSkillDescriptionVersion,
  skillDescriptionVersionPrefix,
  validateAgentSkillDocument,
  validateAgentSkillsPackage,
  validateSkillProductCapacity,
} from '../../../src/domain/agentSkillsPackage';
import {
  ARK_SKILL_NAMES as CLI_NAMES,
  ARK_SKILL_NAME_COUNT as CLI_COUNT,
  ARK_AGENT_SKILLS_PACKAGE_SCHEMA_VERSION as CLI_SCHEMA,
  isValidAgentSkillName as cliIsValidName,
  parseSkillDocument as cliParse,
  validateAgentSkillsPackage as cliValidatePackage,
  validateSkillProductCapacity as cliValidateCapacity,
} from '../../../bin/lib/agent-skills-package.mjs';
import {
  ARK_SKILL_NAMES as GATE_NAMES,
  validateAgentSkillsPackage as gateValidatePackage,
  validateSkillProductCapacity as gateValidateCapacity,
} from '../../../src/gate';

const require = createRequire(import.meta.url);
/** Vitest runs with cwd = package root. */
const ROOT = process.cwd();

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function listFlatSkillNames(): string[] {
  const dir = path.join(ROOT, FLAT_SKILL_TEMPLATES_RELATIVE_ROOT);
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /^[a-z0-9-]+\.md$/.test(e.name))
    .map((e) => path.basename(e.name, '.md'))
    .sort();
}

function loadPackageEntries() {
  return ARK_SKILL_NAMES.map((name) => {
    const flat = read(flatSkillTemplateFileRelativePath(name));
    const skill = read(agentSkillPackageFileRelativePath(name));
    return { name, content: skill, flatTemplateContent: flat };
  });
}

describe('agentSkillsPackage (Domain — ACS05)', () => {
  it('exposes schema 1.0 and a closed catalog (first-class + one-release stubs)', () => {
    expect(ARK_AGENT_SKILLS_PACKAGE_SCHEMA_VERSION).toBe('1.0');
    expect(ARK_SKILL_NAME_COUNT).toBe(ARK_SKILL_NAMES.length);
    expect(ARK_SKILL_NAMES).toContain('ark-order');
    expect([...ARK_SKILL_NAMES]).toEqual([...ARK_SKILL_NAMES].sort());
    for (const name of ARK_SKILL_NAMES) {
      expect(isValidAgentSkillName(name)).toBe(true);
      expect(isArkSkillName(name)).toBe(true);
    }
  });

  it('rejects invalid Agent Skills names', () => {
    expect(isValidAgentSkillName('')).toBe(false);
    expect(isValidAgentSkillName('Ark-Place')).toBe(false);
    expect(isValidAgentSkillName('-ark')).toBe(false);
    expect(isValidAgentSkillName('ark-')).toBe(false);
    expect(isValidAgentSkillName('ark--place')).toBe(false);
    expect(isValidAgentSkillName('a'.repeat(65))).toBe(false);
    expect(isValidAgentSkillName('ark_place')).toBe(false);
    expect(isArkSkillName('ark-new-skill')).toBe(false);
  });

  it('parses YAML frontmatter name/description from skill documents', () => {
    const sample = `---
name: ark-place
description: "Where does new code go?"
---

# body
`;
    const parsed = parseSkillDocument(sample);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.frontmatter?.name).toBe('ark-place');
    expect(parsed.frontmatter?.description).toBe('Where does new code go?');
    expect(parsed.body.trim().startsWith('# body')).toBe(true);
  });

  it('stamps a visible arkgate@version prefix on skill descriptions (picker, not YAML-only)', () => {
    expect(skillDescriptionVersionPrefix('4.7.1')).toBe('arkgate@4.7.1. ');
    expect(parseSkillDescriptionVersion('arkgate@4.7.1. Session 0 — mark the path.')).toBe(
      '4.7.1'
    );
    expect(parseSkillDescriptionVersion('Session 0 — mark the path.')).toBeNull();
    const stamped = stampSkillDescription('Session 0 — mark the path.', '4.7.1');
    expect(stamped).toBe('arkgate@4.7.1. Session 0 — mark the path.');
    expect(stampSkillDescription(stamped, '4.7.1')).toBe(stamped);
    expect(stampSkillDescription(stamped, '4.8.0')).toBe(
      'arkgate@4.8.0. Session 0 — mark the path.'
    );
    expect(stripSkillDescriptionVersion(stamped)).toBe('Session 0 — mark the path.');
    expect(stampSkillDescription(stamped, '')).toBe('Session 0 — mark the path.');
  });

  it('validates a single skill document (name matches directory, description required)', () => {
    const ok = validateAgentSkillDocument({
      directoryName: 'ark-place',
      content: `---
name: ark-place
description: Place new code under the contract.
---

# /ark-place
`,
    });
    expect(ok).toEqual([]);

    const mismatch = validateAgentSkillDocument({
      directoryName: 'ark-place',
      content: `---
name: ark-adopt
description: Wrong name for directory.
---

# body
`,
    });
    expect(mismatch.some((i) => i.code === 'NAME_DIRECTORY_MISMATCH')).toBe(true);

    const unknown = validateAgentSkillDocument({
      directoryName: 'ark-novel',
      content: `---
name: ark-novel
description: Not in the freeze list.
---

# body
`,
    });
    expect(unknown.some((i) => i.code === 'UNKNOWN_SKILL_NAME')).toBe(true);
  });

  it('package validator accepts full frozen inventory and rejects extras/missing', () => {
    const entries = ARK_SKILL_NAMES.map((name) => ({
      name,
      content: `---
name: ${name}
description: Skill ${name} for ArkGate architecture co-pilot. Use when the user invokes /${name}.
---

# /${name}
`,
    }));
    const ok = validateAgentSkillsPackage(entries);
    expect(ok.ok).toBe(true);
    expect(ok.presentCount).toBe(ARK_SKILL_NAME_COUNT);

    const missing = validateAgentSkillsPackage(entries.slice(0, ARK_SKILL_NAME_COUNT - 1));
    expect(missing.ok).toBe(false);
    expect(missing.issues.some((i) => i.code === 'MISSING_SKILL')).toBe(true);

    const extra = validateAgentSkillsPackage([
      ...entries,
      {
        name: 'ark-extra',
        content: `---
name: ark-extra
description: Extra skill that must not ship.
---

# body
`,
      },
    ]);
    expect(extra.ok).toBe(false);
    expect(
      extra.issues.some((i) => i.code === 'EXTRA_SKILL' || i.code === 'UNKNOWN_SKILL_NAME')
    ).toBe(true);
  });

  it('flat templates and Agent Skills layout are 1:1 for the closed catalog', () => {
    const flatNames = listFlatSkillNames();
    expect(flatNames).toEqual([...ARK_SKILL_NAMES]);

    const entries = loadPackageEntries();
    const result = validateAgentSkillsPackage(entries);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);

    for (const name of ARK_SKILL_NAMES) {
      const flat = normalizeSkillContent(read(flatSkillTemplateFileRelativePath(name)));
      const skill = normalizeSkillContent(read(agentSkillPackageFileRelativePath(name)));
      expect(skill).toBe(flat);
      expect(agentSkillEntryRelativePath(name)).toBe(`${name}/${AGENT_SKILL_ENTRY_FILENAME}`);
      expect(agentSkillPackageFileRelativePath(name)).toBe(
        `${AGENT_SKILLS_PACKAGE_RELATIVE_ROOT}/${name}/${AGENT_SKILL_ENTRY_FILENAME}`
      );
    }
  });

  it('agent-skills package README documents both Ark install and npx skills ecosystem install', () => {
    const readme = read(`${AGENT_SKILLS_PACKAGE_RELATIVE_ROOT}/README.md`);
    expect(readme).toContain('npx skills add');
    expect(readme).toContain('templates/agent-skills');
    expect(readme).toContain('--install-agent-gates');
    expect(readme).toContain('Closed catalog');
    for (const name of ARK_SKILL_NAMES) {
      expect(readme).toContain(name);
    }
  });

  it('CLI pure mirror and root gate exports stay in parity with Domain', () => {
    expect(CLI_SCHEMA).toBe(ARK_AGENT_SKILLS_PACKAGE_SCHEMA_VERSION);
    expect(CLI_COUNT).toBe(ARK_SKILL_NAME_COUNT);
    expect([...CLI_NAMES]).toEqual([...ARK_SKILL_NAMES]);
    expect([...GATE_NAMES]).toEqual([...ARK_SKILL_NAMES]);
    expect(cliIsValidName('ark-place')).toBe(true);
    expect(cliIsValidName('Bad')).toBe(false);

    const sample = `---
name: ark-autopilot
description: Drive plan to zero.
---

# loop
`;
    expect(cliParse(sample).frontmatter?.name).toBe('ark-autopilot');
    expect(parseSkillDocument(sample).frontmatter?.name).toBe('ark-autopilot');

    const entries = ARK_SKILL_NAMES.map((name) => ({
      name,
      content: `---
name: ${name}
description: Skill ${name}.
---

# /${name}
`,
    }));
    expect(cliValidatePackage(entries).ok).toBe(true);
    expect(gateValidatePackage(entries).ok).toBe(true);
    expect(typeof cliValidateCapacity).toBe('function');
    expect(typeof gateValidateCapacity).toBe('function');
  });

  it('npm package files array ships templates/ (includes agent-skills layout)', () => {
    const pkg = require('../../../package.json') as { files: string[] };
    expect(pkg.files).toContain('templates');
    // Layout must exist on disk so packed tarball includes it under templates/.
    expect(fs.existsSync(path.join(ROOT, AGENT_SKILLS_PACKAGE_RELATIVE_ROOT))).toBe(true);
    expect(
      fs.existsSync(
        path.join(ROOT, agentSkillPackageFileRelativePath('ark-autopilot'))
      )
    ).toBe(true);
    expect(
      fs.existsSync(path.join(ROOT, agentSkillPackageFileRelativePath('ark-order')))
    ).toBe(true);
  });

  it('first-class + stubs compose the closed catalog with zero-loss redirects', () => {
    const stubNames = Object.keys(ARK_SKILL_STUB_REDIRECTS).sort();
    const composed = [...ARK_FIRST_CLASS_SKILL_NAMES, ...stubNames].sort();
    expect(composed).toEqual([...ARK_SKILL_NAMES]);
    expect(ARK_SKILL_NORTH_STAR).toEqual(['Contener', 'Guiar', 'Ordenar']);
    for (const [stub, target] of Object.entries(ARK_SKILL_STUB_REDIRECTS)) {
      expect(isFirstClassArkSkillName(target)).toBe(true);
      expect(arkSkillStubRedirect(stub)).toBe(target);
      expect(isFirstClassArkSkillName(stub)).toBe(false);
    }
    expect(arkSkillStubRedirect('ark-order')).toBeNull();
    expect([...ARK_SKILL_REQUIRED_SURFACES]).toEqual(Object.keys(ARK_SKILL_CAPACITY));
    expect(ARK_SKILL_CAPACITY_DEDICATED_DOORS.ArkOrder).toBe('ark-order');
    expect(ARK_SKILL_CAPACITY_DEDICATED_DOORS.ArkRun).toBe('ark-runtime');
  });

  it('product-capacity validator fails closed when a plane drops out of skill bodies', () => {
    const coveringBody = `---
name: ark-order
description: Wire ArkOrder.
---

# /ark-order
**Contener · Guiar · Ordenar.**
## When / not when
**When:** wire ArkOrder.
Not when extras are off.
Handoff: \`/ark-adopt\`
Layers ArkRules ArkRun ArkOrder
`;
    const skills: Record<string, string> = {};
    for (const name of ARK_SKILL_NAMES) {
      skills[name] = coveringBody.replaceAll('ark-order', name);
    }
    for (const name of ARK_FIRST_CLASS_SKILL_NAMES) {
      skills[name] = coveringBody.replace(/^name: ark-order$/m, `name: ${name}`);
    }
    const ok = validateSkillProductCapacity({
      skills,
      hubs: {
        'AGENTS.md': '/ark-order\nContener · Guiar · Ordenar',
      },
    });
    expect(ok.ok).toBe(true);

    const stripped = { ...skills, 'ark-order': coveringBody.replaceAll('ArkOrder', 'Gone') };
    const missing = validateSkillProductCapacity({ skills: stripped });
    expect(missing.ok).toBe(false);
    expect(missing.issues.some((i) => i.code === 'CAPACITY_DEDICATED_DOOR')).toBe(true);
    expect(missing.issues.some((i) => i.message.includes('ArkOrder'))).toBe(true);

    const noHub = validateSkillProductCapacity({
      skills,
      hubs: { 'AGENTS.md': 'skills only, no order door' },
    });
    expect(noHub.ok).toBe(false);
    expect(noHub.issues.some((i) => i.code === 'CAPACITY_HUB_GAP')).toBe(true);
    expect(noHub.issues.some((i) => i.message.includes('/ark-order'))).toBe(true);

    const noRouting = {
      ...skills,
      'ark-place': '---\nname: ark-place\ndescription: Place.\n---\n\n# body\nLayers only.\n',
    };
    const routing = validateSkillProductCapacity({ skills: noRouting });
    expect(routing.ok).toBe(false);
    expect(routing.issues.some((i) => i.code === 'CAPACITY_ROUTING_GAP' && i.skillName === 'ark-place')).toBe(
      true
    );
  });
});
