import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GUIDE_GAP_MS, GUIDE_IDS } from '../core/guide.ts';
import { openDatabase } from '../store/database.ts';
import { MACHINE_MIGRATIONS } from '../store/machine.ts';
import { applyMigrations } from '../store/migrations.ts';
import { appendEvent } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import { claimMoment, guideView, judgeHistory, rearmGuide, setGuideOn } from './guide-state.ts';
import { createItem } from './items.ts';
import { memoryMachine, openMachine } from './machine.ts';
import type { Project } from './project.ts';
import { catalogWith, memoryContext, projectOf } from './testing.ts';

const at = (minutes: number) => new Date(Date.parse('2026-12-20T10:00:00Z') + minutes * 60_000);

// A project the person has used: a conversation both ways and a review they approved.
function usedProject(): Project {
  const ctx = memoryContext();
  const project = projectOf('/used', ctx);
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

const emptyProject = (): Project => projectOf('/empty', memoryContext());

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

  it('tells a moment once: the second claim, from another tab or the phone, is refused', () => {
    const first = claimMoment(machine, 'start', undefined, at(0));
    const second = claimMoment(machine, 'start', undefined, at(1));
    expect(first.claimed).toBe(true);
    expect(second).toMatchObject({ claimed: false, why: 'seen' });
    expect(guideView(machine).seen.map(({ id, how }) => [id, how])).toEqual([['start', 'told']]);
  });

  it('keeps what was seen when the computer restarts', () => {
    const home = mkdtempSync(join(tmpdir(), 'otea-guide-'));
    try {
      const env = { OTEA_HOME: home };
      const before = openMachine(env);
      claimMoment(before, 'board', undefined, at(0));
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
    expect(claimMoment(machine, 'toca', undefined, at(1))).toMatchObject({
      claimed: false,
      why: 'soon',
    });
    // The same one, later: the gap is a time apart, not a ban.
    expect(
      claimMoment(machine, 'toca', undefined, new Date(at(0).getTime() + GUIDE_GAP_MS + 1)).claimed,
    ).toBe(true);
    expect(claimMoment(machine, 'talk', undefined, at(30)).claimed).toBe(true);
    expect(claimMoment(machine, 'agents', 'talk', at(30)).claimed).toBe(true);
  });

  it('a chain is only the one the list allows, right after its first', () => {
    claimMoment(machine, 'talk', undefined, at(0));
    expect(claimMoment(machine, 'review', 'talk', at(0)).why).toBe('soon');
    expect(claimMoment(machine, 'agents', 'board', at(0)).why).toBe('soon');
  });

  it('tells nothing while it is off, and keeps what was seen when it comes back on', () => {
    claimMoment(machine, 'start', undefined, at(0));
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
  it('shows what the person asked to be shown, whatever the rest says, and counts it as seen', () => {
    claimMoment(machine, 'board', undefined, at(0));
    setGuideOn(machine, false);
    expect(claimMoment(machine, 'toca', undefined, at(1), true).claimed).toBe(true);
    expect(guideView(machine).seen.map(({ id }) => id)).toEqual(['board', 'toca']);
    setGuideOn(machine, true);
    expect(claimMoment(machine, 'toca', undefined, at(600)).why).toBe('seen');
    // Asked again, it is shown again and nothing is written twice.
    expect(claimMoment(machine, 'toca', undefined, at(2), true).claimed).toBe(true);
    expect(guideView(machine).seen).toHaveLength(2);
  });

  it('«Que vuelvan a salir» makes every moment unseen and no gap is owed', () => {
    claimMoment(machine, 'start', undefined, at(0));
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

  it('reads the history once: a project that gets one later adds nothing', () => {
    judgeHistory(machine, () => [emptyProject()], at(0));
    judgeHistory(machine, () => [usedProject()], at(5));
    expect(guideView(machine).seen).toEqual([]);
  });

  it('reads only the moments it has not judged (one a later version adds)', () => {
    judgeHistory(machine, () => [usedProject()], at(0));
    machine.prepare("DELETE FROM guide_judged WHERE moment = 'board'").run();
    machine.prepare("DELETE FROM guide_seen WHERE moment = 'talk'").run();
    judgeHistory(machine, () => [usedProject()], at(5));
    // `board` is read again; `talk` was judged and is not.
    expect(guideView(machine).seen.map(({ id }) => id)).not.toContain('talk');
  });

  it('a project that cannot be read says nothing and costs nothing', () => {
    const broken = emptyProject();
    broken.db.close();
    expect(() => judgeHistory(machine, () => [broken, usedProject()], at(0))).not.toThrow();
    expect(guideView(machine).seen.length).toBeGreaterThan(0);
  });

  it('the moments it knows are told never: a claim for one is refused', () => {
    judgeHistory(machine, () => [usedProject()], at(0));
    expect(claimMoment(machine, 'review', undefined, at(1))).toMatchObject({
      claimed: false,
      why: 'seen',
    });
  });

  it('reads one entry per moment of the list', () => {
    const judged = machine;
    judgeHistory(judged, () => [], at(0));
    expect(judged.prepare('SELECT count(*) AS n FROM guide_judged').get()).toEqual({
      n: GUIDE_IDS.length,
    });
  });
});

describe('the migration on an old machine.db', () => {
  it('adds the guide to a database that had the devices, the phone and the preferences', () => {
    const raw = openDatabase(':memory:');
    applyMigrations(raw, MACHINE_MIGRATIONS.slice(0, -1));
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
