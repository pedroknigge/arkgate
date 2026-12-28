import { describe, expect, it } from 'vitest';
import {
  baselineKeysFromDocument,
  baselineRecordsDocument,
  canonicalStewardId,
  classifyBaselineKeyDelta,
  classifyChangeSet,
  evaluateTeamGate,
  formatVsBaseLine,
  isLawRelativePath,
  isSteward,
  mapPolicyClassToKind,
  parseCodeownersHandles,
  personaCheckBudget,
  resolveStewardHandle,
  suggestStewards,
} from '../../../src/domain/teamParliament';

describe('team parliament — law vs feature', () => {
  it('classifies constitution paths and mixed change sets', () => {
    expect(isLawRelativePath('ark.config.json')).toBe(true);
    expect(isLawRelativePath('arkrules/DomainModel.json')).toBe(true);
    expect(isLawRelativePath('.ark-baseline.json')).toBe(true);
    expect(isLawRelativePath('src/domain/foo.ts')).toBe(false);
    const mixed = classifyChangeSet(['ark.config.json', 'src/app.ts', 'README.md']);
    expect(mixed.mixed).toBe(true);
    expect(mixed.lawPaths).toEqual(['ark.config.json']);
    expect(mixed.productPaths).toEqual(['src/app.ts']);
  });

  it('counts every source extension that the gate governs as product', () => {
    const files = ['a.cjs', 'a.cts', 'a.js', 'a.jsx', 'a.mjs', 'a.mts', 'a.ts', 'a.tsx'];
    expect(classifyChangeSet([...files, 'a.d.ts', 'a.json', 'a.css']).productPaths).toEqual(files);
  });

  it('denies mixed law+product even in a contract session', () => {
    const verdict = evaluateTeamGate({
      changeSet: classifyChangeSet(['ark.config.json', 'src/app.ts']),
      contractSession: true,
      stewards: ['pedroknigge'],
      author: 'pedroknigge',
    });
    expect(verdict.deny).toBe(true);
    expect(verdict.reasonId).toBe('mixed-law-and-product');
  });

  it('denies law files in a feature diff without --contract-session', () => {
    const verdict = evaluateTeamGate({
      changeSet: classifyChangeSet(['ark.config.json']),
      contractSession: false,
    });
    expect(verdict.reasonId).toBe('law-in-feature');
  });

  it('allows a steward contract-session loosen; rejects a non-steward grow', () => {
    const ok = evaluateTeamGate({
      changeSet: classifyChangeSet(['ark.config.json']),
      contractSession: true,
      policyKind: 'loosen',
      stewards: ['pedroknigge'],
      author: 'pedroknigge',
    });
    expect(ok.deny).toBe(false);
    const blocked = evaluateTeamGate({
      changeSet: classifyChangeSet(['.ark-baseline.json']),
      contractSession: true,
      baselineGrowCount: 2,
      stewards: ['pedroknigge'],
      author: 'agent-bot',
    });
    expect(blocked.reasonId).toBe('steward-only-baseline-grow');
  });

  it('maps policy-delta classes and baseline key grow/shrink', () => {
    expect(mapPolicyClassToKind('strengthening')).toBe('tighten');
    expect(mapPolicyClassToKind('weakening')).toBe('loosen');
    expect(mapPolicyClassToKind('judgment-required')).toBe('reclassify');
    const delta = classifyBaselineKeyDelta(['a|1'], ['a|1', 'b|2']);
    expect(delta.grow).toEqual(['b|2']);
    expect(delta.kinds).toContain('baseline-grow');
  });

  it('reads v1 arrays and v2 records; steward match ignores @ and case', () => {
    expect(baselineKeysFromDocument({ version: 1, violations: ['z', 'a'] })).toEqual(['a', 'z']);
    const doc = baselineRecordsDocument(['b', 'a'], 'note');
    expect(doc.version).toBe(2);
    expect(baselineKeysFromDocument(doc)).toEqual(['a', 'b']);
    expect(isSteward('@PedroKnigge', ['pedroknigge'])).toBe(true);
    expect(isSteward('pedroknigge@users.noreply.github.com', ['pedroknigge'])).toBe(true);
    expect(isSteward('pedroknigge', ['123+pedroknigge@users.noreply.github.com'])).toBe(true);
    expect(isSteward('pedro@example.com', ['pedro@example.com'])).toBe(true);
    expect(isSteward('Pedro Knigge', ['pedroknigge'])).toBe(false);
    expect(isSteward('other', ['pedroknigge'])).toBe(false);
    expect(canonicalStewardId('123+pedroknigge@users.noreply.github.com')).toBe('pedroknigge');
    expect(canonicalStewardId('Pedro Knigge')).toBeNull();
    expect(resolveStewardHandle({ gitName: 'Pedro Knigge' })).toBeNull();
    expect(resolveStewardHandle({ gitName: 'Pedro Knigge', authorEmail: 'pedroknigge@users.noreply.github.com' })).toBe(
      'pedroknigge'
    );
    expect(resolveStewardHandle({ githubActor: 'pedroknigge', gitName: 'Pedro Knigge' })).toBe('pedroknigge');
  });

  it('persona budgets and vs-base line stay advisory copy', () => {
    expect(personaCheckBudget('touch').scan).toBe('none');
    expect(personaCheckBudget('contributor').scan).toBe('changed');
    expect(personaCheckBudget('agent').scan).toBe('changed+ungoverned');
    expect(personaCheckBudget('steward').contractDiff).toBe(true);
    expect(
      formatVsBaseLine({
        baseRef: 'origin/dev',
        pinLocal: '4.5.7',
        pinBase: '4.6.0',
        contractEqual: false,
        baselineGrew: true,
      })
    ).toBe(
      'vs origin/dev: pin local 4.5.7 ≠ pin of base 4.6.0 · contract local ≠ contract of base · baseline local grew'
    );
  });

  it('proposes stewards from CODEOWNERS or git authors and asks — never invents', () => {
    expect(parseCodeownersHandles('# none\n* @pedroknigge @Second-Steward\n')).toEqual([
      'pedroknigge',
      'second-steward',
    ]);
    const nudge = suggestStewards({
      existingStewards: [],
      gitAuthors: ['Alice', 'dependabot[bot]', 'Bob'],
      codeowners: [],
    });
    expect(nudge.needsStewards).toBe(true);
    expect(nudge.proposed).toEqual(['alice', 'bob']);
    expect(nudge.ask).toMatch(/Add @alice, @bob/);
    expect(nudge.notAScore).toBe(true);
    const owned = suggestStewards({
      existingStewards: [],
      gitAuthors: ['Alice', 'Bob'],
      codeowners: ['pedroknigge'],
    });
    expect(owned.source).toBe('codeowners');
    expect(owned.proposed).toEqual(['pedroknigge']);
    const stillListed = suggestStewards({
      existingStewards: ['pedroknigge'],
      gitAuthors: ['Alice', 'Bob'],
    });
    expect(stillListed.needsStewards).toBe(false);
    expect(stillListed.drift).toBe(true);
    expect(stillListed.ask).toMatch(/started with 1 steward/);
    const ownersAhead = suggestStewards({
      existingStewards: ['pedroknigge'],
      gitAuthors: ['pedroknigge'],
      codeowners: ['pedroknigge', 'Second-Steward'],
    });
    expect(ownersAhead.drift).toBe(true);
    expect(ownersAhead.missingFromList).toEqual(['second-steward']);
    expect(ownersAhead.ask).toMatch(/CODEOWNERS is ahead/);
    expect(
      suggestStewards({
        existingStewards: ['pedroknigge', 'second-steward'],
        gitAuthors: ['pedroknigge', 'second-steward'],
        codeowners: ['pedroknigge', 'Second-Steward'],
      }).drift
    ).toBe(false);
    const namesOnly = suggestStewards({
      existingStewards: [],
      gitAuthors: ['Pedro Knigge', 'Second Steward'],
    });
    expect(namesOnly.needsStewards).toBe(true);
    expect(namesOnly.proposed).toEqual([]);
    expect(namesOnly.ask).toMatch(/GitHub handles or emails/);
    const fromMail = suggestStewards({
      existingStewards: [],
      gitAuthors: ['123+pedroknigge@users.noreply.github.com', 'david@example.com'],
    });
    expect(fromMail.proposed).toEqual(['pedroknigge', 'david@example.com']);
  });

  it('denies loosen and baseline-grow without --contract-session even when stewards is empty', () => {
    const empty = classifyChangeSet([]);
    const loosen = evaluateTeamGate({
      changeSet: empty,
      contractSession: false,
      policyKind: 'loosen',
      stewards: [],
    });
    expect(loosen.deny).toBe(true);
    expect(loosen.reasonId).toBe('steward-only-loosen');
    const grow = evaluateTeamGate({
      changeSet: empty,
      contractSession: false,
      baselineGrowCount: 1,
      stewards: [],
    });
    expect(grow.deny).toBe(true);
    expect(grow.reasonId).toBe('steward-only-baseline-grow');
  });

  it('allows empty-list loosen in a contract session; listed non-steward still fails', () => {
    const empty = classifyChangeSet([]);
    const ok = evaluateTeamGate({
      changeSet: empty,
      contractSession: true,
      policyKind: 'loosen',
      stewards: [],
    });
    expect(ok.deny).toBe(false);
    const blocked = evaluateTeamGate({
      changeSet: empty,
      contractSession: true,
      policyKind: 'loosen',
      stewards: ['pedroknigge'],
      author: 'agent-bot',
    });
    expect(blocked.deny).toBe(true);
    expect(blocked.reasonId).toBe('steward-only-loosen');
  });

  it('treats empty stewards past grace or unknown age as unfinished; fresh solo stays quiet', () => {
    const soloFresh = suggestStewards({
      existingStewards: [],
      gitAuthors: ['alice'],
      adoptAgeDays: 5,
    });
    expect(soloFresh.needsStewards).toBe(false);
    expect(soloFresh.emptyStewardsPastGrace).toBe(false);
    expect(soloFresh.proposed).toEqual([]);

    const soloAged = suggestStewards({
      existingStewards: [],
      gitAuthors: ['alice'],
      adoptAgeDays: 30,
    });
    expect(soloAged.needsStewards).toBe(true);
    expect(soloAged.emptyStewardsPastGrace).toBe(true);
    expect(soloAged.ask).toMatch(/No stewards listed/);
    expect(soloAged.proposed).toEqual(['alice']);

    const unknown = suggestStewards({
      existingStewards: [],
      gitAuthors: ['alice'],
      adoptAgeDays: null,
    });
    expect(unknown.emptyStewardsPastGrace).toBe(true);
    expect(unknown.needsStewards).toBe(true);
    expect(unknown.proposed).toEqual(['alice']);

    const displayNames = suggestStewards({
      existingStewards: [],
      gitAuthors: ['Pedro Knigge'],
      adoptAgeDays: 40,
    });
    expect(displayNames.proposed).toEqual([]);
    expect(displayNames.ask).not.toMatch(/Pedro Knigge/);
  });
});
