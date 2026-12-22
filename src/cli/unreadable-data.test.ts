import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { agentsShell, cliAt, startPerson, type TempRepo, tempGitRepo, until } from './testing.ts';

// The person check reads every project's data for the agents' sessions. One damaged database must
// not leave the person without the desktop app, nor without the way to be rid of that project.
describe('a project whose data cannot be read', () => {
  let here: TempRepo;
  let damaged: TempRepo;
  let id: string;
  let database: string;

  const person = (cwd: string) => cliAt(cwd);

  beforeEach(async () => {
    here = tempGitRepo();
    damaged = tempGitRepo();
    // The one worked in keeps its data in its own folder: a server started here in this process
    // holds it until the process ends, and the test home must be removable.
    for (const [repo, ...where] of [[here, '--local'], [damaged]] as const) {
      const made = await person(repo.dir)('init', ...where);
      expect(made.code, made.err).toBe(0);
    }
    const project = openProject(damaged.dir);
    id = project.identity.id;
    database = join(project.dataDir, 'otea.db');
    project.db.close();
    for (const side of ['-wal', '-shm']) rmSync(`${database}${side}`, { force: true });
    writeFileSync(database, 'not a database, whatever its name says');
  });

  afterEach(async () => {
    // Left damaged, it would stop the person check of the tests that follow.
    rmSync(join(database, '..'), { recursive: true, force: true, maxRetries: 10 });
    await here.remove();
    await damaged.remove();
  });

  it('is named, with what to do, to a command that needs the person', async () => {
    const ran = await person(here.dir)('phone', 'lan', '--open');

    expect(ran.code).toBe(7);
    expect(ran.err).toContain(database);
    expect(ran.err).toContain(`otea projects delete ${id}`);
  });

  it('can be deleted by the person', async () => {
    const ran = await person(here.dir)('projects', 'delete', id);

    expect(ran.code, ran.err).toBe(0);
  });

  it('is still not deleted by an agent', async () => {
    const agent = cliAt(here.dir, {}, undefined, undefined, undefined, undefined, false, {
      listing: agentsShell,
    });

    const ran = await agent('projects', 'delete', id);

    expect(ran.code).toBe(7);
  });

  it('does not stop the desktop app’s server', async () => {
    const serve = startPerson(here.dir, 'serve', '--port', '0', '--json', '--served-by', 'desktop');
    try {
      await until(() => serve.out().includes('url') || serve.err().includes('"error"'), 30_000);

      expect(serve.out()).toContain('http://127.0.0.1:');
    } finally {
      await serve.stop();
      // The server closes its databases after the command ends: the home is removed once it has.
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }, 60_000);
});
