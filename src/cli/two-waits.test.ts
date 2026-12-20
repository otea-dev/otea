import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { listAgents } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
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

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };

// An agent has one wait at a time: its row says what it waits for, and two waits under one name
// would overwrite each other (an item and a board, or two items), so the desk and the assistant would
// read what is not true. The newer wait ends the older and says so; the row is the newer's.
describe('two waits of one agent at once', () => {
  let repo: TempRepo;
  let project: Project;
  let first: string;
  let second: string;
  const harnesses: Harness[] = [];

  const main = fileURLToPath(new URL('./main.ts', import.meta.url));
  const line = (...argv: string[]) =>
    [process.execPath, '--disable-warning=ExperimentalWarning', main, ...argv, '--as', 'ana']
      .map((word) => `"${word}"`)
      .join(' ');
  const row = () => listAgents(project.db).find(({ name }) => name === 'ana');
  const start = (...argv: string[]) => {
    const harness = startHarness(repo.dir, [line(...argv)]);
    harnesses.push(harness);
    return harness;
  };
  const running = (harness: Harness) => harness.result(0) === undefined;

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'ana');
    project = openProject(repo.dir);
    const def = creatures();
    def.name = 'Texto';
    def.steps = [step('sdo', 'Hacer')];
    def.form = [{ ref: 'fdesc', required: true }];
    publishAs(project, def, 'btex');
    const made = (title: string) => {
      const { id } = createItem(
        project,
        { collection: 'Texto', title, fields: { fdesc: 'x' }, actor: you },
        undefined,
      );
      claimItem(project, { id, actor: ana });
      handoffItem(project, { id, actor: ana, channel: 'cli' });
      return id;
    };
    first = made('First');
    second = made('Second');
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    project.db.close();
    await removeOnceReleased(repo.dir);
  }, 60_000);

  it('a wait for an item started while another for an item runs ends the older, saying so, and the row is the newer’s', async () => {
    const older = start('wait', first);
    await until(() => row()?.waitsItem === first, 30_000);

    const newer = start('wait', second);
    await until(() => !running(older), 30_000);

    const said = older.result(0);
    expect(said?.code).not.toBe(0);
    expect(said?.err).toContain('another wait of yours');
    expect(said?.err).toContain('otea wait');
    expect(row()?.waitsItem).toBe(second);
    expect(running(newer)).toBe(true);
    // The row stays the newer's: the older never wrote it again on its way out.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(row()?.waitsItem).toBe(second);
  }, 120_000);

  it('a wait for a board started while a wait for an item runs ends it, and the row says the board, never the item', async () => {
    const older = start('wait', first);
    await until(() => row()?.waitsItem === first, 30_000);

    const newer = start('wait', '--turn', 'agent', '--collection', 'Texto', '--unclaimed');
    await until(() => !running(older), 30_000);

    expect(older.result(0)?.err).toContain('another wait of yours');
    await until(() => row()?.waitsItem === null && running(newer), 30_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(row()?.waitsItem).toBeNull();
    expect(running(newer)).toBe(true);
  }, 120_000);

  // A newer wait that was killed leaves its process id on the row, and the system may hand that id to
  // any program: what runs under it and never beat is no wait, and ends nothing.
  it('a wait goes on when the row names a process that is no wait of Otea', async () => {
    const wait = start('wait', first);
    await until(() => row()?.waitsItem === first, 30_000);
    const stranger = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      await until(() => stranger.pid !== undefined, 5000);
      project.db
        .prepare('UPDATE agents SET listening_waiter = ? WHERE name = ?')
        .run(stranger.pid as number, 'ana');
      await new Promise((resolve) => setTimeout(resolve, 4000));
      expect(wait.result(0)).toBeUndefined();
    } finally {
      stranger.kill();
    }
  }, 120_000);
});
