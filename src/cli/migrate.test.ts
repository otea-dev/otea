import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  accountChoiceHere,
  directChoiceHere,
  recordAccountChoice,
  recordDirectChoice,
} from '../app/assistant-consent.ts';
import { withMachine } from '../app/machine.ts';
import { openProject, type Project } from '../app/project.ts';
import { removeServeFile, writeServeFile } from './serve-file.ts';
import { type Cli, cliAt, presetCollection, type TempRepo, tempGitRepo } from './testing.ts';

describe('migrate', () => {
  let repo: TempRepo;
  let otea: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init', '--local');
    presetCollection(repo.dir, 'tasks');
    await otea('create', '--collection', 'tasks', '--title', 'Kept');
  });

  afterEach(() => repo.remove());

  it('moves a local project into common storage and says how to undo it', async () => {
    const { code, out } = await otea('migrate', '--to', 'common');

    expect(code).toBe(0);
    expect(out).toContain('Copied and verified the database into');
    expect(out).toContain('items 1');
    expect(out).toMatch(/Moved .*\.otea to .*\.otea\.migrated-\d{8}-\d{6} \(a backup/);
    expect(out).toContain(`otea projects forget ${repo.dir}`);
    expect(existsSync(join(repo.dir, '.otea'))).toBe(false);
    expect(JSON.parse((await otea('projects', 'current', '--json')).out).storage).toBe('common');
    expect((await otea('list')).out).toContain('Kept');
  });

  it('keeps how the person connected the assistant here', async () => {
    const choice = { harness: 'claude', command: null, permission: 'full', on: true };
    const chosen = <T>(use: (project: Project) => T): T => {
      const project = openProject(repo.dir);
      try {
        return use(project);
      } finally {
        project.db.close();
      }
    };
    const account = { account: 'a1', name: 'work' };
    chosen((project) =>
      withMachine(process.env, (machine) => {
        recordDirectChoice(machine, project, choice);
        recordAccountChoice(machine, project, account);
      }),
    );

    await otea('migrate', '--to', 'common');

    expect(chosen((project) => directChoiceHere(process.env, project))).toEqual(choice);
    expect(chosen((project) => accountChoiceHere(process.env, project))).toEqual(account);
  });

  it('says there is nothing to do on a second run', async () => {
    await otea('migrate', '--to', 'common');

    const { code, out } = await otea('migrate', '--to', 'common');

    expect(code).toBe(0);
    expect(out).toContain('already in common storage');
  });

  it('refuses while otea serve runs on this computer', async () => {
    const home = process.env.OTEA_HOME ?? '';
    writeServeFile(home, { port: 4475, pid: process.pid });

    const { code, err } = await otea('migrate', '--to', 'common');
    removeServeFile(home, process.pid);

    expect(code).toBe(18);
    expect(err).toContain('stop it first');
    expect(existsSync(join(repo.dir, '.otea', 'otea.db'))).toBe(true);
  });

  it('needs --to common', async () => {
    expect((await otea('migrate')).code).toBe(2);
    expect((await otea('migrate', '--to', 'local')).code).toBe(2);
  });
});
