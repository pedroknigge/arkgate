/**
 * HS post-write skill catalog: adapters, home skip/prune, Claude/Grok home skip.
 * Kept out of install-migrate so that file stays inside its module budget.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalHomeSkillsDir, installRequestedAgentHomes } from './agent-homes.mjs';
import { isTempOrUpgradeRoot } from './codex-home.mjs';
import { cleanup_legacy, resolveHomeDir } from './skill-place.mjs';
import {
  linkSkillHostAdapters,
  pruneHomeArkSkillDuplicates,
  pruneRetiredProjectSkillCopies,
  skillTemplateNames,
} from './skill-install.mjs';
import { installSkillCatalog, skillInstallLine } from './skill-write.mjs';

function skillName(skill) {
  return Array.isArray(skill) ? skill[0] : skill?.name || skill;
}

function homeInstallAllowed(root, env = process.env) {
  if (!isTempOrUpgradeRoot(root)) return true;
  const home = resolveHomeDir(env);
  return path.resolve(home) !== path.resolve(os.userInfo().homedir);
}

export function applySkillCatalogFollowup({
  root,
  tools,
  skills,
  version,
  args,
}) {
  const skillNames = skills.map(skillName);
  if (!args.compact && skillNames.length > 0) {
    const adapterResults = linkSkillHostAdapters(root, tools, skillNames, Boolean(args.force));
    for (const row of adapterResults) {
      if (row.status === 'linked' || row.status === 'copied') {
        console.log(
          `  ${row.status.padEnd(7)} ${row.relativePath}  (adapter → .agents/skills/${row.name})`
        );
      }
    }
  }
  if (!args.compact) {
    const retired = pruneRetiredProjectSkillCopies(root, tools);
    if (retired.removed.length > 0) {
      console.log(`  pruned  ${retired.removed.length} retired skill copy(ies) from the project catalog`);
    }
  }
  if (args.pruneHomeDuplicates) {
    const pruned = pruneHomeArkSkillDuplicates(
      root,
      skillNames.length ? skillNames : skillTemplateNames()
    );
    if (!pruned.ok) {
      console.log('  skip    --prune-home-duplicates (no project .agents/skills catalog yet)');
    } else if (pruned.removed.length === 0) {
      console.log('  skip    --prune-home-duplicates (no home ark-* copies)');
    } else {
      console.log(`  pruned  ${pruned.removed.length} home ark-* path(s) (project catalog is enough)`);
    }
  }

  const homeResults = [];
  if (args.codexHome) {
    const home = resolveHomeDir(process.env);
    const dir = canonicalHomeSkillsDir(process.env, home);
    console.log('');
    console.log(
      `Home skills (scope=home-shared; source=${version ? `arkgate@${version}` : 'arkgate@unknown'}; target=${dir}/<name>/SKILL.md):`
    );
    console.log(
      '  Compatibility: monotonic downgrade protection requires every shared-catalog writer ' +
        'to use ArkGate 4.2.0+; pre-4.2 --codex-home ignores this catalog. Upgrade legacy repos first.'
    );
    if (!homeInstallAllowed(root)) {
      console.log(
        '  Home skills: skipped (temp/upgrade --root must not mutate default ~/.agents/skills).'
      );
    } else {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (error) {
        console.error(`  FAILED to create ${dir} (${error.message})`);
        homeResults.push({ relativePath: dir, status: 'failed' });
      }
      if (homeResults.length === 0) {
        for (const result of installSkillCatalog({
          directory: dir,
          skills,
          packageVersion: version,
          force: args.force,
          scope: 'home',
        })) {
          console.log(skillInstallLine(result));
          homeResults.push(result);
        }
        cleanup_legacy({
          scope: 'global',
          homeDir: home,
          skillNames: skillNames,
        });
      }
    }
  }

  installRequestedAgentHomes({
    root,
    skills,
    version,
    force: args.force,
    claudeHome: args.claudeHome,
    grokHome: args.grokHome,
    antigravityHome: args.antigravityHome,
    fxHome: args.fxHome,
    agentHomes: args.agentHomes,
    json: args.json,
  });

  return { skillNames, homeResults };
}
