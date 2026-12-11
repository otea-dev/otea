import { describe, expect, it } from 'vitest';
import { sequenceIds } from '../core/board/ids.ts';
import type { BoardDefinition } from '../core/board/model.ts';
import { creatures } from '../core/board/testing.ts';
import { OteaError } from '../core/errors.ts';
import { insertEvidence, selectEvents } from '../store/queries.ts';
import { createBoard, publishBoard, saveDraft } from './boards.ts';
import type { Context } from './context.ts';
import { createItem, getItem, listItems, requireItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { approveItem, dropItem, handoffItem, itemNextText, nextFor, offerableTo } from './next.ts';
import { leaveNote, replyNote } from './notes.ts';
import { pendingOf } from './pending.ts';
import { pinItems, setOrder } from './priority.ts';
import { askQuestion } from './questions.ts';
import { linkItems } from './relations.ts';
import { reopenDropped } from './reopen-dropped.ts';
import { resumeItem } from './restart.ts';
import { SET_ASIDE_LIFTED, setAsideOf } from './set-aside.ts';
import { memoryContext } from './testing.ts';
import { undoMove } from './undo.ts';

// P7-R3-1: an agent set items aside with otea release --later while their parts were still open,
// and nothing ever lifted it: once the parts closed, next and wait kept hiding the person's first
// item from the only agent. --later is refused on what is not agent work right now, and a
// set-aside lifts once the item is agent work again after waiting, or once the person acts on it.

const you = { kind: 'human' as const, name: 'fede' };
const kiln = { kind: 'agent' as const, name: 'kiln' };
const quill = { kind: 'agent' as const, name: 'quill' };

let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();

// Criaturas whose Animar waits for the item's parts and what blocks it.
function waitingBoard(ctx: Context): BoardDefinition {
  const def = creatures();
  def.steps = def.steps.map((s) =>
    s.id === 'sanimate' ? { ...s, waits: ['parts' as const, 'blockers' as const] } : s,
  );
  // Its creatures divide into smaller ones on the same board.
  def.split = { board: 'same', always: false };
  const record = createBoard(ctx, { name: def.name, lang: 'es' }, now, sequenceIds());
  saveDraft(ctx, record.id, { definition: def, baseVersion: null }, now);
  publishBoard(ctx, record.id, { moves: {}, by: you }, now);
  return def;
}

function creature(ctx: Context, title: string) {
  return createItem(
    ctx,
    { collection: 'Criaturas', title, fields: { fdesc: 'Lenta' }, actor: you, channel: 'ui' },
    now,
  );
}

function attachArt(ctx: Context, id: string) {
  insertEvidence(ctx.db, {
    itemId: id,
    role: 'after',
    module: 'eart',
    kind: 'image',
    filename: 'a.png',
    contentType: 'image/png',
    size: 1,
    sha256: 'a'.repeat(64),
    caption: null,
    createdAt: now(),
    actor: quill,
    channel: 'cli',
  });
}

// An item standing in Animar's doing, the agents' work.
function animating(ctx: Context, title = 'Avanzada') {
  const item = creature(ctx, title);
  attachArt(ctx, item.id);
  handoffItem(ctx, { id: item.id, actor: quill, channel: 'cli' }, now);
  approveItem(ctx, { id: item.id, actor: you, channel: 'ui' }, now);
  return item;
}

function setAside(ctx: Context, id: string, agent = kiln) {
  claimItem(ctx, { id, actor: agent }, now);
  releaseItem(ctx, { id, actor: agent, later: true }, now);
}

const lifts = (ctx: Context, id: string) =>
  selectEvents(ctx.db, id)
    .filter(({ type }) => type === SET_ASIDE_LIFTED)
    .map(({ actor, data }) => ({ actor: actor.name, ...data }));

function refusal(run: () => unknown): OteaError {
  try {
    run();
  } catch (error) {
    if (error instanceof OteaError) return error;
    throw error;
  }
  throw new Error('not refused');
}

describe('setting an item aside for later', () => {
  it('is refused on an item that waits for its parts, naming them', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const parent = animating(ctx);
    const part = creature(ctx, 'Parte');
    linkItems(
      ctx,
      { id: part.id, kind: 'parent', other: parent.id, actor: you, channel: 'ui' },
      now,
    );

    const refused = refusal(() =>
      releaseItem(ctx, { id: parent.id, actor: kiln, later: true }, now),
    );

    expect(refused.code).toBe('children_open');
    expect(refused.message).toBe(
      `${parent.id} waits for its parts (${part.id}): otea next offers it again once they close; nothing to set aside.`,
    );
  });

  it('is refused on an item that waits for what blocks it, saying what next does instead', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    const blocker = creature(ctx, 'Antes');
    linkItems(
      ctx,
      { id: blocker.id, kind: 'blocks', other: along.id, actor: you, channel: 'ui' },
      now,
    );

    const refused = refusal(() =>
      releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now),
    );

    expect(refused.code).toBe('blockers_open');
    expect(refused.message).toBe(
      `${along.id} waits for what blocks it (${blocker.id}): otea next offers it again once they close; nothing to set aside.`,
    );
    expect(setAsideOf(selectEvents(ctx.db, along.id))).toBeUndefined();
  });

  it('is refused on an item on the person’s turn', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const item = creature(ctx, 'Tortuga');
    attachArt(ctx, item.id);
    handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli' }, now);

    const refused = refusal(() => releaseItem(ctx, { id: item.id, actor: kiln, later: true }, now));

    expect(refused.code).toBe('not_claimable');
    expect(refused.message).toBe(
      `${item.id} is in the review of Concepto, on the person’s turn: otea next offers it again once it is back on an agent’s; nothing to set aside.`,
    );
  });
});

describe('setting aside an item whose question waits', () => {
  it('is refused: the person’s answer brings it back', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    claimItem(ctx, { id: along.id, actor: kiln }, now);
    askQuestion(ctx, { id: along.id, text: '¿Con musgo?', actor: kiln, channel: 'cli' }, now);

    const refused = refusal(() =>
      releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now),
    );

    expect(refused.code).toBe('not_claimable');
    expect(refused.message).toBe(
      `${along.id} waits for the person’s answer to kiln’s question: otea next offers it again once they answer; nothing to set aside. To let go of it: otea release ${along.id}`,
    );
  });
});

// D-8b6e86 (rc15, u8): the assistant asked on an item set aside for later (without taking it), and
// Your turn counted it while `otea pending` still listed it as set aside: parked and asking at once.
// A question that waits is a decision of the person's; the item is not parked while it does.
describe('an item set aside that someone asks the person about', () => {
  it('is listed as asking, not as set aside, in pending and in the lists', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const item = creature(ctx, 'Apartada');
    setAside(ctx, item.id);
    expect(pendingOf(ctx, now).setAside?.map(({ ref }) => ref)).toEqual([item.id]);

    askQuestion(ctx, { id: item.id, text: '¿La hago?', actor: quill, channel: 'cli' }, now);

    const pending = pendingOf(ctx, now);
    expect(pending.entries.map(({ ref }) => ref)).toContain(item.id);
    expect(pending.setAside).toBeUndefined();
    expect(getItem(ctx, item.id, now).setAside).toBeUndefined();
    expect(listItems(ctx, {}, now).find(({ id }) => id === item.id)?.setAside).toBeUndefined();
  });
});

describe('a set-aside lifting on its own', () => {
  it('lifts once the item’s last open part closes', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const parent = animating(ctx);
    setAside(ctx, parent.id);
    const first = creature(ctx, 'Primera parte');
    const second = creature(ctx, 'Segunda parte');
    for (const part of [first, second])
      linkItems(
        ctx,
        { id: part.id, kind: 'parent', other: parent.id, actor: you, channel: 'ui' },
        now,
      );
    const close = (id: string) => {
      attachArt(ctx, id);
      handoffItem(ctx, { id, actor: quill, channel: 'cli' }, now);
      approveItem(ctx, { id, actor: you, channel: 'ui', way: 'Done' }, now);
    };

    close(first.id);
    expect(lifts(ctx, parent.id)).toEqual([]);
    close(second.id);

    expect(lifts(ctx, parent.id)).toEqual([
      { actor: 'fede', by: 'kiln', cause: 'parts', after: second.id },
    ]);
    expect(nextFor(ctx, 'kiln', {}, now).item).toBe(parent.id);
  });

  it('lifts once what blocked the item closes, and next offers it again', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    const blocker = creature(ctx, 'Antes');
    linkItems(
      ctx,
      { id: blocker.id, kind: 'blocks', other: along.id, actor: you, channel: 'ui' },
      now,
    );
    expect(offerableTo(ctx, 'kiln', now)(along)).toBe(false);

    attachArt(ctx, blocker.id);
    handoffItem(ctx, { id: blocker.id, actor: quill, channel: 'cli' }, now);
    approveItem(ctx, { id: blocker.id, actor: you, channel: 'ui', way: 'Done' }, now);

    expect(lifts(ctx, along.id)).toEqual([
      { actor: 'fede', by: 'kiln', cause: 'blockers', after: blocker.id },
    ]);
    expect(setAsideOf(selectEvents(ctx.db, along.id))).toBeUndefined();
    expect(nextFor(ctx, 'kiln', {}, now).item).toBe(along.id);
  });

  it('stays while what closes is not what the item waited for', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    const other = creature(ctx, 'Otra');
    attachArt(ctx, other.id);
    handoffItem(ctx, { id: other.id, actor: quill, channel: 'cli' }, now);
    approveItem(ctx, { id: other.id, actor: you, channel: 'ui', way: 'Done' }, now);

    expect(lifts(ctx, along.id)).toEqual([]);
    expect(setAsideOf(selectEvents(ctx.db, along.id))?.by).toBe('kiln');
  });
});

describe('a set-aside lifting when the person acts on the item', () => {
  it('lifts on their note, so a waiting agent is offered it again', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    expect(offerableTo(ctx, 'kiln', now)(along)).toBe(false);

    leaveNote(ctx, { id: along.id, text: 'Ya toca', actor: you, channel: 'ui' }, now);

    expect(lifts(ctx, along.id)).toEqual([{ actor: 'fede', by: 'kiln', cause: 'note', note: 1 }]);
    expect(offerableTo(ctx, 'kiln', now)(along)).toBe(true);
  });

  it('lifts when they put it on top or pick it in the order, never when they take it down', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const pinned = animating(ctx, 'Arriba');
    const ordered = animating(ctx, 'Ordenada');
    const down = animating(ctx, 'Abajo');
    setAside(ctx, pinned.id);
    setAside(ctx, ordered.id);
    setAside(ctx, down.id);

    pinItems(ctx, { ids: [pinned.id], pinned: true, actor: you }, now);
    setOrder(ctx, { collection: 'Criaturas', ids: [ordered.id], actor: you }, now);
    pinItems(ctx, { ids: [down.id], pinned: false, actor: you }, now);

    expect(lifts(ctx, pinned.id)).toEqual([{ actor: 'fede', by: 'kiln', cause: 'pin' }]);
    expect(lifts(ctx, ordered.id)).toEqual([{ actor: 'fede', by: 'kiln', cause: 'order' }]);
    expect(lifts(ctx, down.id)).toEqual([]);
  });

  it('lifts with Retomar, and refuses Retomar on an item nobody set aside', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);

    resumeItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now);

    expect(lifts(ctx, along.id)).toEqual([
      { actor: 'fede', by: 'kiln', cause: 'resume', channel: 'ui' },
    ]);
    const refused = refusal(() =>
      resumeItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now),
    );
    expect(refused.code).toBe('invalid_transition');
    expect(refused.message).toBe(`${along.id} is not set aside: there is nothing to take up again`);
  });

  it('writes nothing when the item was not set aside', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);

    leaveNote(ctx, { id: along.id, text: 'Hola', actor: you, channel: 'ui' }, now);
    pinItems(ctx, { ids: [along.id], pinned: true, actor: you }, now);

    expect(lifts(ctx, along.id)).toEqual([]);
  });
});

// P7-R3-6: the person said «déjala para más adelante», yet another agent's next and wait offered it.
describe('a set-aside, as the person’s wish', () => {
  it('holds for every agent, and next names who set it aside', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);

    expect(offerableTo(ctx, 'scout', now)(along)).toBe(false);
    const answer = nextFor(ctx, 'scout', {}, now);
    expect(answer).toMatchObject({ item: null, idle: true });
    expect(answer.text).toContain(
      `kiln set aside ${along.id} for later: otea claim ${along.id} takes it up again.`,
    );
  });

  it('names the agent’s own set-asides first, then the others', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const theirs = animating(ctx, 'Suya');
    const mine = animating(ctx, 'Mía');
    setAside(ctx, theirs.id);
    setAside(ctx, mine.id, quill);

    expect(nextFor(ctx, 'quill', {}, now).text).toContain(
      `You set aside ${mine.id} for later; kiln set aside ${theirs.id} for later: otea claim <id> takes one up again.`,
    );
  });
});

// P7-R3-8: the person tapped Retomar and left a note «Retómala ya»; three minutes later the agent
// set the item aside again, with the note unanswered. P5-R3-8: after Retomar nothing told the
// agent to act, so it took its --later as failed and held off.
describe('setting aside an item the person wants now', () => {
  it('is refused while a note from the person waits for an answer, with the reply', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    claimItem(ctx, { id: along.id, actor: kiln }, now);
    leaveNote(ctx, { id: along.id, text: 'Retómala ya', actor: you, channel: 'ui' }, now);

    const refused = refusal(() =>
      releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now),
    );

    expect(refused.code).toBe('invalid_transition');
    expect(refused.message).toBe(
      `Not set aside ${along.id}: note 1 from the person is unanswered ("Retómala ya"). Answer it first: otea reply ${along.id} --note 1 "<your short answer>"`,
    );
    expect(setAsideOf(selectEvents(ctx.db, along.id))).toBeUndefined();
  });

  it('is refused once the person took it up again, unless the agent relays their newer words', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    resumeItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now);

    const refused = refusal(() =>
      releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now),
    );
    expect(refused.code).toBe('invalid_transition');
    expect(refused.message).toMatch(
      new RegExp(
        `^Not set aside ${along.id}: the person took it up again \\(Retomar, .+ UTC\\) after kiln set it aside: do it now\\. If they asked since to leave it for later, set it aside with their words: otea release ${along.id} --later --quote "<their words>" --from-message <id of their message in the Assistant view>$`,
      ),
    );

    const quote = 'Déjala otra vez para la semana que viene';
    releaseItem(ctx, { id: along.id, actor: kiln, later: true, quote }, now);
    expect(setAsideOf(selectEvents(ctx.db, along.id))?.by).toBe('kiln');
    expect(selectEvents(ctx.db, along.id).at(-1)?.data).toEqual({
      holder: 'kiln',
      cause: 'later',
      quote,
    });
  });

  it('counts a retake by a note too, once the note is answered', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    leaveNote(ctx, { id: along.id, text: 'Ya toca', actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id: along.id, actor: kiln }, now);
    replyNote(ctx, { id: along.id, note: 1, text: 'Voy', actor: kiln, channel: 'cli' }, now);

    const refused = refusal(() =>
      releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now),
    );
    expect(refused.message).toContain('the person took it up again (note 1, ');
  });

  it('lets the agent set it aside again once the item moved on since the retake', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = creature(ctx, 'Tortuga');
    setAside(ctx, along.id);
    resumeItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id: along.id, actor: kiln }, now);
    attachArt(ctx, along.id);
    handoffItem(ctx, { id: along.id, actor: kiln, channel: 'cli' }, now);
    approveItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id: along.id, actor: kiln }, now);

    releaseItem(ctx, { id: along.id, actor: kiln, later: true }, now);

    expect(setAsideOf(selectEvents(ctx.db, along.id))?.by).toBe('kiln');
  });

  it('tells the agent in next and show that the person took it up again', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    resumeItem(ctx, { id: along.id, actor: you, channel: 'ui' }, now);

    const answer = nextFor(ctx, 'kiln', {}, now);

    expect(answer.item).toBe(along.id);
    expect(answer.text).toMatch(
      /\nYour turn: do this step\.\nThe person took it up again \(Retomar, .+ UTC\): do it now\.\n/,
    );
    expect(itemNextText(ctx, requireItem(ctx.db, along.id), 'kiln', now)).toContain(
      'The person took it up again (Retomar, ',
    );
  });
});

describe('next with nothing to do', () => {
  it('names a set-aside item that stands in the person’s order, with the claim that takes it up', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const first = animating(ctx, 'Primera');
    const loose = animating(ctx, 'Suelta');
    setOrder(ctx, { collection: 'Criaturas', ids: [first.id], actor: you }, now);
    setAside(ctx, first.id);
    setAside(ctx, loose.id);

    const answer = nextFor(ctx, 'kiln', {}, now);

    expect(answer).toMatchObject({ item: null, idle: true });
    expect(answer.text).toContain(
      `You set aside ${first.id}, ${loose.id} for later. ${first.id} is number 1 in the order the person fixed on the Matrix: otea claim ${first.id} takes it up again.`,
    );
  });
});

// rc15 (u8, D-43e8e2): the person asked to drop an item that was set aside, then tapped Deshacer:
// it came back to the queue and a worker took it in seconds. Taking a discard back restores the
// item as it was, and it was set aside.
describe('a discard taken back', () => {
  it('leaves the item set aside, when the person undoes the move at once', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    const before = requireItem(ctx.db, along.id).state;
    dropItem(ctx, { id: along.id, actor: you, channel: 'ui', via: 'page', reason: 'no' }, now);

    undoMove(ctx, { id: along.id, from: before, actor: you, channel: 'ui' }, now);

    expect(setAsideOf(selectEvents(ctx.db, along.id))?.by).toBe('kiln');
    expect(offerableTo(ctx, 'kiln', now)(requireItem(ctx.db, along.id))).toBe(false);
  });

  it('leaves it set aside when the person reopens it later too', () => {
    const ctx = memoryContext();
    waitingBoard(ctx);
    const along = animating(ctx);
    setAside(ctx, along.id);
    dropItem(ctx, { id: along.id, actor: you, channel: 'ui', via: 'page', reason: 'no' }, now);

    reopenDropped(ctx, { id: along.id, actor: you, channel: 'ui' }, now);

    expect(setAsideOf(selectEvents(ctx.db, along.id))?.by).toBe('kiln');
  });
});
