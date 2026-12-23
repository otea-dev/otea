import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { directChoiceHere, recordDirectChoice } from './assistant-consent.ts';
import { withMachine } from './machine.ts';

describe('the direct connection the person chose on this computer', () => {
  let home: string;
  let env: { OTEA_HOME: string };
  let project: { identity: { id: string; name: string }; dataDir: string };
  const choice = { harness: 'claude', command: null, permission: 'full', on: true };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-consent-'));
    env = { OTEA_HOME: home };
    project = { identity: { id: 'demo-aaaaaa', name: 'demo' }, dataDir: join(home, 'data') };
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('is none where machine.db cannot be read', () => {
    writeFileSync(join(home, 'machine.db'), 'not a database, however long it takes to say so');
    expect(directChoiceHere(env, project)).toBeUndefined();

    rmSync(join(home, 'machine.db'));
    withMachine(env, (machine) => recordDirectChoice(machine, project, choice));
    expect(directChoiceHere(env, project)).toEqual(choice);
  });

  it('counts only for the folder it was chosen for', () => {
    withMachine(env, (machine) => recordDirectChoice(machine, project, choice));

    expect(directChoiceHere(env, { ...project, dataDir: join(home, 'moved') })).toBeUndefined();
  });
});
