/**
 * Child process of the turn-end check: the violations that one commit already has. It puts the text
 * of that commit over the work tree in memory and runs the atomic preflight on it.
 * stdin `{ top, prefix, config, manifest, tsconfig, commit, paths, baseline }`; stdout
 * `{ open, frozen, cycles }`: baseline key to the source lines of its violations, and the files of each
 * open import cycle.
 */
import fs from 'node:fs';
import path from 'node:path';
import { baselineKey, baselineOccurrenceKeys } from './baseline-key.mjs';
import { readArkConfig, readJson } from './mcp-contract.mjs';
import { prepareChangeFromRoot } from './prepare-change.mjs';
import { isGovernedLocation } from './scan-files.mjs';
import { baselineKeysFromDocument } from './team-parliament.mjs';
import { readFilesAt } from './git-change-scope.mjs';
import { isResolutionInput } from './resolution-inputs.mjs';
import { BASELINE, sourceLine } from './turn-end-judge.mjs';
import { loadTypeScript } from './typescript-host.mjs';
import { cycleMembers } from './violations.mjs';

async function main() {
  const { top, prefix, config: configName, manifest, tsconfig, commit, paths, baseline } = JSON.parse(
    fs.readFileSync(0, 'utf8')
  );
  const root = path.join(top, prefix);
  const configSource = path.resolve(root, configName);
  const config = readArkConfig(configSource, { required: true });
  const { ts } = await loadTypeScript(root);
  if (!ts) throw new Error('no TypeScript host');

  const governed = paths.filter((file) => isGovernedLocation(file, config));
  const inputs = paths.filter(isResolutionInput);
  const texts = readFilesAt(top, commit, [...governed, ...inputs, BASELINE].map((file) => prefix + file));
  const textOf = (file) => texts.get(prefix + file);
  const changesOf = (files) =>
    files.flatMap((file) => {
      if (textOf(file) !== null) return [{ path: file, content: textOf(file) }];
      return fs.existsSync(path.join(root, file)) ? [{ path: file, delete: true }] : [];
    });
  const { violations } = prepareChangeFromRoot({
    root,
    config,
    configSource,
    changes: changesOf(governed),
    resolutionInputs: changesOf(inputs),
    ts,
    tsconfig,
    manifest: manifest ? readJson(path.resolve(root, manifest), { required: true }) : undefined,
  });

  const baselineFile = path.join(root, BASELINE);
  let baselineText = null;
  if (baseline === 'commit') baselineText = textOf(BASELINE);
  else if (baseline === 'work-tree' && fs.existsSync(baselineFile)) baselineText = fs.readFileSync(baselineFile, 'utf8');
  const known = new Set(baselineText ? baselineKeysFromDocument(JSON.parse(baselineText)) : []);
  const occurrences = baselineOccurrenceKeys(violations);
  const answer = { open: {}, frozen: {}, cycles: [] };
  violations.forEach((violation, index) => {
    const lines = known.has(occurrences[index]) ? answer.frozen : answer.open;
    const members = lines === answer.open && cycleMembers(violation);
    if (members) answer.cycles.push(members);
    (lines[baselineKey(violation)] ??= []).push(sourceLine(root, violation, textOf(violation.file)));
  });
  process.stdout.write(JSON.stringify(answer));
}

// An import of this module must not read stdin.
if (process.argv[2] === '--judge') await main();
