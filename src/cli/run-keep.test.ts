import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { listAgents, noteHarness } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { setProjectLanguage } from '../app/project-language.ts';
import { setTurns } from '../app/turns.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { stateOf } from '../core/board/engine.ts';
import { clearLease, findItem, updateItemState } from '../store/queries.ts';
import { STARTED_BY } from './started-by.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo, until } from './testing.ts';

// An agent inside `otea run` (waiting for its turn, or its command running) makes no otea call for
// as long as that takes. What it holds stays its own, for the session proven to be the caller's.

// Stays until the file it is given exists.
const STAYS = `
const { existsSync } = require('node:fs');
const timer = setInterval(() => { if (existsSync(process.argv[2])) clearInterval(timer); }, 20);
`;

const MINUTE = 60_000;

// The processes above `otea run`, in this test: the shell that started it is the agent's harness.
const callersOwn = async () => ({
  complete: true,
  rows: [
    { pid: process.pid, parent: STARTED_BY, name: 'node' },
    { pid: STARTED_BY, parent: 0, name: 'claude' },
  ],
});

describe('what the agent in otea run holds', () => {
  let repo: TempRepo;
  let dir: string;
  let person: Cli;
  let item: string;
  let go: string;
  let running: Promise<unknown> | undefined;

  const look = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const lease = () => look((project) => findItem(project.db, item)?.lease ?? null);
  const agentSeen = () =>
    look((project) => listAgents(project.db).find(({ name }) => name === 'quill'));

  // The lease has a minute left and the agent's last otea command was 40 minutes ago.
  function longBusy() {
    const soon = new Date(Date.now() + MINUTE).toISOString();
    const long = new Date(Date.now() - 40 * MINUTE).toISOString();
    look((project) => {
      project.db.prepare('UPDATE items SET lease_expires_at = ? WHERE id = ?').run(soon, item);
      project.db
        .prepare('UPDATE agents SET last_seen = ?, acted_at = ? WHERE name = ?')
        .run(long, long, 'quill');
    });
    return { soon, long };
  }

  const renewed = () => Date.parse(lease()?.expiresAt ?? '') - Date.now() > 10 * MINUTE;

  // `otea run` in this process, so that its listing of processes and its beat are the test's.
  function run(listing: typeof callersOwn, ...names: string[]) {
    const turns = {
      ...systemTurns(),
      computer: () => ({ cores: 8, ramGb: 16 }),
      load: async () => ({ cpuBusy: 0, ramFreeGb: 16 }),
      committable: async () => undefined,
      keepMs: 30,
    };
    const { OTEA_AGENT: _agent, OTEA_TURN: _turn, ...env } = process.env;
    const cli = cliAt(
      repo.dir,
      env as Record<string, string>,
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      { listing, turns },
    );
    const done = cli('run', ...names, '--', process.execPath, join(dir, 'stays.cjs'), go);
    running = done;
    return done;
  }

  const finish = async () => {
    writeFileSync(go, '');
    await running;
  };

  // Long enough for several beats of 30 ms and the listing.
  const someBeats = () => new Promise((resolve) => setTimeout(resolve, 600));

  beforeEach(async () => {
    repo = tempGitRepo();
    dir = mkdtempSync(join(tmpdir(), 'otea-run-keep-'));
    writeFileSync(join(dir, 'stays.cjs'), STAYS);
    go = join(dir, 'go');
    person = cliAt(repo.dir);
    await person('init', '--local', '--template', 'none');
    look((project) => setProjectLanguage(project, 'en'));
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill', 'sol');
    const agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const made = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'What I want=two',
      '--json',
    );
    expect(made.code, made.err).toBe(0);
    item = JSON.parse(made.out).id as string;
    look((project) => {
      const step = liveBoardOf(project, 'Cambios')?.def.steps.find(({ doer }) => doer === 'any');
      if (!step) throw new Error('no step for an agent');
      updateItemState(
        project.db,
        item,
        stateOf({ step: step.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    });
    // The session noted for the name, as its claim notes it: noted first, so the claim does not
    // look for the real processes above this test.
    look((project) => noteHarness(project.db, 'quill', STARTED_BY, undefined, true));
    const claimed = await agent('claim', item);
    expect(claimed.code, claimed.err).toBe(0);
    setTurns(process.env, { enabled: true });
  }, 120_000);

  afterEach(async () => {
    if (!existsSync(go)) await finish();
    setTurns(process.env, { enabled: false });
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    repo.remove();
  });

  it('stays its own while the command runs, with no sign of the agent claimed', async () => {
    const { long } = longBusy();
    const before = agentSeen();
    run(callersOwn, '--as', 'quill');
    await until(renewed, 10_000);

    const other = cliAt(repo.dir, { OTEA_AGENT: 'sol' });
    expect((await other('claim', item)).code).not.toBe(0);
    expect(lease()?.holder).toBe('quill');
    const after = agentSeen();
    // Nothing says the agent did something, waits or listens: its silence counts on.
    expect(after?.lastSeen).toBe(long);
    expect(after?.actedAt).toBe(long);
    expect(after?.waiting).toBe(false);
    expect(after?.listening).toBe(before?.listening);
    await finish();
  }, 60_000);

  it('does not take back an item the person freed meanwhile', async () => {
    longBusy();
    run(callersOwn, '--as', 'quill');
    await until(renewed, 10_000);
    // As the desk's «Liberar» leaves it.
    look((project) => clearLease(project.db, item));
    await someBeats();
    expect(lease()).toBeNull();
    await finish();
  }, 60_000);

  it.each([
    ['of a session that is not the one noted for the name', ['--as', 'quill'], true, true],
    ['with no name', [], true, false],
    ['with turns off', ['--as', 'quill'], false, false],
  ])(
    'renews nothing for a command %s',
    async (_what, names, enabled, another) => {
      setTurns(process.env, { enabled });
      // Another process that runs, not above the command, is the one noted for the name.
      if (another) {
        look((project) =>
          project.db
            .prepare('UPDATE agents SET listening_harness = ? WHERE name = ?')
            .run(process.pid, 'quill'),
        );
      }
      const { soon } = longBusy();
      run(callersOwn, ...names);
      await someBeats();
      expect(lease()?.expiresAt).toBe(soon);
      await finish();
    },
    60_000,
  );
});
