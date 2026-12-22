import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GUIDE_GAP_MS, GUIDE_IDS, GUIDE_RESERVE_MS, GUIDE_SINCE } from '../core/guide.ts';
import {
  insertGuideRead,
  insertGuideSeen,
  updateGuideEnabled,
  updateGuideUpdated,
} from '../store/machine.ts';
import {
  answerGuideQuestion,
  claimGuideQuestion,
  claimMoment,
  confirmMoment,
  guideOpened,
  guideView,
  judgeHistory,
  rearmGuide,
  releaseGuideQuestion,
  setGuideOn,
} from './guide-state.ts';
import { memoryMachine, openMachine } from './machine.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

// The one question the guide puts to who used Otea before it had guides: leave them on, or off.

const since = Date.parse(GUIDE_SINCE);
const DAY = 24 * 60 * 60_000;
const BEFORE = new Date(since - 5 * DAY).toISOString();
const AFTER = new Date(since + DAY).toISOString();
const now = (minutes = 0) => new Date(since + 2 * DAY + minutes * 60_000);

// A project the person has used: they wrote to their assistant and it answered, at `at`.
function usedProject(at: string, id = 'used'): Project {
  const ctx = memoryContext();
  const project = { ...projectOf(`/${id}`, ctx), identity: { id, name: id } };
  ctx.db
    .prepare(
      `INSERT INTO conversation_messages (author, author_name, text, at) VALUES
       ('person', 'tú', 'Hola', ?), ('assistant', 'quill', 'Hola', ?)`,
    )
    .run(at, at);
  return project;
}

const emptyProject = (): Project => ({
  ...projectOf('/empty', memoryContext()),
  identity: { id: 'empty', name: 'empty' },
});

describe('who is asked about the guides', () => {
  let machine: DatabaseSync;
  beforeEach(() => {
    machine = memoryMachine();
  });
  afterEach(() => machine.close());

  const look = (...projects: Project[]) => {
    judgeHistory(machine, () => projects, now());
    return guideView(machine, now()).ask === true;
  };

  it('asks a computer that was in use before the guide existed', () => {
    expect(look(usedProject(BEFORE))).toBe(true);
  });

  it('does not ask a new install, even with history made before the desk first looked', () => {
    expect(look(usedProject(AFTER))).toBe(false);
    expect(look(emptyProject())).toBe(false);
  });

  it('does not ask while nothing has been read: the records cannot tell', () => {
    expect(guideView(machine, now()).ask).toBeUndefined();
  });

  // Versions 0.19 to 0.25 had the guide and no question: they had already read every project's
  // history, so only the new look at its dates is left to make.
  it('asks who came through a version with the guide and was never told anything', () => {
    for (const id of GUIDE_IDS.filter((each) => each !== 'language'))
      insertGuideRead(machine, 'used', id, BEFORE);
    insertGuideSeen(machine, 'talk', BEFORE, 'known');
    updateGuideUpdated(machine, true);
    expect(look(usedProject(BEFORE))).toBe(true);
  });

  it('does not ask who was shown a moment, turned them off, or brought them back', () => {
    judgeHistory(machine, () => [usedProject(BEFORE)], now());
    confirmMoment(machine, 'board', now());
    expect(guideView(machine, now()).ask).toBeUndefined();

    // Turned off on 0.19 to 0.25, which left no other mark: only the switch says it.
    const off = memoryMachine();
    updateGuideEnabled(off, false);
    judgeHistory(off, () => [usedProject(BEFORE)], now());
    expect(guideView(off, now()).ask).toBeUndefined();
    off.close();
  });

  // «Mostrarlas de nuevo» on 0.19 to 0.25 left no mark but this: the history's moments are gone. A
  // project added later brings its own, which must not make them read as never told.
  it('keeps what the first look found, whatever a project added later holds', () => {
    updateGuideUpdated(machine, true);
    for (const id of GUIDE_IDS) insertGuideRead(machine, 'used', id, BEFORE);
    expect(look(usedProject(BEFORE))).toBe(false);
    expect(look(usedProject(BEFORE), usedProject(BEFORE, 'another'))).toBe(false);
  });

  it('does not ask who used the switch, brought them back or opened the guide page', () => {
    for (const act of [
      (m: DatabaseSync) => setGuideOn(m, true),
      (m: DatabaseSync) => rearmGuide(m),
      (m: DatabaseSync) => guideOpened(m, now()),
    ]) {
      const each = memoryMachine();
      act(each);
      judgeHistory(each, () => [usedProject(BEFORE)], now());
      expect(guideView(each, now()).ask).toBeUndefined();
      each.close();
    }
  });
});

describe('the question on the server', () => {
  let machine: DatabaseSync;
  beforeEach(() => {
    machine = memoryMachine();
    judgeHistory(machine, () => [usedProject(BEFORE)], now());
  });
  afterEach(() => machine.close());

  it('holds every moment back until it is answered', () => {
    expect(claimMoment(machine, 'board', undefined, now())).toMatchObject({
      claimed: false,
      why: 'ask',
    });
  });

  it('is up in one page at a time, which keeps it while its box is up', () => {
    expect(claimGuideQuestion(machine, 'tab', now()).claimed).toBe(true);
    expect(claimGuideQuestion(machine, 'phone', now(0.1))).toMatchObject({
      claimed: false,
      why: 'busy',
    });
    const renewed = new Date(now().getTime() + GUIDE_RESERVE_MS - 1000);
    expect(claimGuideQuestion(machine, 'tab', renewed).claimed).toBe(true);
    const still = new Date(renewed.getTime() + GUIDE_RESERVE_MS - 1000);
    expect(claimGuideQuestion(machine, 'phone', still).claimed).toBe(false);
    // Its box went away unanswered: the next page may show it, and only that page's word frees it.
    releaseGuideQuestion(machine, 'phone', still);
    expect(claimGuideQuestion(machine, 'phone', still).claimed).toBe(false);
    releaseGuideQuestion(machine, 'tab', still);
    expect(claimGuideQuestion(machine, 'phone', still).claimed).toBe(true);
    expect(guideView(machine, still).ask).toBe(true);
  });

  it('is asked once, and «Apagarlas» really silences the guide', () => {
    answerGuideQuestion(machine, false, now());
    const view = guideView(machine, now(1));
    expect(view).toMatchObject({ on: false });
    expect(view.ask).toBeUndefined();
    expect(claimMoment(machine, 'board', undefined, now(60))).toMatchObject({ why: 'off' });
    expect(claimGuideQuestion(machine, 'tab', now(60)).claimed).toBe(false);
  });

  it('leaves them on when kept or just closed, at the pace of the guide', () => {
    for (const answer of [true, undefined]) {
      const each = memoryMachine();
      judgeHistory(each, () => [usedProject(BEFORE)], now());
      answerGuideQuestion(each, answer, now());
      expect(guideView(each, now(1))).toMatchObject({ on: true });
      expect(guideView(each, now(1)).ask).toBeUndefined();
      // What they had already done stays unexplained.
      expect(claimMoment(each, 'talk', undefined, now(60))).toMatchObject({ why: 'seen' });
      // The question was a box of this sitting: nothing comes on top of it.
      expect(claimMoment(each, 'board', undefined, now(1))).toMatchObject({ why: 'soon' });
      expect(
        claimMoment(each, 'board', undefined, new Date(now().getTime() + GUIDE_GAP_MS + 1)).claimed,
      ).toBe(true);
      each.close();
    }
  });

  it('stays answered when the computer restarts', () => {
    const home = mkdtempSync(join(tmpdir(), 'otea-guide-ask-'));
    try {
      const env = { OTEA_HOME: home };
      const before = openMachine(env);
      judgeHistory(before, () => [usedProject(BEFORE)], now());
      expect(guideView(before, now()).ask).toBe(true);
      answerGuideQuestion(before, undefined, now());
      before.close();
      const after = openMachine(env);
      judgeHistory(after, () => [usedProject(BEFORE, 'another')], now(5));
      expect(guideView(after, now(5)).ask).toBeUndefined();
      after.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
