/**
 * `arkgate skills` — install / doctor / uninstall for the skill install contract.
 */
import os from 'node:os';
import path from 'node:path';
import { isTempOrUpgradeRoot } from './codex-home.mjs';
import {
  SKILL_PLACE_CONTRACT_VERSION,
  doctor,
  formatDoctorReport,
  install,
  parseSkillPlaceArgv,
  skillPlaceBodySha256,
  uninstall,
} from './skill-place.mjs';
import {
  arkPackageVersion,
  skillTemplateNames,
  skillTemplates,
  stampSkill,
} from './skill-install.mjs';
import { installSkillCatalog, skillInstallLine } from './skill-write.mjs';
import { canonicalHomeSkillsDir } from './agent-homes.mjs';

const USAGE = `arkgate skills — one real copy per skill in .agents/skills

  arkgate skills install [--global|--project] [--root PATH] [--force]
  arkgate skills doctor  [--global|--project] [--root PATH] [--json] [--fix]
  arkgate skills uninstall [--global|--project] [--root PATH]

doctor is a dry run (writes nothing). Exit 0 clean, 1 findings, 2 usage error.
doctor --fix moves owned duplicates into .agents/.skill-trash/<stamp>/…
`;

function stampedSkills() {
  const version = arkPackageVersion();
  return skillTemplates().map(([name, content]) => [name, stampSkill(content, version)]);
}

export function runSkillsCommand(argv, env = process.env) {
  const parsed = parseSkillPlaceArgv(argv);
  if (parsed.error) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }
  if (parsed.help || !parsed.verb) {
    console.log(USAGE);
    if (parsed.help) {
      console.log(`contract v${SKILL_PLACE_CONTRACT_VERSION} body ${skillPlaceBodySha256()}`);
    }
    return parsed.help ? 0 : 2;
  }
  if (!['install', 'doctor', 'uninstall'].includes(parsed.verb)) {
    console.error(`Unknown skills verb: ${parsed.verb}`);
    console.error(USAGE);
    return 2;
  }

  const skillNames = skillTemplateNames();
  const scope = parsed.scope ?? (parsed.verb === 'doctor' ? 'both' : parsed.projectRoot ? 'project' : 'global');
  const projectRoot = parsed.projectRoot ?? process.cwd();

  if (parsed.verb === 'doctor') {
    const result = doctor({
      scope: parsed.scope ?? 'both',
      projectRoot,
      skillNames,
      env,
      fix: parsed.fix,
    });
    process.stdout.write(formatDoctorReport(result, { json: parsed.json }));
    return result.exitCode;
  }

  if (parsed.verb === 'uninstall') {
    const scopes = parsed.scope === 'project' ? ['project'] : parsed.scope === 'global' ? ['global'] : ['global', 'project'];
    for (const item of scopes) {
      uninstall({
        scope: item,
        projectRoot,
        skillNames,
        env,
      });
    }
    return 0;
  }

  // install
  const skills = stampedSkills();
  if (scope !== 'project') {
    if (isTempOrUpgradeRoot(projectRoot) && path.resolve(env.HOME || os.homedir()) === path.resolve(os.userInfo().homedir)) {
      console.log('Home skills: skipped (temp/upgrade --root must not mutate default ~/.agents/skills).');
    } else {
      const dir = canonicalHomeSkillsDir(env);
      const version = arkPackageVersion();
      for (const result of installSkillCatalog({
        directory: dir,
        skills,
        packageVersion: version,
        force: argv.includes('--force'),
        scope: 'home',
      })) {
        if (!parsed.json) console.log(skillInstallLine(result));
      }
      install({
        scope: 'global',
        env,
        skillNames,
        skills: skillNames.map((name) => ({ name })),
        writeCanonical: false,
      });
    }
  }
  if (scope !== 'global') {
    install({
      scope: 'project',
      projectRoot,
      env,
      skillNames,
      skills: skills.map(([name, body]) => ({ name, body })),
      writeCanonical: true,
    });
  }
  return 0;
}
