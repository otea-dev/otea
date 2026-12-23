import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { listAgents, processAlive } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { saveStartedOne, selectListenerProcesses, selectStartedOne } from '../store/queries.ts';
import { durationText, ITEM_WAIT_MS, itemWaitLimit, LONG_WAIT_MS } from './long-wait.ts';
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
const HOUR = 3_600_000;

// With no --timeout, the wait of one item on the command line is as long as the session that started
// it can be seen to live: about 12 hours when Otea verified that session and goes on verifying it, and
// as short as it was (25 min) when it cannot. It ends as soon as the session is gone.
describe('the limit of a wait for one item', () => {
  it('is 12 hours for a verified session of an agent that started the new way, on the command line, and short in every other case', () => {
    const asked = { given: undefined, channel: 'cli' as const, verified: true, startedNew: true };
    expect(LONG_WAIT_MS).toBe(12 * HOUR);
    expect(ITEM_WAIT_MS).toBe(25 * 60_000);
    expect(itemWaitLimit(asked)).toBe(LONG_WAIT_MS);
    expect(itemWaitLimit({ ...asked, verified: false })).toBe(ITEM_WAIT_MS);
    // An agent of the old text, whose --wait in the foreground has no --timeout of its own, keeps the
    // 25 minutes it had: a foreground command is never held for hours for it.
    expect(itemWaitLimit({ ...asked, startedNew: false })).toBe(ITEM_WAIT_MS);
    // Over MCP the client holds the call open: it keeps its limit, verified or not.
    expect(itemWaitLimit({ ...asked, channel: 'mcp' })).toBe(ITEM_WAIT_MS);
    // What the agent asked for is what it gets.
    expect(itemWaitLimit({ ...asked, given: 90_000 })).toBe(90_000);
    expect(itemWaitLimit({ ...asked, given: 90_000, verified: false })).toBe(90_000);
    expect(itemWaitLimit({ ...asked, given: 90_000, startedNew: false })).toBe(90_000);
  });

  it('says its time as people read it', () => {
    expect(durationText(25 * 60_000)).toBe('25m');
    expect(durationText(12 * HOUR)).toBe('12h');
    expect(durationText(90 * 60_000)).toBe('90m');
    expect(durationText(3_000)).toBe('3s');
  });
});

describe('a wait of hours, as a real process under a real session', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  let dir: string;
  let skewFile: string;
  const harnesses: Harness[] = [];

  const skew = (ms: number) => writeFileSync(skewFile, String(ms));
  // The command a harness runs: otea wait, with a clock the test moves.
  // `wrapped`: through a launcher like npx (a wrapper that is no shell), which a command's shells
  // never reach past: when the harness ends, the launcher and the wait it runs still live, and only
  // the watch of the session itself can tell.
  const waitLine = (wrapped = false) =>
    [
      process.execPath,
      ...(wrapped ? [join(dir, 'npx-cli.js'), process.execPath] : []),
      '--import',
      pathToFileURL(fileURLToPath(new URL('../../test/testing-clock.mjs', import.meta.url))).href,
      '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('./main.ts', import.meta.url)),
      'wait',
      id,
      '--as',
      'ana',
    ]
      .map((word) => `"${word}"`)
      .join(' ');
  const listener = () =>
    selectListenerProcesses(project.db).get('ana') as
      | { harness: number | null; waiter: number | null }
      | undefined;
  // The wait runs, is noted waiting for its item, and Otea noted the session it runs under.
  const waiting = async (wrapped = false) => {
    const harness = startHarness(repo.dir, [waitLine(wrapped)]);
    harnesses.push(harness);
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      30_000,
    );
    await until(() => (listener()?.harness ?? null) !== null, 30_000);
    // The session was verified in the same listing that noted it.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return harness;
  };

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
    id = createItem(
      project,
      { collection: 'Texto', title: 'Words', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: ana });
    handoffItem(project, { id, actor: ana, channel: 'cli' });
    dir = mkdtempSync(join(tmpdir(), 'otea-skew-'));
    skewFile = join(dir, 'skew');
    skew(0);
    process.env.OTEA_SKEW_FILE = skewFile;
  }, 60_000);

  // The wait looks whether its session is still there more often, in the tests of its time limit
  // only: the one of a session that dies is about how soon that is found.
  const looksOften = () => {
    process.env.OTEA_OWNER_CHECK_MS = '200';
  };

  afterEach(async () => {
    delete process.env.OTEA_OWNER_CHECK_MS;
    delete process.env.OTEA_SKEW_FILE;
    for (const harness of harnesses.splice(0)) harness.remove();
    project.db.close();
    await removeOnceReleased(repo.dir);
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const running = (harness: Harness) => harness.result(0) === undefined;
  // The agent started the new way: its first `next --claim` declared its profile (started_one).
  const startedNew = () => {
    saveStartedOne(project.db, 'ana', true);
    expect(selectStartedOne(project.db, 'ana')).toBe(true);
  };

  it('an agent of the old text, with no --timeout, keeps its 25 minutes in a session that lives', async () => {
    expect(selectStartedOne(project.db, 'ana')).toBe(false);
    looksOften();
    const harness = await waiting();
    skew(20 * 60_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(running(harness)).toBe(true);

    skew(26 * 60_000);
    await until(() => !running(harness), 30_000);

    expect(harness.result(0)?.code).toBe(13);
    expect(harness.result(0)?.err).toBe('');
  }, 120_000);

  it('does not end before its 12 hours in a session that lives, and ends at them with the command to go on', async () => {
    startedNew();
    looksOften();
    const harness = await waiting();

    // Past the 25 minutes the wait had, and well into the night: still there, still waiting.
    skew(45 * 60_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(running(harness)).toBe(true);
    skew(11 * HOUR + 58 * 60_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(running(harness)).toBe(true);
    expect(listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem).toBe(id);

    skew(12 * HOUR + 5 * 60_000);
    await until(() => !running(harness), 30_000);
    expect(harness.result(0)?.code).toBe(13);
  }, 120_000);

  // The session is the harness and nothing else ends: its launcher (a wrapper, no shell, so the
  // shells' chain stops at it) and the shell between live on, so only the watch of the session itself
  // can tell. With the harness killed straight above a shell, the chain ends the wait with no watch.
  it('ends within a minute when its session dies while the launcher and the shell above the wait live on, however much time is left', async () => {
    startedNew();
    // The launcher runs the wait and stays until it ends, as npx does; it is a wrapper by its name.
    writeFileSync(
      join(dir, 'npx-cli.js'),
      [
        "const { spawn } = require('node:child_process');",
        "const { writeFileSync } = require('node:fs');",
        `writeFileSync(${JSON.stringify(join(dir, 'launcher.pid'))}, String(process.pid));`,
        "const run = spawn(process.argv[2], process.argv.slice(3), { stdio: 'inherit' });",
        "run.on('exit', (code) => process.exit(code ?? 1));",
      ].join('\n'),
    );
    const harness = await waiting(true);
    const waiter = listener()?.waiter ?? 0;
    const launcher = Number(readFileSync(join(dir, 'launcher.pid'), 'utf8'));
    expect(waiter).toBeGreaterThan(0);
    expect(processAlive(launcher)).toBe(true);
    skew(3 * HOUR);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(processAlive(waiter)).toBe(true);

    // Only the session ends: not the launcher, not the wait, not the shell between.
    const died = Date.now();
    harness.child.kill();
    await until(() => !processAlive(waiter), 60_000);

    expect(Date.now() - died).toBeLessThan(60_000);
  }, 120_000);
});
