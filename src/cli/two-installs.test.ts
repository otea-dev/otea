import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { databasePath } from '../app/project.ts';
import { MIGRATIONS } from '../store/migrations.ts';
import { cliAt, type TempRepo, tempGitRepo } from './testing.ts';
import { OTEA_VERSION } from './version.ts';

const THIS_INSTALL = realpathSync.native(fileURLToPath(new URL('../..', import.meta.url)));

// A machine with two Otea installs: an older one first on the PATH opens a database a newer one
// made, and its error said only to update, with no hint that the newer one was somewhere else.
describe('two installs of Otea', () => {
  let repo: TempRepo;
  let aside: string;

  beforeEach(() => {
    repo = tempGitRepo();
    aside = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-other-')));
  });

  afterEach(() => {
    repo.remove();
    rmSync(aside, { recursive: true, force: true, maxRetries: 10 });
  });

  // An install as the desktop app lays it out: bin/otea next to an otea folder with a package.json.
  function otherInstall(version: string): { file: string; bin: string } {
    const bin = join(aside, 'bin');
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(aside, 'otea'));
    writeFileSync(join(aside, 'otea', 'package.json'), JSON.stringify({ version }));
    const file = join(bin, process.platform === 'win32' ? 'otea.cmd' : 'otea');
    writeFileSync(file, '', { mode: 0o755 });
    return { file, bin };
  }

  async function projectFromNewerOtea(): Promise<void> {
    await cliAt(repo.dir)('init', '--local');
    const db = new DatabaseSync(databasePath(join(repo.dir, '.otea')));
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 8}`);
    db.close();
  }

  it('names the running install and the other one on the PATH when the database is newer', async () => {
    const { file, bin } = otherInstall('0.9.0');
    await projectFromNewerOtea();

    const { code, err } = await cliAt(repo.dir, { PATH: bin, PATHEXT: '.cmd' })('list');

    expect(code).not.toBe(0);
    expect(err).toContain('made by a newer Otea');
    expect(err).toContain(`Otea ${OTEA_VERSION}`);
    expect(err).toContain(THIS_INSTALL);
    expect(err).toContain(file);
    expect(err).toContain('0.9.0');
    expect(err).toContain('npm i -g @otea/cli');
  });

  it('says how to find the newer install when none other is on the PATH', async () => {
    await projectFromNewerOtea();

    const { err } = await cliAt(repo.dir, { PATH: aside })('list');

    expect(err).toContain(THIS_INSTALL);
    expect(err).toMatch(/where otea|which -a otea/);
    expect(err).toContain('npm i -g @otea/cli');
  });

  it('keeps --json one error object that carries the same hint', async () => {
    await projectFromNewerOtea();

    const { err } = await cliAt(repo.dir, { PATH: aside })('list', '--json');

    const { error } = JSON.parse(err.trim()) as { error: { message: string } };
    expect(error.message).toContain('made by a newer Otea');
    expect(error.message).toContain(THIS_INSTALL);
  });

  it('otea version says the otea on the PATH is another install', async () => {
    const { file, bin } = otherInstall('0.9.0');

    const { code, out } = await cliAt(repo.dir, { PATH: bin, PATHEXT: '.cmd' })('version');

    expect(code).toBe(0);
    expect(out).toContain(OTEA_VERSION);
    expect(out).toContain(THIS_INSTALL);
    expect(out).toContain(file);
    expect(out).toMatch(/another install/);
  });

  it('otea version gives the same facts as json', async () => {
    const { file, bin } = otherInstall('0.9.0');

    const { out } = await cliAt(repo.dir, { PATH: bin, PATHEXT: '.cmd' })('version', '--json');

    const data = JSON.parse(out) as {
      version: string;
      path: string;
      onPath: { file: string; version: string; same: boolean } | null;
    };
    expect(data.version).toBe(OTEA_VERSION);
    expect(data.path).toBe(THIS_INSTALL);
    expect(data.onPath).toEqual({ file, root: join(aside, 'otea'), version: '0.9.0', same: false });
  });

  it('otea version stays plain when no otea is on the PATH', async () => {
    const { out } = await cliAt(repo.dir, { PATH: delimiter })('version');

    expect(out).toContain(OTEA_VERSION);
    expect(out).not.toMatch(/another install/);
  });
});
