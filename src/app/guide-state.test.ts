import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, errores } from '../core/board/testing.ts';
import { GUIDE_GAP_MS, GUIDE_IDS, GUIDE_RESERVE_MS } from '../core/guide.ts';
import { writeLink } from '../store/assistant-link.ts';
import { openDatabase } from '../store/database.ts';
import { MACHINE_MIGRATIONS } from '../store/machine.ts';
import { applyMigrations } from '../store/migrations.ts';
import { appendEvent } from '../store/queries.ts';
import { publishBoard, saveDraft } from './boards.ts';
import { addCollection } from './collections.ts';
import { KNOWN } from './guide-known.ts';
import {
  answerGuideQuestion,
  claimMoment,
  confirmMoment,
  guideView,
  judgeHistory,
  rearmGuide,
  releaseMoment,
  setGuideOn,
} from './guide-state.ts';
import { createItem } from './items.ts';
import { memoryMachine, openMachine } from './machine.ts';
import { dismissProposal, setPaperwork } from './paperwork.ts';
import type { Project } from './project.ts';
import { catalogWith, memoryContext, projectOf, publishAs } from './testing.ts';

const at = (minutes: number) => new Date(Date.parse('2026-12-20T10:00:00Z') + minutes * 60_000);

// A project the person has used: a conversation both ways and a review they approved.
function usedProject(id = 'used'): Project {
  const ctx = memoryContext();
  const project = { ...projectOf('/used', ctx), identity: { id, name: id } };
  ctx.db
    .prepare(
      `INSERT INTO conversation_messages (author, author_name, text, at) VALUES
       ('person', 'tú', 'Hola', '2026-12-01T10:00:00Z'),
       ('assistant', 'quill', 'Hola', '2026-12-01T10:01:00Z')`,
    )
    .run();
  addCollection({ db: ctx.db, presets: catalogWith() }, { name: 'tasks' });
  const made = createItem(
    { db: ctx.db, presets: catalogWith() },
    { collection: 'tasks', title: 'x', actor: { kind: 'agent', name: 'a' } },
  );
  appendEvent(ctx.db, {
    itemId: made.id,
    type: 'transitioned',
    actor: { kind: 'human', name: 'tú' },
    at: '2026-12-02T10:00:00Z',
    data: { from: 'fix__review', to: 'done' },
  });
  return project;
}

const emptyProject = (id = 'empty'): Project => ({
  ...projectOf('/empty', memoryContext()),
  identity: { id, name: id },
});

describe('the gigabyte of one project', () => {
  it('is told once for each project, never once for the computer', () => {
    const machine = memoryMachine();
    const told = (project: string) =>
      guideView(machine, at(0), project).seen.some(({ id }) => id === 'space');
    expect(claimMoment(machine, 'space', undefined, at(0), false, 'a').claimed).toBe(true);
    confirmMoment(machine, 'space', at(0), 'told', 'a');
    expect(told('a')).toBe(true);
    expect(told('b')).toBe(false);
    expect(claimMoment(machine, 'space', undefined, at(60), false, 'a')).toMatchObject({
      claimed: false,
      why: 'seen',
    });
    expect(claimMoment(machine, 'space', undefined, at(60), false, 'b').claimed).toBe(true);
    machine.close();
  });
});

describe('what the guide keeps for this computer', () => {
  let machine: DatabaseSync;
  beforeEach(() => {
    machine = memoryMachine();
  });
  afterEach(() => machine.close());

  it('starts on, with nothing seen', () => {
    expect(guideView(machine, at(0))).toMatchObject({
      on: true,
      seen: [],
      lastToldAt: null,
      updated: false,
    });
  });

  it('tells a moment to one page at a time, and once it was really seen to none', () => {
    const first = claimMoment(machine, 'start', undefined, at(0));
    // Another tab or the phone, while the box is up: it is held, not told twice.
    expect(claimMoment(machine, 'start', undefined, at(0.1))).toMatchObject({
      claimed: false,
      why: 'busy',
    });
    expect(first.claimed).toBe(true);
    confirmMoment(machine, 'start', at(0.2));
    expect(claimMoment(machine, 'start', undefined, at(1))).toMatchObject({
      claimed: false,
      why: 'seen',
    });
    expect(guideView(machine).seen.map(({ id, how }) => [id, how])).toEqual([['start', 'told']]);
  });

  // The review's first finding: a moment claimed and never really seen (its thing left, a dialog
  // opened, the page closed) was spent, and the guide's page then said «Seen».
  it('does not take a moment as seen, or owe a gap, until the box was really up', () => {
    expect(claimMoment(machine, 'review', undefined, at(0)).claimed).toBe(true);
    expect(guideView(machine)).toMatchObject({ seen: [], lastToldAt: null });
    // The box went away unseen: given back, and the next moment is not held back.
    releaseMoment(machine, 'review', at(0.1));
    expect(claimMoment(machine, 'toca', undefined, at(0.2)).claimed).toBe(true);
    expect(claimMoment(machine, 'review', undefined, at(0.3)).why).toBe('busy');
    // A page that closed says nothing: its hold runs out by itself, and it comes back.
    const later = new Date(at(0.2).getTime() + GUIDE_RESERVE_MS + 1);
    expect(claimMoment(machine, 'review', undefined, later).claimed).toBe(true);
    expect(guideView(machine).seen).toEqual([]);
  });

  it('keeps what was seen when the computer restarts', () => {
    const home = mkdtempSync(join(tmpdir(), 'otea-guide-'));
    try {
      const env = { OTEA_HOME: home };
      const before = openMachine(env);
      claimMoment(before, 'board', undefined, at(0));
      confirmMoment(before, 'board', at(0));
      before.close();
      const after = openMachine(env);
      expect(claimMoment(after, 'board', undefined, at(60)).claimed).toBe(false);
      expect(guideView(after).seen.map(({ id }) => id)).toEqual(['board']);
      after.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('never tells two moments close together, but lets «Seguir» go from the conversation to the agents', () => {
    expect(claimMoment(machine, 'board', undefined, at(0)).claimed).toBe(true);
    confirmMoment(machine, 'board', at(0));
    expect(claimMoment(machine, 'toca', undefined, at(1))).toMatchObject({
      claimed: false,
      why: 'soon',
    });
    // The same one, later: the gap is a time apart, not a ban.
    expect(
      claimMoment(machine, 'toca', undefined, new Date(at(0).getTime() + GUIDE_GAP_MS + 1)).claimed,
    ).toBe(true);
    releaseMoment(machine, 'toca', at(30));
    expect(claimMoment(machine, 'talk', undefined, at(30)).claimed).toBe(true);
    confirmMoment(machine, 'talk', at(30));
    expect(claimMoment(machine, 'agents', 'talk', at(30)).claimed).toBe(true);
  });

  it('a chain is only the one the list allows, right after its first', () => {
    claimMoment(machine, 'talk', undefined, at(0));
    confirmMoment(machine, 'talk', at(0));
    expect(claimMoment(machine, 'review', 'talk', at(0)).why).toBe('soon');
    expect(claimMoment(machine, 'agents', 'board', at(0)).why).toBe('soon');
  });

  // The useful moment is not held back by one that came just before it and says nothing of it: the
  // conversation's box right after the start, the review's buttons right after Your turn.
  it('lets the review follow Your turn, and the conversation follow the start, with no gap', () => {
    claimMoment(machine, 'toca', undefined, at(0));
    confirmMoment(machine, 'toca', at(0));
    expect(claimMoment(machine, 'review', undefined, at(0.5)).claimed).toBe(true);
    confirmMoment(machine, 'review', at(0.5));
    // Whatever else follows them waits as ever.
    expect(claimMoment(machine, 'round2', undefined, at(1)).why).toBe('soon');
    claimMoment(machine, 'start', undefined, at(10));
    confirmMoment(machine, 'start', at(10));
    expect(claimMoment(machine, 'talk', undefined, at(10.5)).claimed).toBe(true);
    confirmMoment(machine, 'talk', at(10.5));
    expect(claimMoment(machine, 'board', undefined, at(11)).why).toBe('soon');
  });

  it('tells nothing while it is off, and keeps what was seen when it comes back on', () => {
    claimMoment(machine, 'start', undefined, at(0));
    confirmMoment(machine, 'start', at(0));
    setGuideOn(machine, false);
    expect(claimMoment(machine, 'board', undefined, at(60))).toMatchObject({
      claimed: false,
      why: 'off',
    });
    setGuideOn(machine, true);
    expect(guideView(machine).seen.map(({ id }) => id)).toEqual(['start']);
    expect(claimMoment(machine, 'board', undefined, at(60)).claimed).toBe(true);
  });

  // «Mostrarme dónde» on the guide's page: shown with the guide off and right after another, and then
  // seen, so it does not come again by itself.
  it('shows what the person asked to be shown, whatever the rest says, and counts it as seen once it was', () => {
    claimMoment(machine, 'board', undefined, at(0));
    confirmMoment(machine, 'board', at(0));
    setGuideOn(machine, false);
    const asked = claimMoment(machine, 'toca', undefined, at(1), true);
    expect(asked.claimed).toBe(true);
    // Asked, and the box never got up: nothing is seen.
    expect(guideView(machine).seen.map(({ id }) => id)).toEqual(['board']);
    confirmMoment(machine, 'toca', at(1), 'asked');
    expect(guideView(machine).seen.map(({ id }) => id)).toEqual(['board', 'toca']);
    // It holds no gap for the others: the last told is still the board.
    expect(guideView(machine).lastToldAt).toBe(at(0).toISOString());
    setGuideOn(machine, true);
    expect(claimMoment(machine, 'toca', undefined, at(600)).why).toBe('seen');
    // Asked again, it is shown again and nothing is written twice.
    expect(claimMoment(machine, 'toca', undefined, at(2), true).claimed).toBe(true);
    confirmMoment(machine, 'toca', at(2), 'asked');
    expect(guideView(machine).seen).toHaveLength(2);
  });

  it('«Mostrarlas de nuevo» makes every moment unseen and no gap is owed', () => {
    claimMoment(machine, 'start', undefined, at(0));
    confirmMoment(machine, 'start', at(0));
    rearmGuide(machine);
    expect(guideView(machine)).toMatchObject({ seen: [], lastToldAt: null });
    expect(claimMoment(machine, 'start', undefined, at(1)).claimed).toBe(true);
  });
});

describe('what the person already did is never explained', () => {
  let machine: DatabaseSync;
  beforeEach(() => {
    machine = memoryMachine();
  });
  afterEach(() => machine.close());

  it('takes the moments of the history as known, once, and marks a computer in use as updated', () => {
    judgeHistory(machine, () => [usedProject()], at(0));
    const view = guideView(machine);
    const known = view.seen.filter(({ how }) => how === 'known').map(({ id }) => id);
    expect(known).toEqual(expect.arrayContaining(['start', 'talk', 'toca', 'review']));
    // They have no board of their own and no agent ever took a task: those stay to be told.
    expect(known).not.toContain('board');
    expect(known).not.toContain('task');
    expect(known).not.toContain('agents');
    expect(view.updated).toBe(true);
    expect(view.lastToldAt).toBeNull();
  });

  it('never for what they have not done: a computer with no history knows nothing', () => {
    judgeHistory(machine, () => [emptyProject()], at(0));
    expect(guideView(machine)).toMatchObject({ seen: [], updated: false });
  });

  // The review's fourth finding: the history was judged once for the computer, over the projects that
  // opened at that instant, so a project on an unplugged drive, or added later, was never read and the
  // person was told what they had done there.
  it('reads the history of each project once, also one that is added or reachable later', () => {
    judgeHistory(machine, () => [emptyProject('a')], at(0));
    expect(guideView(machine).seen).toEqual([]);
    judgeHistory(machine, () => [emptyProject('a'), usedProject('b')], at(5));
    const known = guideView(machine).seen.map(({ id }) => id);
    expect(known).toEqual(expect.arrayContaining(['talk', 'toca', 'review']));
    expect(guideView(machine).updated).toBe(true);
  });

  it('reads a project once for each moment: what was read is not read again', () => {
    const used = usedProject('a');
    judgeHistory(machine, () => [used], at(0));
    machine.prepare("DELETE FROM guide_seen WHERE moment = 'talk'").run();
    judgeHistory(machine, () => [used], at(5));
    expect(guideView(machine).seen.map(({ id }) => id)).not.toContain('talk');
    // A moment a later version adds is read for every project, the others left alone.
    machine.prepare("DELETE FROM guide_read WHERE moment = 'review'").run();
    machine.prepare("DELETE FROM guide_seen WHERE moment = 'review'").run();
    judgeHistory(machine, () => [used], at(6));
    expect(guideView(machine).seen.map(({ id }) => id)).toContain('review');
    expect(guideView(machine).seen.map(({ id }) => id)).not.toContain('talk');
  });

  it('a project that cannot be read is not taken for one that says no: it is read when it can be', () => {
    const broken = usedProject('a');
    const real = broken.db;
    broken.db = {
      prepare: () => {
        throw new Error('database is locked');
      },
    } as never;
    expect(() => judgeHistory(machine, () => [broken], at(0))).not.toThrow();
    expect(guideView(machine).seen).toEqual([]);
    expect(
      machine.prepare("SELECT count(*) AS n FROM guide_read WHERE moment = 'talk'").get(),
    ).toEqual({ n: 0 });
    broken.db = real;
    judgeHistory(machine, () => [broken], at(5));
    expect(guideView(machine).seen.map(({ id }) => id)).toContain('talk');
  });

  it('a project that cannot be read says nothing and costs nothing', () => {
    const broken = emptyProject('a');
    broken.db.close();
    expect(() => judgeHistory(machine, () => [broken, usedProject('b')], at(0))).not.toThrow();
    expect(guideView(machine).seen.length).toBeGreaterThan(0);
  });

  it('the moments it knows are told never: a claim for one is refused', () => {
    judgeHistory(machine, () => [usedProject()], at(0));
    // Used since before the guide: the question comes first (guide-ask.test.ts).
    answerGuideQuestion(machine, true, at(0));
    expect(claimMoment(machine, 'review', undefined, at(1))).toMatchObject({
      claimed: false,
      why: 'seen',
    });
  });

  it('reads one entry per moment of the list for each project', () => {
    judgeHistory(machine, () => [emptyProject('a')], at(0));
    const perMoment = "SELECT count(*) AS n FROM guide_read WHERE moment != 'before-guide'";
    expect(machine.prepare(perMoment).get()).toEqual({ n: GUIDE_IDS.length });
  });
});

// The later moments are known only from what the records say the person did, and say «no» for what
// they merely could have done.
describe('what the person did that the later moments would explain', () => {
  const human = { kind: 'human', name: 'tú' } as const;
  const agent = { kind: 'agent', name: 'a' } as const;
  const base = () => {
    const ctx = memoryContext();
    const project = { ...projectOf('/p', ctx), identity: { id: 'p', name: 'p' } };
    addCollection({ db: ctx.db, presets: catalogWith() }, { name: 'tasks' });
    const made = createItem(
      { db: ctx.db, presets: catalogWith() },
      { collection: 'tasks', title: 'x', actor: agent },
    );
    const log = (
      type: string,
      actor: typeof human | typeof agent,
      data: Record<string, unknown>,
      m = 0,
    ) => appendEvent(ctx.db, { itemId: made.id, type, actor, at: at(m).toISOString(), data });
    return { project, log };
  };

  it('a returned item that comes back: sent back with notes, then handed in again', () => {
    const { project, log } = base();
    expect(KNOWN.round2(project)).toBe(false);
    // Approved (no reason): not a send-back. Sent back with no reason: nothing was asked of the agent.
    log('transitioned', human, { from: 'fix__review', to: 'verify' }, 1);
    log('transitioned', agent, { from: 'verify', to: 'verify__review' }, 2);
    expect(KNOWN.round2(project)).toBe(false);
    // Sent back with notes, and nothing came back yet.
    log('transitioned', human, { from: 'verify__review', to: 'verify', reason: 'rehazlo' }, 3);
    expect(KNOWN.round2(project)).toBe(false);
    log('transitioned', agent, { from: 'verify', to: 'verify__review' }, 4);
    expect(KNOWN.round2(project)).toBe(true);
  });

  // A send-back with comments on a file only records no reason: it is the move back that says it.
  it('a returned item that comes back: sent back with comments only', () => {
    const ctx = memoryContext();
    publishAs(ctx, errores(), 'b1');
    const project = { ...projectOf('/b', ctx), identity: { id: 'b', name: 'b' } };
    const made = createItem(ctx, { collection: 'Errores', title: 'x', actor: human });
    const log = (actor: typeof human | typeof agent, from: string, to: string, m: number) =>
      appendEvent(ctx.db, {
        itemId: made.id,
        type: 'transitioned',
        actor,
        at: at(m).toISOString(),
        data: { from, to },
      });
    log(agent, 'sfix', 'sfix__review', 1);
    // Approved, on to what follows: no send-back.
    log(human, 'sfill__review', 'striage', 2);
    log(agent, 'striage', 'sfix', 3);
    expect(KNOWN.round2(project)).toBe(false);
    log(agent, 'sfix', 'sfix__review', 4);
    log(human, 'sfix__review', 'sfix', 5);
    expect(KNOWN.round2(project)).toBe(false);
    log(agent, 'sfix', 'sfix__review', 6);
    expect(KNOWN.round2(project)).toBe(true);
  });

  it('the offer of the routine they answered or set, not one only made or chosen by Otea', () => {
    const person = { kind: 'human', name: 'tú' } as const;
    const fresh = () => base().project;
    const marked = () => {
      const project = fresh();
      project.db.prepare("INSERT INTO paperwork (id, mode) VALUES (1, 'agent')").run();
      return project;
    };
    expect(KNOWN.paperwork(fresh())).toBe(false);
    // The offer stands, unanswered.
    expect(KNOWN.paperwork(marked())).toBe(false);
    const made = fresh();
    made.db.prepare("INSERT INTO paperwork (id, mode, set_by) VALUES (1, 'otea', 'otea')").run();
    expect(KNOWN.paperwork(made)).toBe(false);
    const yes = marked();
    setPaperwork(yes, 'otea', person);
    expect(KNOWN.paperwork(yes)).toBe(true);
    const later = marked();
    dismissProposal(later, person);
    expect(KNOWN.paperwork(later)).toBe(true);
  });

  it('a way of connecting the assistant they chose, either of the two', () => {
    for (const mode of ['manual', 'direct'] as const) {
      const { project } = base();
      expect(KNOWN.direct(project)).toBe(false);
      writeLink(project.db, { mode });
      expect(KNOWN.direct(project)).toBe(true);
    }
  });

  it('an item without news they took up again, or gave to another agent', () => {
    const { project, log } = base();
    log('released', agent, { holder: 'a', cause: 'restart' });
    expect(KNOWN.quiet(project)).toBe(false);
    log('released', human, { holder: 'a', cause: 'later' });
    expect(KNOWN.quiet(project)).toBe(false);
    log('released', human, { holder: 'a', cause: 'reassign', next: 'b' });
    expect(KNOWN.quiet(project)).toBe(true);
  });

  it('something they marked as waiting on someone else, and nothing an agent wrote', () => {
    const { project, log } = base();
    log('waiting_on', agent, { who: 'Mara' });
    expect(KNOWN.waiting(project)).toBe(false);
    log('waiting_on', human, { who: 'Mara' });
    expect(KNOWN.waiting(project)).toBe(true);
  });

  // Real boards, published as the person does: a second board, and a change published over the first.
  it('another board they made, and a change they published to one', () => {
    const ctx = memoryContext();
    const project = { ...projectOf('/p', ctx), identity: { id: 'p', name: 'p' } };
    const day = () => '2026-12-02T10:00:00.000Z';
    publishAs(ctx, creatures(), 'b1', day);
    expect(KNOWN.nofit(project)).toBe(false);
    expect(KNOWN.editor(project)).toBe(false);

    const changed = creatures();
    changed.about = 'Otra cosa.';
    saveDraft(ctx, 'b1', { definition: changed, baseVersion: 1 }, day);
    publishBoard(ctx, 'b1', { moves: {}, by: { kind: 'human', name: 'fede' } }, day);
    expect(KNOWN.editor(project)).toBe(true);
    // The first visit to the editor is lived with the same change: they were there and published.
    for (const id of ['editor-route', 'editor-card', 'editor-reads'] as const)
      expect(KNOWN[id](project), id).toBe(true);

    publishAs(ctx, errores(), 'b2', day);
    expect(KNOWN.nofit(project)).toBe(true);
  });

  it('what the records cannot say is never taken as done: the tray, the lanes, one board', () => {
    const { project } = base();
    expect(KNOWN.tray(project)).toBe(false);
    expect(KNOWN.lanes(project)).toBe(false);
    expect(KNOWN.nofit(project)).toBe(false);
    expect(KNOWN.editor(project)).toBe(false);
    for (const id of ['editor-route', 'editor-card', 'editor-reads'] as const)
      expect(KNOWN[id](project), id).toBe(false);
  });
});

describe('the editor’s chain of moments', () => {
  // What a browser asks for is its device's: the computer told it once would leave a phone in another
  // language never told.
  it('keeps no «seen» of the language for the computer, only the gap its box holds', () => {
    const machine = memoryMachine();
    expect(claimMoment(machine, 'language', undefined, at(0)).claimed).toBe(true);
    const view = confirmMoment(machine, 'language', at(0));
    expect(view.seen).toEqual([]);
    expect(claimMoment(machine, 'board', undefined, at(1)).why).toBe('soon');
    expect(claimMoment(machine, 'language', undefined, at(10)).claimed).toBe(true);
  });

  // The page reads the gap by the same rule, so the view has to say what was told last.
  it('says which moment was told last', () => {
    const machine = memoryMachine();
    expect(claimMoment(machine, 'toca', undefined, at(0)).claimed).toBe(true);
    expect(confirmMoment(machine, 'toca', at(0)).lastToldId).toBe('toca');
  });

  // «Seguir» goes on at once only along the chain, and the server holds the chain: a claim that
  // follows the moment before it is let through inside the gap, any other is refused.
  it('lets each of the editor’s boxes follow the one before it without the gap, and nothing else', () => {
    const machine = memoryMachine();
    const chain = ['editor-route', 'editor-card', 'editor-reads', 'editor'] as const;
    let clock = 0;
    expect(claimMoment(machine, chain[0], undefined, at(clock)).claimed).toBe(true);
    confirmMoment(machine, chain[0], at(clock));
    for (let i = 1; i < chain.length; i++) {
      clock += 1;
      const id = chain[i] as (typeof chain)[number];
      const before = chain[i - 1] as (typeof chain)[number];
      // Not as a first claim inside the gap, nor following one it does not follow.
      expect(claimMoment(machine, id, undefined, at(clock)).why).toBe('soon');
      expect(claimMoment(machine, id, 'start', at(clock)).why).toBe('soon');
      expect(claimMoment(machine, id, before, at(clock)).claimed).toBe(true);
      confirmMoment(machine, id, at(clock));
    }
  });
});

describe('the migration on an old machine.db', () => {
  it('adds the guide to a database that had the devices, the phone and the preferences', () => {
    const raw = openDatabase(':memory:');
    applyMigrations(raw, MACHINE_MIGRATIONS.slice(0, -2));
    raw.exec(`INSERT INTO preferences (key, value) VALUES ('language', 'es');
      INSERT INTO devices (id, name, token_hash, paired_at) VALUES ('d1', 'Pixel', 'h', 't');`);
    expect(
      raw.prepare("SELECT name FROM sqlite_master WHERE name = 'guide'").get(),
    ).toBeUndefined();

    applyMigrations(raw, MACHINE_MIGRATIONS);

    expect(guideView(raw)).toMatchObject({ on: true, seen: [], updated: false });
    expect(raw.prepare('SELECT value FROM preferences').get()).toEqual({ value: 'es' });
    expect(raw.prepare('SELECT count(*) AS n FROM devices').get()).toEqual({ n: 1 });
    raw.close();
  });
});

describe('the news of the round tabs', () => {
  const seen = (machine: DatabaseSync) => guideView(machine, at(1)).seen.map(({ id }) => id);

  it('is not for who is told of the returned item where the tabs already are', () => {
    const machine = memoryMachine();
    expect(seen(machine)).not.toContain('rounds');
    confirmMoment(machine, 'round2', at(0));
    expect(seen(machine)).toEqual(expect.arrayContaining(['round2', 'rounds']));
    machine.close();
  });

  it('stays for who knew of it from before, by their history', () => {
    const machine = memoryMachine();
    confirmMoment(machine, 'round2', at(0), 'known');
    expect(seen(machine)).not.toContain('rounds');
    machine.close();
  });
});
