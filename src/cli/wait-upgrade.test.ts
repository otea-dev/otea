import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem, sendBackItem } from '../app/next.ts';
import { listAgents } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { saveStartedOne } from '../store/queries.ts';
import {
  cliAt,
  declareProfiles,
  type Harness,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// The checkout these sources live in: a copy of them under `.otea/` still finds its node_modules.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };

// A wait of hours outlives what happens to the project under it: Otea upgraded and the database
// migrated by a newer one, the person's deleting the project, a lock another process holds. It ends
// only when it must, with what is true and the command to go on, never with a raw database message,
// never silent, and a project deleted is not held open for hours by the wait that reads it.
describe('a wait of hours, as a real process, when the project changes under it', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  let harness: Harness | undefined;

  beforeEach(async () => {
    process.env.OTEA_FULL_LOOK_MS = '1500';
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--template', 'none');
    declareProfiles(repo.dir, 'ana');
    project = openProject(repo.dir);
    const def = creatures();
    def.name = 'Texto';
    def.steps = [step('sdo', 'Hacer')];
    def.form = [{ ref: 'fdesc', required: true }];
    publishAs(project, def, 'btex');
    id = createItem(
      project,
      { collection: 'Texto', title: 'Words', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: ana });
    handoffItem(project, { id, actor: ana, channel: 'cli' });
    saveStartedOne(project.db, 'ana', true);
  }, 60_000);

  afterEach(async () => {
    delete process.env.OTEA_FULL_LOOK_MS;
    harness?.remove();
    harness = undefined;
    try {
      project.db.close();
    } catch {
      // Closed by the test.
    }
    await removeOnceReleased(repo.dir);
  }, 60_000);

  const waiting = async () => {
    const line = [
      process.execPath,
      '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('./main.ts', import.meta.url)),
      'wait',
      id,
      '--as',
      'ana',
    ]
      .map((word) => `"${word}"`)
      .join(' ');
    const started = startHarness(repo.dir, [line]);
    harness = started;
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      30_000,
    );
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return started;
  };
  const ended = (started: Harness) => started.result(0);
  const rewrite = (sql: string) => {
    const db = new DatabaseSync(project.db.location() ?? '');
    try {
      // The wait and the test read the same file: a change of the schema takes its turn.
      db.exec('PRAGMA busy_timeout = 15000');
      db.exec(sql);
    } finally {
      db.close();
    }
  };

  it('the project deleted: it ends, says it was deleted and how it comes back, and lets go of the folder', async () => {
    const started = await waiting();
    const { id: projectId } = JSON.parse(
      (await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('projects', 'current', '--json')).out,
    );

    const deleted = await cliAt(repo.dir)('projects', 'delete', projectId);
    expect(deleted.code, deleted.err).toBe(0);
    await until(() => ended(started) !== undefined, 60_000);

    const said = ended(started);
    expect(said?.code).not.toBe(0);
    expect(said?.err).toContain('Stopped waiting');
    expect(said?.err).toContain('was deleted');
    expect(said?.err).toContain(`otea projects restore ${projectId}`);
    expect(said?.err).toContain('do not run otea init');
    expect(said?.err).toContain(`otea wait ${id} --as ana`);
    expect(said?.err).not.toMatch(/at .*\.ts:\d+/);
  }, 150_000);

  it('a newer Otea migrated the database: it ends saying so, with the command to wait again, not a column name', async () => {
    const started = await waiting();

    // What a newer version does: changes the tables and counts one more migration, in one
    // transaction, so the wait never sees one without the other.
    rewrite(`BEGIN IMMEDIATE;
      ALTER TABLE events RENAME COLUMN item_id TO subject;
      PRAGMA user_version = 9999;
      COMMIT;`);
    await until(() => ended(started) !== undefined, 60_000);

    const said = ended(started);
    expect(said?.code).not.toBe(0);
    expect(said?.err).toContain('Stopped waiting');
    expect(said?.err).toContain('newer Otea');
    expect(said?.err).toContain(`otea wait ${id} --as ana`);
    expect(said?.err).not.toContain('no such column');
  }, 150_000);

  it('a database it cannot read for any other reason: it ends saying that, with the command to wait again', async () => {
    const started = await waiting();

    rewrite('ALTER TABLE events RENAME COLUMN item_id TO subject');
    await until(() => ended(started) !== undefined, 60_000);

    const said = ended(started);
    expect(said?.code).not.toBe(0);
    expect(said?.err).toContain('Stopped waiting');
    expect(said?.err).toContain('could not read');
    expect(said?.err).toContain(`otea wait ${id} --as ana`);
  }, 150_000);

  // Upgrading Otea replaces its files under the wait: a process that loaded its code at the start goes
  // on, and what the person does meanwhile still wakes it. (A copy of the sources runs the wait, and
  // is taken away under it.)
  it('the files of Otea replaced under it: it goes on and still hears the person', async () => {
    const copy = join(ROOT, '.otea', `upgrade-copy-${process.pid}`);
    try {
      cpSync(join(ROOT, 'src'), join(copy, 'src'), { recursive: true });
      cpSync(join(ROOT, 'package.json'), join(copy, 'package.json'));
      const line = [
        process.execPath,
        '--disable-warning=ExperimentalWarning',
        join(copy, 'src', 'cli', 'main.ts'),
        'wait',
        id,
        '--as',
        'ana',
      ]
        .map((word) => `"${word}"`)
        .join(' ');
      const started = startHarness(repo.dir, [line]);
      harness = started;
      await until(
        () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
        60_000,
      );
      await new Promise((resolve) => setTimeout(resolve, 2500));

      rmSync(join(copy, 'src'), { recursive: true, force: true });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      expect(ended(started)).toBeUndefined();
      const sent = Date.now();
      sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'make it blue' });
      await until(() => ended(started) !== undefined, 30_000);

      // Heard within about two seconds, with its look once a minute: an answer is a write on the item.
      expect(Date.now() - sent).toBeLessThan(4000);
      expect(ended(started)?.code).toBe(0);
      expect(ended(started)?.err).toBe('');
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }, 150_000);

  it('a lock another process holds for a while is no end: it goes on waiting', async () => {
    const started = await waiting();
    const db = new DatabaseSync(project.db.location() ?? '');
    try {
      db.exec('BEGIN EXCLUSIVE');
      await new Promise((resolve) => setTimeout(resolve, 12_000));
      expect(ended(started)).toBeUndefined();
    } finally {
      db.exec('COMMIT');
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 4000));
    expect(ended(started)).toBeUndefined();
  }, 150_000);
});
