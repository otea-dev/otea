import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listeningWorkers } from '../app/board-workers.ts';
import { createItem, getItem, systemClock } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { approveItem, dropItem, handoffItem, sendBackItem } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { listAgents, waitBeat } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { answerQuestion } from '../app/questions.ts';
import { publishAs } from '../app/testing.ts';
import { wakeScan } from '../app/wake-hearing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { findWatch } from '../store/answer-watch.ts';
import { selectEvents } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  spawnCli,
  startCli,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };
const bea = { kind: 'agent' as const, name: 'bea' };

// Two boards: Motor, a step the person reviews and then a step an agent lands; Texto, one step the
// person reviews and nothing after it (an approval closes the item, with no land step to hear it).
const motor = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};
const texto = () => {
  const def = creatures();
  def.name = 'Texto';
  def.steps = [step('sdo', 'Hacer')];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// The lines Otea itself says: what is quoted from the person is theirs, and not counted.
const oteaLines = (out: string) =>
  out
    .trim()
    .split('\n')
    .filter((line) => !line.startsWith('  ') && !line.startsWith('They said: '));

describe('otea wait <id>: one item, nothing else', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  let anaCli: Cli;

  const make = (collection: string, title = 'Camera') =>
    createItem(project, { collection, title, fields: { fdesc: 'x' }, actor: you }, undefined).id;
  // The agent took the item and handed it in: it waits for the person's review.
  const handedIn = (item: string) => {
    claimItem(project, { id: item, actor: ana });
    handoffItem(project, { id: item, actor: ana, channel: 'cli' });
  };
  // The wait is running, and noted as a wait for that item, when this returns.
  const waitsFor = async (item: string) => {
    const running = anaCli('wait', item, '--timeout', '60');
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === item,
      20_000,
    );
    return { running };
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'sol', 'ana', 'bea');
    await cliAt(repo.dir)('profile', '--role', 'assistant', '--as', 'sol');
    anaCli = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
    project = openProject(repo.dir);
    publishAs(project, motor(), 'bmot');
    publishAs(project, texto(), 'btex');
    id = make('Motor');
    handedIn(id);
  });

  afterEach(async () => {
    project.db.close();
    await repo.remove();
  });

  it('ends when the person sends it back: their words, the item held again, the command to go on', async () => {
    const { running } = await waitsFor(id);
    // Nothing else of the project's moves it: a second item on the board is no wake.
    make('Motor', 'Another');
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'make it blue\nand round' });

    const done = await running;

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`${id} was sent back by the person for round 2. You hold it again`);
    expect(done.out).toContain('They said: "make it blue\n  and round"');
    expect(done.out).toContain(`otea handoff ${id} --note`);
    expect(done.out).toContain('what you left out>" --as ana');
    expect(oteaLines(done.out).length).toBeLessThanOrEqual(6);
    expect(getItem(project, id).lease?.holder).toBe('ana');
  }, 60_000);

  it('does not end for other work: it waits for its item alone, and says it was no listener of the board', async () => {
    const running = anaCli('wait', id, '--timeout', '3');
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      20_000,
    );
    // Free work on its own board, which `wait --turn agent --unclaimed` would wake for at once.
    make('Motor', 'Another');
    const agent = listAgents(project.db).find(({ name }) => name === 'ana');
    expect(agent?.waitsOn).toBeNull();

    const done = await running;

    expect(done.code).toBe(13);
    expect(done.out).toContain(`Still waiting for the person on ${id} (3s)`);
    expect(done.out).toContain(`otea wait ${id} --as ana again`);
  }, 30_000);

  it('hears an approval on a board with no land step: the item is Done and its agent is told', async () => {
    const other = make('Texto', 'Words');
    handedIn(other);
    const { running } = await waitsFor(other);

    approveItem(project, { id: other, actor: you, channel: 'ui' });
    const done = await running;

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`${other} was approved by the person: it is Done.`);
    // A generalist (its next named no board) is told the unscoped next; a worker of one board, its own.
    expect(done.out).toContain('Then: otea next --claim --as ana');
    expect(getItem(project, other).lease).toBeNull();
  }, 60_000);

  it('hears an approval that leads to a step of its own: it holds it and says so', async () => {
    const { running } = await waitsFor(id);

    approveItem(project, { id, actor: you, channel: 'ui' });
    const done = await running;

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`${id} was approved by the person`);
    expect(done.out).toContain('Landing it is yours: you hold it.');
    expect(done.out).toContain('otea next --brief --as ana');
    expect(getItem(project, id).lease?.holder).toBe('ana');
  }, 60_000);

  it('hears a drop, with the person’s reason', async () => {
    const { running } = await waitsFor(id);

    dropItem(project, { id, actor: you, channel: 'ui', reason: 'no longer needed' });
    const done = await running;

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`${id} was dropped by the person: "no longer needed"`);
  }, 60_000);

  it('says at once that another agent has the item, and never writes on it', async () => {
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'again' });
    claimItem(project, { id, actor: bea });

    const done = await anaCli('wait', id, '--timeout', '30');

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`${id} is held by bea now: it is no longer yours.`);
    expect(getItem(project, id).lease?.holder).toBe('bea');
  }, 30_000);

  it('two agents waiting for one item: the one that holds it again is the only one that does', async () => {
    const beaCli = cliAt(repo.dir, { OTEA_AGENT: 'bea' });
    const first = anaCli('wait', id, '--timeout', '60');
    const second = beaCli('wait', id, '--timeout', '60');
    await until(() => {
      const agents = listAgents(project.db);
      return (
        agents.find(({ name }) => name === 'ana')?.waitsItem === id &&
        agents.find(({ name }) => name === 'bea')?.waitsItem === id
      );
    }, 20_000);

    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'again, please' });
    const [one, two] = await Promise.all([first, second]);

    // Both ended with their say; exactly one of them holds the item, and the other is told who.
    const holder = getItem(project, id).lease?.holder;
    expect(['ana', 'bea']).toContain(holder);
    const [holds, other] = holder === 'ana' ? [one, two] : [two, one];
    expect(holds.code, holds.err).toBe(0);
    expect(other.code, other.err).toBe(0);
    expect(holds.out).toContain('You hold it again');
    expect(holds.out).toContain('They said: "again, please"');
    expect(other.out).toContain(`${id} is held by ${holder} now: it is no longer yours.`);
    expect(other.out).not.toContain('You hold it again');
    // The one that lost wrote nothing on it: the item's last claim is the winner's alone.
    const claims = selectEvents(project.db, id).filter(({ type }) => type === 'claimed');
    expect(claims.at(-1)?.actor.name).toBe(holder);
    expect(claims.filter(({ id: event }) => event > (claims.at(-2)?.id ?? 0))).toHaveLength(1);
  }, 60_000);

  it('a start is one command: next --claim declares the profile and takes the item', async () => {
    const free = make('Motor', 'Free');
    const cleo = cliAt(repo.dir, { OTEA_AGENT: 'cleo' });

    const done = await cleo(
      'next',
      '--collection',
      'Motor',
      '--claim',
      '--model',
      'claude-sonnet-5-5',
      '--effort',
      'medium',
      '--harness',
      'claude-code',
    );

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(free);
    expect(getItem(project, free).lease?.holder).toBe('cleo');
    const profile = listAgents(project.db).find(({ name }) => name === 'cleo')?.profile;
    expect(profile).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium' });
  }, 30_000);

  it('handoff --wait hands in and waits in the same command, and says what happened after', async () => {
    const third = make('Motor', 'Third');
    claimItem(project, { id: third, actor: ana });
    const running = anaCli('handoff', third, '--note', 'done', '--wait', '--timeout', '60');
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === third,
      20_000,
    );
    expect(getItem(project, third).state).toBe('sdo__review');

    sendBackItem(project, { id: third, actor: you, channel: 'ui', reason: 'add a test' });
    const done = await running;

    expect(done.code, done.err).toBe(0);
    const lines = done.out.trim().split('\n');
    expect(lines[0]).toBe(`Handed off. ${third} waits for the person to review Hacer.`);
    expect(done.out).toContain(`${third} was sent back by the person for round 2.`);
    expect(done.out).toContain('They said: "add a test"');
    // No «wait again» of a plain handoff: the wait already ran.
    expect(done.out).not.toContain('otea wait --turn agent');
    expect(getItem(project, third).lease?.holder).toBe('ana');
  }, 60_000);

  it('handoff --wait does not wait when the handoff leaves nothing for the person to review', async () => {
    const other = make('Motor', 'Last');
    claimItem(project, { id: other, actor: ana });
    handoffItem(project, { id: other, actor: ana, channel: 'cli' });
    approveItem(project, { id: other, actor: you, channel: 'ui' });
    claimItem(project, { id: other, actor: ana });

    // The land step has no review: the handoff closes the item, and the command ends with it.
    const done = await anaCli('handoff', other, '--note', 'landed', '--wait', '--timeout', '30');

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`Handed off. ${other} is Done.`);
    expect(done.out).not.toContain('Still waiting');
  }, 60_000);

  // The assistant's wake while an agent is in `wait <id>`: that wait hears its item and no other, so
  // approving the item leaves nothing to launch, and approving another item of the same board does.
  it('the assistant counts a wait for one item as hearing that item and no other', () => {
    const second = make('Motor', 'Second');
    handedIn(second);
    // ana's wait is running (one beat of it, as the command makes) for the first item.
    waitBeat(
      project.db,
      { agent: 'ana', channel: 'cli' },
      undefined,
      true,
      undefined,
      'agent',
      id,
    ).run();
    approveItem(project, { id, actor: you, channel: 'ui' });
    approveItem(project, { id: second, actor: you, channel: 'ui' });

    const scan = wakeScan(
      project,
      listAgents(project.db),
      systemClock,
      (item) => item.id,
      new Map(),
    );

    expect(scan.held.get(id)).toBe(`ana waits for ${id}`);
    expect([...scan.unheard.keys()]).toEqual([second]);
    expect(scan.unheard.get(second)?.unclaimedBy).toBeUndefined();
    // And it is no listener of the board: nobody listens for new work there.
    const agent = listAgents(project.db).find(({ name }) => name === 'ana');
    expect(agent?.waitsItem).toBe(id);
    expect(listeningWorkers(listAgents(project.db), 'Motor')).toEqual([]);
  });
});

describe('a question waits in the same command', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  let anaCli: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'sol', 'ana');
    await cliAt(repo.dir)('profile', '--role', 'assistant', '--as', 'sol');
    anaCli = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
    project = openProject(repo.dir);
    publishAs(project, motor(), 'bmot');
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: ana });
  });

  afterEach(async () => {
    project.db.close();
    await repo.remove();
  });

  it('ask --wait returns the answer, which counts as read by its asker', async () => {
    const running = anaCli(
      'ask',
      id,
      'Blue or red?',
      '--option',
      'Blue',
      '--option',
      'Red',
      '--wait',
      '--timeout',
      '60',
    );
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      20_000,
    );

    answerQuestion(project, { id, actor: you, channel: 'ui', option: 2 });
    const done = await running;

    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`Asked the person on ${id}`);
    expect(done.out).toContain(`${id}: the person answered your question.`);
    expect(done.out).toContain('The person chose option 2: "Red"');
    expect(oteaLines(done.out).length).toBeLessThanOrEqual(7);
    // The answer was delivered by that wait: the item is its asker's for the long time.
    expect(findWatch(project.db, id, 1)?.deliveredAt).not.toBeNull();
    expect(getItem(project, id).lease?.holder).toBe('ana');
  }, 60_000);

  it('ask --wait times out with the exact command to wait again, and exit code 13', async () => {
    const done = await anaCli(
      'ask',
      id,
      'Blue or red?',
      '--option',
      'Blue',
      '--option',
      'Red',
      '--wait',
      '--timeout',
      '1',
    );

    expect(done.code).toBe(13);
    expect(done.out).toContain(`Asked the person on ${id}`);
    expect(done.out).toContain(`Still waiting for the person on ${id} (1s). This is no failure`);
    expect(done.out).toContain(`otea wait ${id} --as ana again`);
  }, 30_000);

  it('a wait killed half way loses nothing: the next one hears what happened meanwhile', async () => {
    handoffItem(project, { id, actor: ana, channel: 'cli' });
    const first = startCli(repo.dir, 'wait', id, '--timeout', '60', '--as', 'ana');
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      20_000,
    );
    await first.stop();

    approveItem(project, { id, actor: you, channel: 'ui' });
    const again = await spawnCli(repo.dir, 'wait', id, '--timeout', '30', '--as', 'ana');

    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain(`${id} was approved by the person`);
  }, 90_000);

  // The wait that took the item and was killed before it printed: the agent never read what the
  // person said. The next `wait <id>` says it again, in their words, not only that it holds the item.
  it('a wait of an agent that holds the item says what the person left on it, in their words', async () => {
    leaveNote(project, { id, text: 'use 4400\nnot 4300', actor: you, channel: 'ui' });

    const again = await spawnCli(repo.dir, 'wait', id, '--timeout', '30', '--as', 'ana');

    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain(`You hold ${id} already`);
    expect(again.out).toContain('They said: "use 4400\n  not 4300"');
    expect(again.out).toContain(`otea handoff ${id} --note`);
  }, 90_000);
});
