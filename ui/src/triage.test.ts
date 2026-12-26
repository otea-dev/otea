import { afterEach, describe, expect, it } from 'vitest';
import type { Linked } from '../../src/core/board/engine.ts';
import { cambios, creatures, errores } from '../../src/core/board/testing.ts';
import { agent, ago, item, moved, NOW, officialType, you } from './derive/fixtures.ts';
import { setLanguage } from './i18n/i18n.ts';
import { approvalWaitWords } from './refusals.ts';
import { roundOf } from './rounds.ts';
import {
  approvalGate,
  askedFields,
  cardFigures,
  cardFiles,
  cardWords,
  deliveredFields,
  dragIntent,
  dragProgress,
  flightLift,
  HANDOVER,
  handoffOf,
  landArc,
  landOpacity,
  liftOpacity,
  pileLanding,
  pileOf,
  pileSide,
  pileView,
  plainLines,
  releaseDirection,
  resist,
  roundEvidence,
  stampShift,
  swipeThreshold,
  throwFade,
  throwTo,
  tiltOf,
  triagePlan,
  triageQueue,
  triCurrent,
  triDecide,
  triNext,
  triPile,
  triPlace,
  triReturn,
  triStart,
  triSync,
} from './triage.ts';
import type { Actor, Evidence, ItemEvent, Move } from './types.ts';
import { otherMoves, planMoves } from './views/detail/moves.ts';

const done: Move = { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none' };
const backWithReason: Move = { to: 'todo', by: 'human-ui', reasonRequired: true, turn: 'agent' };
const back: Move = { to: 'todo', by: 'human-ui', reasonRequired: false, turn: 'agent' };
const discard: Move = {
  to: 'discarded',
  by: 'human',
  reasonRequired: true,
  turn: 'none',
  closes: 'discarded',
};
const ask: Move = { to: 'needs_info', by: 'human', reasonRequired: false, turn: 'human' };

describe('triagePlan with open children', () => {
  const close = {
    to: 'done',
    by: 'human',
    reasonRequired: false,
    turn: 'none',
    closes: 'done',
    requires: ['children_closed'],
  } as Move;
  const rework = { to: 'building', by: 'human', reasonRequired: true, turn: 'agent' } as const;
  const children = { total: 3, open: 2, done: 1, discarded: 0 };
  const waits = { children };

  it('never swipes a move that waits for children, and names it as blocked', () => {
    expect(triagePlan([close, rework], waits)).toEqual({
      back: rework,
      blocked: [{ move: close, note: 'waits for 2 open children' }],
    });
  });

  it('never swipes a working state that waits for children either', () => {
    const review = {
      to: 'review',
      by: 'human',
      reasonRequired: false,
      turn: 'human',
      requires: ['children_closed'],
    } as Move;
    const approve = { to: 'approved', by: 'human', reasonRequired: false, turn: 'agent' } as const;

    expect(triagePlan([review, approve, rework], waits)).toEqual({
      forward: approve,
      back: rework,
      blocked: [{ move: review, note: 'waits for 2 open children' }],
    });
  });

  it('swipes it once every child is closed', () => {
    expect(triagePlan([close, rework], { children: { ...children, open: 0 } })).toEqual({
      forward: close,
      back: rework,
    });
  });
});

describe('triagePlan', () => {
  it('swipes right to the primary move and left to the move that sends the item back to an agent', () => {
    expect(triagePlan([done, backWithReason, discard])).toEqual({
      forward: done,
      back: backWithReason,
    });
  });

  it('never sends back with a move that keeps the turn with you or closes the item', () => {
    const plan = triagePlan([done, ask, discard]);
    expect(plan.forward).toBe(done);
    expect(plan.back).toBeUndefined();
  });

  // A Decisión at Diseñar offered only «Aprobar → Planificar» in Triage, while its page also had
  // «Mover a Hecho» (P7-R3-2): the card offers the item page's other moves too.
  it('offers the moves the item page offers, beside the swipes', () => {
    const plan: Move = { to: 'splanit__doing', by: 'human', reasonRequired: false, turn: 'agent' };
    const close: Move = {
      to: 'done',
      by: 'human',
      reasonRequired: false,
      turn: 'none',
      closes: 'done',
    };
    const again: Move = { to: 'sdesign__doing', by: 'human', reasonRequired: true, turn: 'agent' };
    const moves = [plan, close, again];
    const triaged = triagePlan(moves);
    expect(triaged).toEqual({ forward: plan, back: again, more: [close] });
    // The same as the item page's «Mover a …», never a rule of its own.
    const page = otherMoves(planMoves(moves, { own: false, word: (s) => s })).map((c) => c.move);
    expect(triaged.more).toEqual(page);
  });

  it('offers no other move that discards, that a swipe already makes, or that waits', () => {
    expect(triagePlan([done, ask, discard]).more).toEqual([ask]);
    // The way back that needs no reason is Devolver's, not a «Mover a …» of its own.
    expect(triagePlan([done, back]).more).toBeUndefined();
    const gate = { to: ['done', 'needs_info'], note: 'TAR-6 sigue sin terminar' };
    expect(triagePlan([done, ask, backWithReason], {}, gate).more).toBeUndefined();
  });

  it('leaves to the pick the other approvals of a decision that carry it', () => {
    const design: Move = { to: 'design', by: 'human', reasonRequired: false, turn: 'agent' };
    const refine: Move = { to: 'refine', by: 'human', reasonRequired: true, turn: 'agent' };
    const close: Move = { to: 'done', by: 'human', reasonRequired: false, turn: 'none' };
    const plan = triagePlan([design, close, refine], undefined, undefined, ['design', 'done']);
    expect(plan).toEqual({ pick: design, back: refine });
  });

  // A Pedido an agent drafts a board on closes when the person publishes that board in Studio. While
  // the draft waits, its page offers no close as done, and Triage offered one (P7, backlog).
  it('offers no close as done while the board a Pedido drafts waits, as its page', () => {
    const close: Move = {
      to: 'done',
      by: 'human',
      reasonRequired: false,
      turn: 'none',
      closes: 'done',
    };
    const again: Move = { to: 'sdo__doing', by: 'human', reasonRequired: true, turn: 'agent' };
    const plan = triagePlan([close, again], undefined, undefined, undefined, { draftWaits: true });
    expect(plan).toEqual({ back: again });
    const page = planMoves([close, again], { own: false, word: (s) => s, draftWaits: true });
    expect(page.primary).toBeNull();
    expect(otherMoves(page)).toEqual([]);
    // Another way on stays, as on the page; the close leaves the other moves too.
    const next: Move = { to: 'snext__doing', by: 'human', reasonRequired: false, turn: 'agent' };
    expect(
      triagePlan([next, close, again], undefined, undefined, undefined, { draftWaits: true }),
    ).toEqual({ forward: next, back: again });
    // Once published, or with no draft, it closes as before.
    expect(triagePlan([close, again])).toEqual({ forward: close, back: again });
  });

  it('has no forward when no move is primary', () => {
    expect(triagePlan([backWithReason, discard])).toEqual({ back: backWithReason });
  });

  it('does not use the forward move as the way back when it also hands the turn to an agent', () => {
    const ship: Move = { to: 'deploy', by: 'human', reasonRequired: false, turn: 'agent' };
    expect(triagePlan([ship, backWithReason])).toEqual({ forward: ship, back: backWithReason });
    expect(triagePlan([ship])).toEqual({ forward: ship });
  });

  it('never approves a decision by a gesture or a press: its approval goes through the pick', () => {
    const design: Move = { to: 'design', by: 'human', reasonRequired: false, turn: 'agent' };
    const refine: Move = { to: 'refine', by: 'human', reasonRequired: true, turn: 'agent' };
    const plan = triagePlan([design, refine], undefined, undefined, ['design']);
    expect(plan).toEqual({ pick: design, back: refine });
  });
});

describe('dragIntent', () => {
  it('waits until the pointer has moved past the slop', () => {
    expect(dragIntent(4, 3)).toBe('pending');
  });

  it('drags when the motion is mostly sideways, and leaves vertical motion to scrolling', () => {
    expect(dragIntent(14, 4)).toBe('drag');
    expect(dragIntent(-14, 4)).toBe('drag');
    expect(dragIntent(4, 14)).toBe('scroll');
    expect(dragIntent(10, -12)).toBe('scroll');
  });
});

describe('swipeThreshold', () => {
  it('is a third of the card, kept between 80 and 160 pixels', () => {
    expect(swipeThreshold(330)).toBe(99);
    expect(swipeThreshold(150)).toBe(80);
    expect(swipeThreshold(900)).toBe(160);
  });
});

describe('releaseDirection', () => {
  const width = 330;

  it('commits once the card is dragged past the threshold', () => {
    expect(releaseDirection({ dx: 100, vx: 0, width })).toBe('right');
    expect(releaseDirection({ dx: -120, vx: 0, width })).toBe('left');
  });

  it('snaps back when released before the threshold', () => {
    expect(releaseDirection({ dx: 60, vx: 0.1, width })).toBeUndefined();
    expect(releaseDirection({ dx: -98, vx: 0, width })).toBeUndefined();
  });

  it('commits a quick flick that has travelled far enough', () => {
    expect(releaseDirection({ dx: 48, vx: 0.8, width })).toBe('right');
    expect(releaseDirection({ dx: -48, vx: -0.8, width })).toBe('left');
  });

  it('ignores a flick that is too short or runs against the drag', () => {
    expect(releaseDirection({ dx: 20, vx: 1.2, width })).toBeUndefined();
    expect(releaseDirection({ dx: 60, vx: -0.9, width })).toBeUndefined();
  });
});

describe('dragProgress', () => {
  it('rises from 0 to 1 as the card nears the threshold, in either direction', () => {
    expect(dragProgress(0, 330)).toBe(0);
    expect(dragProgress(-49.5, 330)).toBe(0.5);
    expect(dragProgress(300, 330)).toBe(1);
  });
});

describe('the pass (triStart, triSync, triDecide)', () => {
  it('starts on the first card, nothing decided', () => {
    const s = triStart(['A', 'B', 'C']);
    expect(triCurrent(s)).toBe('A');
    expect(triNext(s)).toBe('B');
    expect(s.decided).toBe(0);
  });

  it('approving or sending back moves on and counts a decision', () => {
    const s = triDecide(triDecide(triStart(['A', 'B', 'C']), 'approve'), 'send');
    expect(triCurrent(s)).toBe('C');
    expect(s.decided).toBe(2);
  });

  it('Later sends the card to the end of the pass without deciding it', () => {
    const s = triDecide(triStart(['A', 'B', 'C']), 'later');
    expect(s.q).toEqual(['B', 'C', 'A']);
    expect(triCurrent(s)).toBe('B');
    expect(s.decided).toBe(0);
  });

  // D-c059c9: the counter stayed on «1 of 4» after Después, though the card on top was another.
  it('the counter moves on with Later: it names the card on top in the order they came', () => {
    let s = triStart(['A', 'B', 'C', 'D']);
    expect(triPlace(s)).toEqual({ at: 1, n: 4 });
    s = triDecide(s, 'later');
    expect(triPlace(s)).toEqual({ at: 2, n: 4 });
    s = triDecide(s, 'later');
    expect(triPlace(s)).toEqual({ at: 3, n: 4 });
    s = triDecide(s, 'approve');
    expect(triPlace(s)).toEqual({ at: 4, n: 4 });
    s = triDecide(s, 'approve');
    expect(triCurrent(s)).toBe('A');
    expect(triPlace(s)).toEqual({ at: 1, n: 4 });
  });

  it('the counter counts a review that joined, and forgets one that left', () => {
    let s = triSync(triStart(['A', 'B']), ['A', 'B', 'C']);
    expect(triPlace(s)).toEqual({ at: 1, n: 3 });
    s = triDecide(s, 'later');
    expect(triPlace(s)).toEqual({ at: 2, n: 3 });
    s = triSync(s, ['A', 'C']);
    expect(triCurrent(s)).toBe('C');
    expect(triPlace(s)).toEqual({ at: 2, n: 2 });
  });

  it('Later on the last card shows it again', () => {
    const s = triDecide(triStart(['A']), 'later');
    expect(triCurrent(s)).toBe('A');
  });

  it('ends once every card was decided', () => {
    const s = triDecide(triDecide(triStart(['A', 'B']), 'approve'), 'approve');
    expect(triCurrent(s)).toBeUndefined();
    expect(triNext(s)).toBeUndefined();
  });

  it('a new review joins the end of the pass', () => {
    const s = triSync(triStart(['A', 'B']), ['A', 'B', 'C']);
    expect(s.q).toEqual(['A', 'B', 'C']);
  });

  it('a card still to come that left the reviews (moved elsewhere) drops out', () => {
    const s = triSync(triDecide(triStart(['A', 'B', 'C']), 'approve'), ['C']);
    expect(s.q).toEqual(['A', 'C']);
    expect(triCurrent(s)).toBe('C');
  });

  it('keeps the same pass when nothing changed', () => {
    const s = triStart(['A', 'B']);
    expect(triSync(s, ['B', 'A'])).toBe(s);
  });
});

describe('triageQueue', () => {
  const bug = officialType('bug-triage');
  const ctx = (feed = [] as ReturnType<typeof moved>[]) => ({ now: NOW, feed, types: () => bug });

  it('lists the reviews, the one waiting longest first', () => {
    const items = [
      item({ id: 'B', state: 'verify', updatedAt: ago(10) }),
      item({ id: 'A', state: 'verify', updatedAt: ago(90) }),
      item({ id: 'X', state: 'fixing', turn: 'agent' }),
    ];
    expect(triageQueue(items, ctx())).toEqual(['A', 'B']);
  });

  it('leaves out questions and your own steps', () => {
    const items = [
      item({ id: 'Q', state: 'reported' }),
      item({ id: 'O', state: 'reported', createdBy: { kind: 'human', name: 'you' } }),
      item({ id: 'R', state: 'verify' }),
    ];
    const feed = [moved('Q', 'reported', agent('scout'), { reason: '¿Lo dejamos?' })];
    expect(triageQueue(items, ctx(feed))).toEqual(['R']);
  });
});

describe('roundOf', () => {
  it('is the first round until you send the item back with notes', () => {
    expect(roundOf(item({ id: 'A' }), [])).toBe(1);
  });

  it('adds a round for every time you sent it back with notes', () => {
    const feed = [
      moved('A', 'fixing', you, { reason: 'falta el anclaje' }),
      moved('A', 'verify', agent('mender')),
      moved('A', 'fixing', you, { reason: 'otra vez' }),
      moved('B', 'fixing', you, { reason: 'no es este' }),
      moved('A', 'verify', you),
    ];
    expect(roundOf(item({ id: 'A' }), feed)).toBe(3);
  });
});

describe('cardWords', () => {
  // D-d4b0cf: Review one by one read the first note of a handoff the agent had corrected.
  it('says the note the agent corrected after it handed in', () => {
    const event = (id: number, type: string, data: Record<string, unknown>): ItemEvent => ({
      id,
      type,
      actor: agent('mender'),
      at: ago(20 - id),
      data,
    });
    const view = {
      state: 'verify',
      events: [
        event(1, 'transitioned', { from: 'fixing', to: 'verify', note: '3 passed.' }),
        event(2, 'handoff_amended', { note: '2 passed.' }),
      ],
    };
    expect(handoffOf(view)).toEqual({ agent: 'mender', note: '2 passed.' });
  });

  it('names the agent that hands it to you, its words and the round', () => {
    const it0 = item({ id: 'A', state: 'verify' });
    const feed = [
      moved('A', 'fixing', you, { reason: 'falta' }),
      moved('A', 'verify', agent('mender'), { reason: 'Ya cruzan.' }),
    ];
    expect(cardWords(it0, feed)).toEqual({
      agent: 'mender',
      say: 'Ya cruzan.',
      round: 2,
      notes: true,
    });
  });

  // Truth audit (n2, D-730bcb): the card said «hands it to you in round 2, after your notes» of an
  // approved change an agent took back and handed in again after a clash: the person sent no notes.
  it('says a later round came after your notes only when you sent it back', () => {
    const move = (id: number, actor: Actor, data: Record<string, unknown>): ItemEvent => ({
      id,
      type: 'transitioned',
      actor,
      at: ago(20 - id),
      data,
    });
    const it0 = item({ id: 'A', state: 'verify', round: 2 });
    const handoff = (id: number) => move(id, agent('mender'), { from: 'fixing', to: 'verify' });
    const tookBack = [
      handoff(1),
      move(2, you, { from: 'verify', to: 'done' }),
      move(3, agent('mender'), { from: 'done', to: 'fixing', reason: 'clash with CAM-5' }),
      handoff(4),
    ];
    expect(cardWords(it0, [], { state: 'verify', events: tookBack })).not.toHaveProperty('notes');
    const sentBack = [handoff(1), move(2, you, { from: 'verify', to: 'fixing' }), handoff(3)];
    expect(cardWords(it0, [], { state: 'verify', events: sentBack })).toMatchObject({
      notes: true,
    });
    // A send-back the person took back with Deshacer never happened; one an agent relayed is not theirs.
    const undone = [
      handoff(1),
      move(2, you, { from: 'verify', to: 'fixing' }),
      move(3, you, { from: 'fixing', to: 'verify', undoes: 2 }),
      move(4, agent('mender'), { from: 'verify', to: 'fixing' }),
      handoff(5),
    ];
    expect(cardWords(it0, [], { state: 'verify', events: undone })).not.toHaveProperty('notes');
    const relayed = [
      handoff(1),
      move(2, you, { from: 'verify', to: 'fixing', via: 'sol' }),
      handoff(3),
    ];
    expect(cardWords(it0, [], { state: 'verify', events: relayed })).not.toHaveProperty('notes');
  });

  it('has no agent when nobody handed it over', () => {
    expect(cardWords(item({ id: 'A' }), [])).toEqual({ agent: null, say: '', round: 1 });
  });

  // D-9b5288 (s-real2): a round that only merges main into approved work read «after your notes».
  it('says a round that only merges main into approved work is one, not a send-back', () => {
    const handoff = (data: Record<string, unknown>): ItemEvent => ({
      id: 1,
      type: 'transitioned',
      actor: agent('mender'),
      at: ago(5),
      data: { from: 'fixing', to: 'verify', ...data },
    });
    const merge = { since: 'a1b2c3d', tip: 'e4f5a6b', joined: 'c7d8e9f', files: ['README.md'] };
    const it0 = item({ id: 'A', state: 'verify', round: 2 });
    expect(cardWords(it0, [], { state: 'verify', events: [handoff({ merge })] })).toMatchObject({
      agent: 'mender',
      round: 2,
      merge: true,
    });
    expect(cardWords(it0, [], { state: 'verify', events: [handoff({})] })).not.toHaveProperty(
      'merge',
    );
    expect(
      cardWords(it0, [], { state: 'verify', events: [handoff({ merge })] }),
    ).not.toHaveProperty('unchecked');
  });

  // D-e7ad72 (real-n2): the handoff recorded no merge, but the agent's return said it came back to
  // bring in what landed first (`waited`): the item page called it «main merged in», the card
  // «after your notes». Every surface reads the one reading in merge-round.ts.
  it('reads a round after an agent return that waited for landed work as a merge round', () => {
    const move = (id: number, actor: Actor, data: Record<string, unknown>): ItemEvent => ({
      id,
      type: 'transitioned',
      actor,
      at: ago(10 - id),
      data,
    });
    const it0 = item({ id: 'A', state: 'verify', round: 2 });
    const back = move(2, agent('mender'), { from: 'done', to: 'fixing', waited: ['B'] });
    const events = [
      move(1, agent('mender'), { from: 'fixing', to: 'verify' }),
      back,
      move(3, agent('mender'), { from: 'fixing', to: 'verify' }),
    ];
    expect(cardWords(it0, [], { state: 'verify', events })).toMatchObject({ merge: true });
    // The agent's return is all that says so: Otea checked nothing, and the card must not say more.
    expect(cardWords(it0, [], { state: 'verify', events })).toMatchObject({ unchecked: true });
    // The person's own send-back with notes in the same place is no merge round.
    const sent = move(2, you, { from: 'verify', to: 'fixing', reason: 'falta' });
    expect(
      cardWords(it0, [], { state: 'verify', events: [events[0], sent, events[2]] as ItemEvent[] }),
    ).not.toHaveProperty('merge');
  });

  it('says the round the step engine counts on a board (the server sends it)', () => {
    const feed = [moved('A', 'fixing', you, { reason: 'falta' })];
    expect(cardWords({ ...item({ id: 'A' }), round: 1 }, feed).round).toBe(1);
  });
});

describe('tiltOf', () => {
  it('tilts the card with the pull, never past a slight 3 degrees', () => {
    expect(tiltOf(0)).toBe(0);
    expect(tiltOf(100)).toBe(1);
    expect(tiltOf(-150)).toBe(-1.5);
    expect(tiltOf(900)).toBe(3);
    expect(tiltOf(-900)).toBe(-3);
  });
});

describe('resist', () => {
  it('follows the pointer toward a side that has a move', () => {
    expect(resist(120, true)).toBe(120);
    expect(resist(-80, true)).toBe(-80);
  });

  it('gives only a little toward a side with no move, like a rubber band', () => {
    expect(resist(50, false)).toBe(10);
    expect(resist(-50, false)).toBe(-10);
    expect(resist(600, false)).toBe(28);
    expect(resist(-600, false)).toBe(-28);
  });
});

describe('throwTo', () => {
  it('throws the card on past where it was let go, to its side', () => {
    expect(throwTo('right', 160)).toBe(300);
    expect(throwTo('left', -130)).toBe(-270);
  });

  it('throws a card decided by a button (not dragged) a fixed way', () => {
    expect(throwTo('right', 0)).toBe(220);
    expect(throwTo('left', 0)).toBe(-220);
  });
});

describe('throwFade', () => {
  it('keeps the card whole while it leaves, then lets it go before it lands', () => {
    expect(throwFade(0)).toBe(1);
    expect(throwFade(0.2)).toBe(1);
    expect(throwFade(0.5)).toBeGreaterThan(0);
    expect(throwFade(0.5)).toBeLessThan(1);
    expect(throwFade(0.85)).toBe(0);
    expect(throwFade(1)).toBe(0);
  });

  it('never comes back once fading', () => {
    let last = 1;
    for (let k = 0; k <= 1; k += 0.05) {
      expect(throwFade(k)).toBeLessThanOrEqual(last);
      last = throwFade(k);
    }
  });
});

describe('stampShift', () => {
  // A phone: 390 wide, the card 16 to 374, the stamp 150 wide.
  const view = 390;
  const card = { left: 16, width: 358 };

  it('leaves the stamp where it is while it is on the screen', () => {
    expect(stampShift('right', { at: 20, width: 150 }, card, 100, view)).toBe(0);
    expect(stampShift('left', { at: 188, width: 150 }, card, -100, view)).toBe(0);
  });

  it('keeps the approve stamp on the screen as the card is pulled off to the right', () => {
    // 16 + 20 + 200 + 150 = 386, past 390 - 10 by 6.
    expect(stampShift('right', { at: 20, width: 150 }, card, 200, view)).toBe(-6);
  });

  it('keeps the send-back stamp on the screen as the card is pulled off to the left', () => {
    // 16 + 188 - 200 = 4, short of 10 by 6.
    expect(stampShift('left', { at: 188, width: 150 }, card, -200, view)).toBe(6);
  });

  it('never moves the stamp off its card', () => {
    expect(stampShift('right', { at: 20, width: 150 }, card, 340, view)).toBe(-14);
    expect(stampShift('left', { at: 188, width: 150 }, card, -340, view)).toBe(14);
  });
});

describe('triReturn and a decision taken back', () => {
  it('brings a decided card back on top, undecided', () => {
    const s = triDecide(triDecide(triStart(['A', 'B', 'C']), 'approve'), 'send');
    const r = triReturn(s, 'A');
    expect(r.q).toEqual(['B', 'A', 'C']);
    expect(triCurrent(r)).toBe('A');
    expect(r.decided).toBe(1);
  });

  it('leaves the pass as it is for a card not decided', () => {
    const s = triDecide(triStart(['A', 'B']), 'approve');
    expect(triReturn(s, 'B')).toBe(s);
    expect(triReturn(s, 'Z')).toBe(s);
  });

  it('a decided card that left the reviews and comes back (Deshacer) returns on top', () => {
    const decided = triDecide(triStart(['A', 'B', 'C']), 'approve');
    const left = triSync(decided, ['B', 'C']);
    expect(left.gone).toEqual(['A']);
    expect(triCurrent(left)).toBe('B');
    const back = triSync(left, ['A', 'B', 'C']);
    expect(triCurrent(back)).toBe('A');
    expect(back.decided).toBe(0);
    expect(back.gone).toEqual([]);
  });

  it('a decided card still listed while its move lands is not brought back', () => {
    const decided = triDecide(triStart(['A', 'B']), 'approve');
    const s = triSync(decided, ['A', 'B']);
    expect(triCurrent(s)).toBe('B');
    expect(s.decided).toBe(1);
  });
});

describe('the piles (which pile a move goes to, and what each holds)', () => {
  it('an approval goes on the approved pile, a send-back on the sent-back one, Later on none', () => {
    expect(pileOf('approve')).toBe('approved');
    expect(pileOf('send')).toBe('sent');
    expect(pileOf('later')).toBeUndefined();
  });

  it('each pile sits on the side its card is thrown to: approved right, sent back left', () => {
    expect(pileSide('approved')).toBe('right');
    expect(pileSide('sent')).toBe('left');
  });

  it('a pass starts with both piles empty', () => {
    const s = triStart(['A', 'B']);
    expect(triPile(s, 'approved')).toEqual([]);
    expect(triPile(s, 'sent')).toEqual([]);
  });

  it('a decided card lands on its pile with the step it went to, newest on top', () => {
    let s = triStart(['A', 'B', 'C', 'D', 'E']);
    s = triDecide(s, 'approve', 'done');
    s = triDecide(s, 'send', 'todo');
    s = triDecide(s, 'approve', 'done');
    s = triDecide(s, 'later');
    s = triDecide(s, 'approve', 'shipped');
    expect(triPile(s, 'approved')).toEqual([
      { id: 'E', pile: 'approved', to: 'shipped' },
      { id: 'C', pile: 'approved', to: 'done' },
      { id: 'A', pile: 'approved', to: 'done' },
    ]);
    expect(triPile(s, 'sent')).toEqual([{ id: 'B', pile: 'sent', to: 'todo' }]);
  });

  it('the piles count what was decided, never what was left for later', () => {
    let s = triStart(['A', 'B', 'C']);
    s = triDecide(s, 'approve', 'done');
    s = triDecide(s, 'later');
    s = triDecide(s, 'send', 'todo');
    expect(triPile(s, 'approved').length + triPile(s, 'sent').length).toBe(s.decided);
  });

  it('a card taken back (Deshacer, a failed move) leaves its pile', () => {
    let s = triStart(['A', 'B', 'C']);
    s = triDecide(s, 'approve', 'done');
    s = triDecide(s, 'send', 'todo');
    const r = triReturn(s, 'A');
    expect(triPile(r, 'approved')).toEqual([]);
    expect(triPile(r, 'sent')).toEqual([{ id: 'B', pile: 'sent', to: 'todo' }]);
  });

  it('a card that left the reviews and comes back leaves its pile too', () => {
    const decided = triDecide(triStart(['A', 'B']), 'send', 'todo');
    const left = triSync(decided, ['B']);
    expect(triPile(left, 'sent')).toHaveLength(1);
    const back = triSync(left, ['A', 'B']);
    expect(triPile(back, 'sent')).toEqual([]);
  });
});

describe('pileView', () => {
  const entries = ['F', 'E', 'D', 'C', 'B', 'A'].map((id) => ({
    id,
    pile: 'approved' as const,
    to: 'done',
  }));

  it('shows a short pile whole', () => {
    expect(pileView(entries.slice(0, 3), 5)).toEqual({ shown: entries.slice(0, 3), more: 0 });
  });

  it('shows the newest of a tall pile and counts the rest under them', () => {
    expect(pileView(entries, 4)).toEqual({ shown: entries.slice(0, 4), more: 2 });
  });
});

describe('pileLanding', () => {
  const card = { left: 500, top: 200, width: 760, height: 400 };
  const pile = { left: 1300, top: 240, width: 260, height: 0 };

  it('brings the card down to the pile width, its top on the pile top', () => {
    const at = pileLanding(card, pile);
    expect(at.scale).toBeCloseTo(260 / 760);
    // Centres line up: 500 + 380 + x = 1300 + 130.
    expect(at.x).toBeCloseTo(550);
    // The scaled card's top on the pile's top: 200 + 200 + y - 200 * scale = 240.
    expect(at.y).toBeCloseTo(240 - 400 + 200 * (260 / 760));
  });

  it('lands to the left for a pile on the left', () => {
    const at = pileLanding(card, { left: 140, top: 240, width: 260, height: 0 });
    expect(at.x).toBeLessThan(0);
  });

  it('never grows a card onto a pile wider than it', () => {
    expect(pileLanding(card, { ...pile, width: 900 }).scale).toBe(1);
  });
});

describe('the handover between a flying card and its pile entry', () => {
  const T = 560;

  it('keeps a landing card fully opaque until its last 80 ms', () => {
    expect(HANDOVER).toBe(80);
    expect(landOpacity(0, T)).toBe(1);
    expect(landOpacity(0.5, T)).toBe(1);
    expect(landOpacity((T - HANDOVER) / T, T)).toBe(1);
  });

  it('crossfades out over the last 80 ms, gone as it sits on its entry', () => {
    const mid = landOpacity((T - HANDOVER / 2) / T, T);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(landOpacity(1, T)).toBe(0);
  });

  it('a card taken back off its pile is the landing reversed: opaque after its first 80 ms', () => {
    for (const k of [0, 0.05, 0.1, 0.143, 0.3, 0.9, 1]) {
      expect(liftOpacity(k, T)).toBeCloseTo(landOpacity(1 - k, T));
    }
    expect(liftOpacity(0, T)).toBe(0);
    expect(liftOpacity(HANDOVER / T, T)).toBe(1);
  });

  it('lifts the card off the stack at once and keeps it lifted while it flies', () => {
    expect(flightLift(0, T)).toBe(0);
    expect(flightLift(HANDOVER / T, T)).toBe(1);
    expect(flightLift(0.5, T)).toBe(1);
  });

  it('a card already held (dragged) flies on lifted from its first frame', () => {
    expect(flightLift(0, T, 1)).toBe(1);
  });

  it('settles it flat only as it lands', () => {
    expect(flightLift((T - HANDOVER) / T, T)).toBe(1);
    expect(flightLift(1, T)).toBe(0);
  });

  it('carries the card over the pile heading: no rise at either end, the most halfway', () => {
    expect(landArc(0)).toBe(0);
    expect(landArc(1)).toBeCloseTo(0);
    expect(landArc(0.5)).toBeGreaterThan(landArc(0.25));
    expect(landArc(0.5)).toBeGreaterThan(landArc(0.75));
    expect(landArc(0.5)).toBeGreaterThan(0);
  });
});

// ---- what a card shows of the round under review (the current round, what it delivered) ----

let eid = 100;
const ev = (
  type: string,
  at: string,
  data: Record<string, unknown>,
  actor: ItemEvent['actor'] = { kind: 'agent', name: 'kiln' },
): ItemEvent => ({ id: ++eid, type, actor, at, data });
const proof = (id: number, at: string, o: Partial<Evidence> = {}): Evidence => ({
  id,
  itemId: 'C-1',
  role: 'single',
  module: 'eart',
  kind: 'image',
  filename: `f${id}.png`,
  contentType: 'image/png',
  size: 1,
  sha256: '',
  caption: null,
  createdAt: at,
  actor: { kind: 'agent', name: 'kiln' },
  channel: 'cli',
  ...o,
});
const T = (h: number) => `2026-01-01T${String(h).padStart(2, '0')}:00:00Z`;

describe('roundEvidence: the files of the round under review', () => {
  it('keeps only what came after the step’s round began, never an earlier round’s', () => {
    const view = {
      state: 'sfix__review',
      createdAt: T(0),
      events: [
        ev('created', T(0), { state: 'sfix' }, you),
        ev('transitioned', T(2), { from: 'sfix', to: 'sfix__review' }),
        ev('transitioned', T(3), { from: 'sfix__review', to: 'sfix', reason: 'otra' }, you),
        ev('transitioned', T(5), { from: 'sfix', to: 'sfix__review' }),
      ],
      evidence: [proof(1, T(1)), proof(2, T(4))],
    };
    expect(roundEvidence(view).map((e) => e.id)).toEqual([2]);
  });

  it('never shows an earlier step’s files on a later step’s review', () => {
    const view = {
      state: 'sfinal__review',
      createdAt: T(0),
      events: [
        ev('created', T(0), { state: 'ssketch' }, you),
        ev('transitioned', T(2), { from: 'ssketch', to: 'ssketch__review' }),
        ev('transitioned', T(3), { from: 'ssketch__review', to: 'sfinal' }, you),
        ev('transitioned', T(5), { from: 'sfinal', to: 'sfinal__review' }),
      ],
      evidence: [proof(1, T(1)), proof(2, T(4))],
    };
    expect(roundEvidence(view).map((e) => e.id)).toEqual([2]);
  });

  // The notice beside Aprobar counts every file of the round: a card that dropped the optional ones
  // warned of files it had not shown.
  it('keeps every file the agent delivered, in a part the step asks for or not, never yours', () => {
    const def = creatures();
    const view = {
      state: 'sconcept__review',
      createdAt: T(0),
      events: [
        ev('created', T(0), { state: 'sconcept' }, you),
        ev('transitioned', T(5), { from: 'sconcept', to: 'sconcept__review' }),
      ],
      evidence: [
        proof(1, T(1), { module: 'eref', actor: you }),
        proof(2, T(3), { module: null }),
        proof(3, T(4), { module: 'eart' }),
      ],
    };
    expect(roundEvidence(view, def).map((e) => e.id)).toEqual([2, 3]);
  });

  it('keeps every file of an item whose states are not a board’s steps', () => {
    const view = {
      state: 'verify',
      createdAt: T(0),
      events: [ev('transitioned', T(5), { from: 'fixing', to: 'verify' })],
      evidence: [proof(1, T(1)), proof(2, T(4))],
    };
    expect(roundEvidence(view).map((e) => e.id)).toEqual([1, 2]);
  });
});

describe('cardFigures: the images a card shows', () => {
  // The line beside Aprobar counts the same bytes once: the card names them once.
  it('names a file attached twice once', () => {
    const log = { contentType: 'text/plain', sha256: 'same' };
    const { files } = cardFiles([proof(1, T(1), log), proof(2, T(2), log)]);
    expect(files.map((e) => e.id)).toEqual([1]);
    const shot = { sha256: 'shot' };
    const twice = cardFiles([proof(3, T(1), shot), proof(4, T(2), shot)]);
    expect([...twice.figures, ...twice.files]).toHaveLength(1);
  });

  it('keeps a before and an after that came out the same', () => {
    const { figures } = cardFiles([
      proof(1, T(1), { role: 'before', sha256: 'x' }),
      proof(2, T(2), { role: 'after', sha256: 'x' }),
    ]);
    expect(figures.map((e) => e.id)).toEqual([1, 2]);
  });

  it('leaves no file of the round unnamed, a third picture included', () => {
    const { figures, files } = cardFiles([proof(1, T(1)), proof(2, T(2)), proof(3, T(3))]);
    expect([...figures, ...files].map((e) => e.id).sort()).toEqual([1, 2, 3]);
  });

  it('shows the newest two, newest first', () => {
    const shown = cardFigures([proof(1, T(1)), proof(2, T(2)), proof(3, T(3))]);
    expect(shown.map((e) => e.id)).toEqual([3, 2]);
  });

  it('shows the newest before and the newest after, in that order', () => {
    const shown = cardFigures([
      proof(1, T(1), { role: 'before' }),
      proof(2, T(2), { role: 'after' }),
      proof(3, T(3), { role: 'before' }),
      proof(4, T(4), { role: 'after' }),
      proof(5, T(5)),
    ]);
    expect(shown.map((e) => e.id)).toEqual([3, 4]);
  });

  it('leaves out what is not an image', () => {
    expect(cardFigures([proof(1, T(1), { contentType: 'text/x-diff' })])).toEqual([]);
  });

  // D-77eaf0: a change of the phone's page showed the phone's BEFORE beside the desk's AFTER, which
  // judges nothing. The pair is of one viewport, the phone's first.
  it('pairs a before and an after of one viewport, the phone’s first, never a phone before with a desk after', () => {
    const shown = cardFigures([
      proof(1, T(1), { role: 'before', filename: 'antes-390.png' }),
      proof(2, T(2), { role: 'before', filename: 'antes-1000.png' }),
      proof(3, T(3), { role: 'after', filename: 'despues-1280.png' }),
      proof(4, T(4), { role: 'after', filename: 'despues-390.png' }),
    ]);
    expect(shown.map((e) => e.filename)).toEqual(['antes-390.png', 'despues-390.png']);
  });

  it('shows the newest pair of the viewport when a round brought it again', () => {
    const shown = cardFigures([
      proof(1, T(1), { role: 'before', filename: 'antes-390.png' }),
      proof(2, T(2), { role: 'after', filename: 'despues-390.png' }),
      proof(3, T(3), { role: 'before', filename: 'antes-390.png' }),
      proof(4, T(4), { role: 'after', filename: 'despues-390.png' }),
    ]);
    expect(shown.map((e) => e.id)).toEqual([3, 4]);
  });
});

describe('handoffOf: who handed the round in, and its note', () => {
  it('reads the handoff’s note, which a board keeps apart from the reason', () => {
    const view = {
      state: 'sfix__review',
      events: [
        ev('transitioned', T(2), { from: 'sfix', to: 'sfix__review', note: 'Viejo.' }),
        ev('transitioned', T(3), { from: 'sfix__review', to: 'sfix', reason: 'otra' }, you),
        ev('transitioned', T(5), { from: 'sfix', to: 'sfix__review', note: ' Ya cruzan. ' }),
      ],
    };
    expect(handoffOf(view)).toEqual({ agent: 'kiln', note: 'Ya cruzan.' });
  });

  it('reads the reason when the move carries no note, and nothing when you moved it', () => {
    const said = {
      state: 'verify',
      events: [ev('transitioned', T(1), { to: 'verify', reason: 'Listo.' })],
    };
    expect(handoffOf(said)).toEqual({ agent: 'kiln', note: 'Listo.' });
    const mine = { state: 'verify', events: [ev('transitioned', T(1), { to: 'verify' }, you)] };
    expect(handoffOf(mine)).toBeNull();
  });
});

describe('deliveredFields: the fields the step hands in, with their values', () => {
  it('lists the step’s handed fields that hold a value, by their names', () => {
    const def = cambios();
    const view = { state: 'sanalyse__review', fields: { fplan: 'Tres pasos.', fwhat: 'x' } };
    expect(deliveredFields(def, view, (_f, v) => v)).toEqual([
      { ref: 'fplan', name: 'Plan', value: 'Tres pasos.' },
    ]);
    expect(deliveredFields(def, { ...view, fields: { fplan: ' ' } }, (_f, v) => v)).toEqual([]);
  });

  // Review one by one approved without the request on the card.
  it('lists what was asked, the creation form’s fields, apart from what the step hands in', () => {
    const def = cambios();
    def.parts.fmine = { id: 'fmine', name: 'Lo hago yo', kind: 'yesno', hint: '', options: [] };
    def.form.push({ ref: 'fmine', required: false });
    const fields = { fwhat: '**Tono** neutro', fplan: 'Uno.', fmine: 'no' };
    const view = { state: 'sanalyse__review', fields };
    expect(askedFields(def, view, (_f, v) => v)).toEqual([
      { ref: 'fwhat', name: 'Qué cambia', value: 'Tono neutro' },
    ]);
  });

  // The card read a Brief raw: «**Problema:**» with its asterisks (P7-11). A long field is Markdown:
  // the card reads its lines without the marks, in the same four lines.
  it('reads a long field without its Markdown marks', () => {
    const def = cambios();
    const view = {
      state: 'sanalyse__review',
      fields: {
        fplan:
          '## Plan\n\n**Problema:** nadie sabe qué _hizo_ el equipo.\n\n- uno con `user_name`\n+ dos\n\n| A | B |\n|---|---|\n| 1 | 2 |',
      },
    };
    expect(deliveredFields(def, view, (_f, v) => v)).toEqual([
      {
        ref: 'fplan',
        name: 'Plan',
        value:
          'Plan\nProblema: nadie sabe qué hizo el equipo.\n· uno con user_name\n+ dos\nA · B\n1 · 2',
      },
    ]);
  });

  it('reads an option’s costs with a minus, not as bullets', () => {
    expect(plainLines('### A · Una (recomendada)\n+ rápida\n- cara', { signs: true })).toBe(
      'A · Una (recomendada)\n+ rápida\n− cara',
    );
  });

  it('says a choice in its words', () => {
    const view = { state: 'striage__review', fields: { fcat: 'cgame' } };
    expect(deliveredFields(errores(), view, (f, v) => `${f}:${v}`)).toEqual([
      { ref: 'fcat', name: 'Categoría', value: 'fcat:cgame' },
    ]);
  });
});

describe('approvalGate: why Aprobar waits, before it is tried', () => {
  const open = { id: 'TAR-6', board: 'Tareas de repo', step: 'Implementar', closed: false };
  const done = { id: 'TAR-5', board: 'Tareas de repo', closed: true };
  const block = (parts: Linked[]) => ({
    parts,
    partsBoard: 'Tareas de repo',
    blockers: [],
    blocking: [],
    notes: [],
    gates: null,
    branch: null,
  });

  it('holds the approvals of a review whose step waits for a part still open', () => {
    const gate = approvalGate(cambios(), { state: 'sexec__review', board: block([done, open]) });
    expect(gate?.to).toEqual(['done']);
    expect(gate?.missing).toEqual([
      {
        ref: 'wait:parts',
        name: 'Tareas de repo',
        reason: 'open',
        fresh: false,
        open: [open],
        total: 2,
      },
    ]);
  });

  it('holds nothing once the parts are finished, or on a step that waits for none', () => {
    const finished = { state: 'sexec__review', board: block([done]) };
    expect(approvalGate(cambios(), finished)).toBeUndefined();
    const other = { state: 'sanalyse__review', board: block([open]) };
    expect(approvalGate(cambios(), other)).toBeUndefined();
  });
});

describe('triagePlan with a gate', () => {
  const next: Move = { to: 'done', by: 'human', reasonRequired: false, turn: 'none' };
  const sendBack: Move = { to: 'sexec', by: 'human', reasonRequired: true, turn: 'agent' };

  it('never swipes an approval the board would refuse, and says why', () => {
    const gate = { to: ['done'], note: 'TAR-6 sigue sin terminar' };
    expect(triagePlan([next, sendBack], {}, gate)).toEqual({
      back: sendBack,
      blocked: [{ move: next, note: 'TAR-6 sigue sin terminar' }],
    });
  });
});

describe('approvalWaitWords: the gate in the language on screen', () => {
  afterEach(() => setLanguage('en'));

  it('says the part is still not finished, never that it was reopened', () => {
    const missing = [
      {
        ref: 'wait:parts',
        name: 'Tareas de repo',
        reason: 'open' as const,
        fresh: false,
        open: [{ id: 'TAR-6', board: 'Tareas de repo', step: 'Implementar', closed: false }],
        total: 1,
      },
    ];
    setLanguage('es');
    expect(approvalWaitWords(missing)).toBe(
      'Aún no se puede aprobar: su parte TAR-6 («Implementar») sigue sin terminar.',
    );
    setLanguage('en');
    expect(approvalWaitWords(missing)).toBe(
      'Not approvable yet: its part TAR-6 (“Implementar”) is not finished.',
    );
  });
});
