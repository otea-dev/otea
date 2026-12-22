import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject, type Project } from '../app/project.ts';
import {
  cliAt,
  type Harness,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// The assistant's wait is a process of hours that holds the project's database open and watches its
// folder for the commits of the others. The person's deleting the project must not be held up by it:
// it ends, says the project was deleted and how it comes back, and lets go of the folder, so the
// folder goes with the delete (on Windows an open file or a watched folder cannot be removed).
describe('the assistant’s wait, as a real process, when the project is deleted under it', () => {
  let repo: TempRepo;
  let harness: Harness | undefined;

  beforeEach(async () => {
    process.env.OTEA_FULL_LOOK_MS = '1500';
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--template', 'none');
    const declared = await cliAt(repo.dir)('profile', '--role', 'assistant', '--as', 'sol');
    expect(declared.code, declared.err).toBe(0);
  }, 60_000);

  afterEach(async () => {
    delete process.env.OTEA_FULL_LOOK_MS;
    harness?.remove();
    harness = undefined;
    await removeOnceReleased(repo.dir);
  }, 60_000);

  it('ends, says it was deleted and how it comes back, and the folder goes', async () => {
    const line = [
      process.execPath,
      '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('./main.ts', import.meta.url)),
      'wait',
      '--assistant',
      '--as',
      'sol',
    ]
      .map((word) => `"${word}"`)
      .join(' ');
    const started = startHarness(repo.dir, [line]);
    harness = started;
    const project: Project = openProject(repo.dir);
    let dataDir: string;
    try {
      dataDir = project.dataDir;
      // Waiting, with the database open and the folder watched: its beat says so, however slow the
      // computer that starts it.
      const waiting = project.db.prepare(
        "SELECT 1 AS x FROM agents WHERE name = 'sol' AND waiting_at IS NOT NULL",
      );
      await until(() => waiting.get() !== undefined, 60_000);
      expect(waiting.get(), 'the wait never started').toBeDefined();
    } finally {
      project.db.close();
    }
    const { id } = JSON.parse(
      (await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('projects', 'current', '--json')).out,
    );

    const done = await cliAt(repo.dir)('projects', 'delete', id);
    expect(done.code, done.err).toBe(0);

    await until(() => started.result(0) !== undefined, 60_000);
    const said = started.result(0);
    expect(said?.code).not.toBe(0);
    expect(said?.err).toContain('Stopped waiting');
    expect(said?.err).toContain('was deleted');
    expect(said?.err).toContain(`otea projects restore ${id}`);
    expect(said?.err).toContain('otea wait --assistant --as sol');
    // Nothing holds the folder any more: a look of the person's own finishes the delete.
    await cliAt(repo.dir)('projects', 'list');
    await until(() => !existsSync(dataDir), 30_000);
  }, 150_000);
});
