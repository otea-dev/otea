import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setAssistantAgentsMax } from '../app/assistant-agents.ts';
import { listItems } from '../app/items.ts';
import { pendingOf } from '../app/pending.ts';
import { listAgents, processAlive } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { countsOf } from '../server/projects.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  type Harness,
  oteaLine,
  presetCollection,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// D-448242 (real-n2 round 3): Your turn «On the way» and Talk's History said an agent «is on it» and
// «working» when its harness was gone and the lease still ran, with Stuck at 0. An item is being
// worked by X only while X's session is alive, as the CLI already judges it (another agent's claim
// takes the lease over once it ended): the lease stays, what is shown and counted does not lie. These
// run the worker as a real process and end it the way a crash does.
describe('an item whose holder’s session ended', () => {
  let repo: TempRepo;
  let otea: Cli;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init');
    declareProfiles(repo.dir, 'ana', 'bea');
    presetCollection(repo.dir, 'tasks');
    await otea('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    await removeOnceReleased(repo.dir);
  }, 30_000);

  const lookAt = <T>(read: (project: ReturnType<typeof openProject>) => T): T | undefined => {
    try {
      const project = openProject(repo.dir);
      try {
        return read(project);
      } finally {
        project.db.close();
      }
    } catch {
      return undefined;
    }
  };
  const itemNow = () => lookAt((project) => listItems(project).find(({ id }) => id === 'TASKS-1'));
  const stuckNow = () =>
    lookAt((project) =>
      pendingOf(project).entries.filter(({ kind, ref }) => kind === 'stuck' && ref === 'TASKS-1'),
    ) ?? [];

  // `ana` takes the item and waits for more, under a harness: the way a worker session runs.
  const workerOnIt = async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('claim', 'TASKS-1', '--as', 'ana'),
      oteaLine('wait', '--turn', 'agent', '--unclaimed', '--as', 'ana', '--timeout', '10m'),
    ]);
    harnesses.push(harness);
    await until(() => itemNow()?.lease?.holder === 'ana', 30_000);
    // Its wait notes the harness it runs under once it has read the process table: what the test
    // kills next is that session, so it goes on only when it is noted, and then the 8 s it always
    // had (the wait settles after noting it: the version without them failed twice on Linux, the
    // session never reading as ended, so a fixed time stays as the floor and the note is the ceiling
    // on a loaded runner's slow table).
    await until(
      () =>
        lookAt((project) => selectListenerProcesses(project.db).get('ana')?.harness) ===
        harness.child.pid,
      90_000,
    );
    await new Promise((resolve) => setTimeout(resolve, 8_000));
    return harness;
  };

  // Ends the session the way a crash does, and goes on once it has ended: the harness reaped. A
  // process not yet reaped is told from a live one by asking the system, which may give no answer
  // on a loaded machine, so two reads taken before then need not agree.
  const crash = async (harness: Harness) => {
    harness.child.kill();
    await until(() => harness.child.exitCode !== null || harness.child.signalCode !== null, 30_000);
    await until(() => itemNow()?.expiredLease?.gone === true, 30_000);
  };

  it('is on it while the session runs, and nobody’s once the harness is killed, with Stuck counting it at once', async () => {
    const harness = await workerOnIt();
    expect(itemNow()?.lease?.holder).toBe('ana');
    expect(itemNow()?.expiredLease).toBeUndefined();
    expect(stuckNow()).toHaveLength(0);

    await crash(harness);

    const item = itemNow();
    // Nobody is on it: no lease shown, the hold marked as gone, since when the holder was last there.
    expect(item?.lease).toBeNull();
    expect(item?.expiredLease).toMatchObject({ holder: 'ana', gone: true });
    expect(Date.parse(item?.expiredLease?.expiresAt ?? '')).toBeLessThanOrEqual(Date.now());
    // The one rule counts it, from every place: stuck, and waiting for the person.
    expect(waitsForPerson(item as NonNullable<typeof item>, Date.now())).toBe(true);
    expect(stuckNow()).toHaveLength(1);
    expect(lookAt((project) => countsOf(project).waiting.map(({ id }) => id))).toContain('TASKS-1');
    // The lease itself is kept: it still holds the item for its holder, and another agent's claim
    // takes it over (the CLI's own judgement of the same session).
    const claim = await otea('claim', 'TASKS-1', '--as', 'bea');
    expect(claim.code).toBe(0);
  }, 120_000);

  // One judgement for «is anybody there»: what the item says of its holder and what the desk says of
  // the agents. A wait the harness killed (a command's time limit) leaves its process noted, and the
  // desk said «ana is doing it. No agent connected» once ana was quiet for a few minutes.
  it('keeps its holder among the agents while the item says it works, after its wait was killed', async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('wait', '--turn', 'agent', '--as', 'ana', '--timeout', '10m', '--collection', 'x'),
      oteaLine('claim', 'TASKS-1', '--as', 'ana'),
    ]);
    harnesses.push(harness);
    presetCollection(repo.dir, 'x');
    // Another item waits on the board, and the person lets one agent work at a time.
    await otea('create', '--collection', 'tasks', '--title', 'Second', '--description', 'D');
    lookAt((project) => setAssistantAgentsMax(project, 1));
    const waiter = () =>
      lookAt((project) => selectListenerProcesses(project.db).get('ana'))?.waiter ?? null;
    await until(() => waiter() !== null, 90_000);
    // Only the wait, by the id Otea noted for it: the session that ran it lives on.
    // Past the precision of a sighting (30 s), so the claim that follows is a later sign than the
    // wait's last beat, as the one of a wait that ran to a time limit is.
    await new Promise((resolve) => setTimeout(resolve, 35_000));
    process.kill(waiter() as number);
    await until(() => itemNow()?.lease?.holder === 'ana', 90_000);

    // Quiet for longer than a listening window, inside the lease.
    const later = () => new Date(Date.now() + 4 * 60_000).toISOString();
    const item = lookAt((project) => listItems(project, {}, later).find((i) => i.id === 'TASKS-1'));
    expect(item?.lease?.holder).toBe('ana');
    expect(item?.expiredLease).toBeUndefined();
    const ana = lookAt((project) => listAgents(project.db, later).find((a) => a.name === 'ana'));
    expect(ana?.status).toBe('working');
    // Every reader of «is it there» says the same: the board has its worker, the maximum holds, and
    // nobody takes the item it is on.
    const entries = lookAt((project) => pendingOf(project, later).entries) ?? [];
    expect(entries.filter(({ kind }) => kind === 'worker')).toEqual([]);
    for (const id of ['TASKS-2', 'TASKS-1']) {
      const claim = await otea('claim', id, '--as', 'bea');
      expect(claim.code, `bea claims ${id}`).not.toBe(0);
    }
    expect(itemNow()?.lease?.holder).toBe('ana');
  }, 150_000);

  it('is no stuck item while another agent waits to take it: back in the queue, and said so', async () => {
    const harness = await workerOnIt();
    const other = startHarness(repo.dir, [
      oteaLine('wait', '--turn', 'agent', '--unclaimed', '--as', 'bea', '--timeout', '10m'),
    ]);
    harnesses.push(other);
    await until(() => other.child.pid !== undefined && processAlive(other.child.pid), 10_000);
    // Its wait is what makes the item «back in the queue»: the test goes on once the desk reads it
    // waiting, not after a fixed time (a wait takes seconds to start on a loaded runner, and CI
    // failed here for lack of it: no `connected` on the lease).
    await until(
      () =>
        lookAt((project) =>
          listAgents(project.db).some(({ name, waiting }) => name === 'bea' && waiting),
        ) === true,
      60_000,
    );

    await crash(harness);

    const item = itemNow();
    expect(item?.lease).toBeNull();
    expect(item?.expiredLease).toMatchObject({ holder: 'ana', gone: true, connected: true });
    expect(waitsForPerson(item as NonNullable<typeof item>, Date.now())).toBe(false);
    expect(stuckNow()).toHaveLength(0);
  }, 120_000);
});
