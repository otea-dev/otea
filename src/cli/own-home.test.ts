import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOlderServer } from '../../test/older-server.ts';
import {
  agentsDoPaperwork,
  cliAt,
  declareProfiles,
  dropItemDirectly,
  presetCollection,
  spawnCli,
  spawnPerson,
  startCli,
  startHarness,
  startPerson,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// The helpers of the tests and of the check scripts never work in the person's own Otea folder. The
// person here is made up: a home folder given through the environment, never the real one.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('a helper with no Otea folder of its own', () => {
  let repo: TempRepo;
  let person: string;
  let own: string;

  beforeEach(() => {
    repo = tempGitRepo();
    person = mkdtempSync(join(tmpdir(), 'otea-person-'));
    own = join(person, '.otea');
    mkdirSync(own);
    writeFileSync(join(own, 'kept'), 'theirs');
    vi.stubEnv('HOME', person);
    vi.stubEnv('USERPROFILE', person);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    repo.remove();
    rmSync(person, { recursive: true, force: true, maxRetries: 10 });
  });

  // What OTEA_HOME says, as someone might leave it.
  const said: [string, () => string | undefined][] = [
    ['is not set', () => undefined],
    ['is empty', () => ''],
    ['is the person’s folder', () => own],
    ['is that folder in other letters', () => join(person, '.OTEA')],
    ['is inside it', () => join(own, 'data')],
    [
      'is a link to it',
      () => {
        const link = join(person, 'elsewhere');
        symlinkSync(own, link, 'junction');
        return link;
      },
    ],
  ];

  const helpers: [string, () => unknown][] = [
    ['cliAt', () => cliAt(repo.dir)('list')],
    ['startCli', () => startCli(repo.dir, 'list').done],
    ['startPerson', () => startPerson(repo.dir, 'list').done],
    ['spawnCli', () => spawnCli(repo.dir, 'list')],
    ['spawnPerson', () => spawnPerson(repo.dir, 'list')],
    ['startHarness', () => startHarness(repo.dir, []).remove()],
    ['startOlderServer', () => startOlderServer('npm', 'daemon').then((server) => server.stop())],
    ['declareProfiles', () => declareProfiles(repo.dir, 'quill')],
    ['agentsDoPaperwork', () => agentsDoPaperwork(repo.dir)],
    ['presetCollection', () => presetCollection(repo.dir, 'Tasks')],
    ['dropItemDirectly', () => dropItemDirectly(repo.dir, 'TAS-1')],
  ];

  it.each(said)('every helper refuses when OTEA_HOME %s, and touches nothing', async (_, home) => {
    vi.stubEnv('OTEA_HOME', home());

    for (const [name, run] of helpers)
      await expect(Promise.resolve().then(run), name).rejects.toThrow(
        'set OTEA_HOME to a folder of its own',
      );

    expect(readdirSync(own)).toEqual(['kept']);
  });

  it('refuses the person’s folder given to the command alone', async () => {
    await expect(cliAt(repo.dir, { OTEA_HOME: own })('list')).rejects.toThrow(
      'set OTEA_HOME to a folder of its own',
    );
    expect(readdirSync(own)).toEqual(['kept']);
  });

  it('takes a folder of its own, beside the person’s too', async () => {
    vi.stubEnv('OTEA_HOME', join(person, '.otea-tries'));

    expect((await cliAt(repo.dir)('init', '--local')).code).toBe(0);
  });

  it.each([
    ['scripts/measure/seed-project.mjs', [ROOT, '1', '1']],
    ['site/scripts/throwaway-desk.mjs', ['0']],
  ])('%s refuses too, and touches nothing', (script, args) => {
    for (const home of [undefined, own]) {
      const { OTEA_HOME: _set, ...env } = process.env;
      const done = spawnSync(process.execPath, [join(ROOT, script), ...args], {
        cwd: repo.dir,
        env: { ...env, ...(home ? { OTEA_HOME: home } : {}) },
        encoding: 'utf8',
        timeout: 30_000,
        windowsHide: true,
      });

      expect(done.stderr).toContain('set OTEA_HOME to a folder of its own');
      expect(done.status).not.toBe(0);
    }
    expect(readdirSync(own)).toEqual(['kept']);
  });
});
