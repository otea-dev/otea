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

  // Leaves the project of `dir` with a data file nothing can read.
  const damage = (dir: string) => {
    const project = openProject(dir);
    const file = join(project.dataDir, 'otea.db');
    project.db.close();
    for (const side of ['-wal', '-shm']) rmSync(`${file}${side}`, { force: true });
    writeFileSync(file, 'not a database, whatever its name says');
    return { id: project.identity.id, file };
  };

  beforeEach(async () => {
    here = tempGitRepo();
    damaged = tempGitRepo();
    // The one worked in keeps its data in its own folder: a server started here in this process
    // holds it until the process ends, and the test home must be removable.
    for (const [repo, ...where] of [[here, '--local'], [damaged]] as const) {
      const made = await person(repo.dir)('init', ...where);
      expect(made.code, made.err).toBe(0);
    }
    ({ id, file: database } = damage(damaged.dir));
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

  it('can be deleted when another cannot be read either, and then the other', async () => {
    const second = tempGitRepo();
    let file = '';
    try {
      const made = await person(second.dir)('init');
      expect(made.code, made.err).toBe(0);
      const other = damage(second.dir);
      file = other.file;

      for (const each of [id, other.id]) {
        const ran = await person(here.dir)('projects', 'delete', each);
        expect(ran.code, ran.err).toBe(0);
      }
    } finally {
      if (file) rmSync(join(file, '..'), { recursive: true, force: true, maxRetries: 10 });
      await second.remove();
    }
  });

  it('still stops the deleting of a project that can be read', async () => {
    const second = tempGitRepo();
    try {
      expect((await person(second.dir)('init')).code).toBe(0);
      const project = openProject(second.dir);
      const healthy = project.identity.id;
      project.db.close();

      const ran = await person(here.dir)('projects', 'delete', healthy);

      expect(ran.code).toBe(7);
      expect(ran.err).toContain(database);
    } finally {
      await second.remove();
    }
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
