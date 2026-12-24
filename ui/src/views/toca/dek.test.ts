import { afterEach, describe, expect, it } from 'vitest';
import type { FeedEvent } from '../../activity.ts';
import { agent, ago, item, MIN, moved, NOW, officialType, you } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { atascoDek, oldestWaiting, quietOnes, tocaDek } from './dek.ts';
import { todayCounts } from './today.ts';
import { numberWord, sinceText, spanText } from './words.ts';

afterEach(() => setLanguage('en'));

const bug = officialType('bug-triage');
const ctx = (items = [item({ id: 'A' })]) => ({ now: NOW, items, types: () => bug });

describe('words', () => {
  it('writes counts as words up to thirteen, then as digits', () => {
    setLanguage('es');
    expect(numberWord(1)).toBe('una');
    expect(numberWord(3, true)).toBe('Tres');
    expect(numberWord(13)).toBe('trece');
    expect(numberWord(14)).toBe('14');
    setLanguage('en');
    expect(numberWord(5)).toBe('five');
  });

  it('says how long, the way a person does', () => {
    setLanguage('es');
    expect(spanText(12 * MIN)).toBe('12 min');
    expect(spanText(130 * MIN)).toBe('2 h');
    expect(spanText(3 * 1440 * MIN)).toBe('3 días');
    expect(sinceText(20_000)).toBe('desde hace un momento');
    expect(sinceText(14 * MIN)).toBe('desde hace 14 min');
    expect(sinceText(120 * MIN)).toBe('desde hace 2 h');
    expect(sinceText(1500 * MIN)).toBe('desde ayer');
    expect(sinceText(3 * 1440 * MIN)).toBe('desde hace 3 días');
  });
});

describe('what happened today', () => {
  it('counts what agents handed you, what you approved and what you sent back with notes', () => {
    const items = [
      item({ id: 'A', state: 'verify' }),
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
      item({ id: 'C', state: 'fixed', turn: 'none' }),
      item({ id: 'D', state: 'rejected', turn: 'none' }),
    ];
    const feed = [
      moved('A', 'verify', agent('mender'), { minutes: 50 }),
      moved('A', 'verify', agent('mender'), { minutes: 60 * 30 }), // yesterday
      moved('B', 'fixing', agent('kiln'), { minutes: 40, from: 'accepted' }), // not to you
      moved('B', 'fixing', you, { minutes: 30, from: 'verify', reason: 'Falta el carro.' }),
      moved('C', 'fixed', you, { minutes: 20, from: 'verify' }),
      moved('D', 'rejected', you, { minutes: 5, from: 'reported' }), // discarded: neither
      moved('B', 'fixing', you, { minutes: 4, from: 'needs_info', reason: 'migrate' }), // a reading
      moved('C', 'fixed', you, { minutes: 3, from: 'verify', reason: 'migrate' }), // a reading
    ];
    expect(todayCounts(feed, ctx(items))).toEqual({ handed: 1, approved: 1, sent: 1 });
  });

  // P1-F2: an agent can relay a decision with any quote, and Otea cannot check the person said it.
  // It is shown as relayed and never adds to what you approved or sent back.
  it('never counts a relayed decision as something you approved or sent back', () => {
    const items = [
      item({ id: 'A', state: 'accepted', turn: 'agent' }),
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
      item({ id: 'C', state: 'fixed', turn: 'none' }),
    ];
    const as = { actor: { kind: 'human' as const, name: 'human' }, via: 'orch-a' };
    const feed = [
      moved('A', 'verify', agent('mender'), { minutes: 60 }),
      moved('A', 'accepted', as.actor, { minutes: 50, from: 'verify', via: as.via }),
      moved('B', 'verify', agent('mender'), { minutes: 40 }),
      moved('B', 'fixing', as.actor, { minutes: 30, from: 'verify', via: as.via }),
      moved('C', 'verify', agent('mender'), { minutes: 20 }),
      moved('C', 'fixed', you, { minutes: 10, from: 'verify' }),
    ];
    expect(todayCounts(feed, ctx(items))).toEqual({ handed: 3, approved: 1, sent: 0 });
  });

  // A send-back made with review comments only has no reason of its own; an approval may carry a
  // note. The way the move goes tells them apart, not whether it has words.
  it('counts a send-back with only review comments, and an approval with a note as approved', () => {
    const items = [
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
      item({ id: 'F', state: 'fixing', turn: 'agent' }),
      item({ id: 'E', state: 'accepted', turn: 'agent' }),
    ];
    const feed = [
      moved('B', 'fixing', you, { minutes: 30, from: 'verify' }),
      moved('F', 'fixing', you, { minutes: 25, from: 'verify' }),
      moved('E', 'accepted', you, { minutes: 20, from: 'reported', reason: 'Bien visto.' }),
    ];
    expect(todayCounts(feed, ctx(items))).toEqual({ handed: 0, approved: 1, sent: 2 });
  });

  // P4-F4: Marcar hecho on your own step is a to-do you did, not an agent's work you approved.
  it('does not count work you did yourself as an approval, only what an agent handed you', () => {
    const items = [
      item({ id: 'M', state: 'fixed', turn: 'none' }),
      item({ id: 'N', state: 'fixed', turn: 'none' }),
      item({ id: 'P', state: 'fixed', turn: 'none' }),
    ];
    const made = (itemId: string, state: string): FeedEvent => ({
      ...moved(itemId, state, you, { minutes: 90 }),
      type: 'created',
      data: { state },
    });
    const feed = [
      // M: created on your own step and marked done by you.
      made('M', 'verify'),
      moved('M', 'fixed', you, { minutes: 20, from: 'verify' }),
      // N: an agent handed it to you, then you approved it.
      made('N', 'fixing'),
      moved('N', 'verify', agent('mender'), { minutes: 60, from: 'fixing' }),
      moved('N', 'fixed', you, { minutes: 15, from: 'verify' }),
      // P: you moved it to another step of yours first, then marked it done.
      made('P', 'fixing'),
      moved('P', 'verify', you, { minutes: 60, from: 'fixing' }),
      moved('P', 'fixed', you, { minutes: 10, from: 'verify' }),
    ];
    expect(todayCounts(feed, ctx(items)).approved).toBe(1);
  });

  // Truth audit (u6, D-bf3c97): an item the assistant filed straight onto a step of yours (a bug put on
  // Triage from Talk) is no agent's work handed over; triaging it is your own step, not an approval.
  it('does not count your step on an item an agent filed there as an approval', () => {
    const items = [item({ id: 'T', state: 'accepted', turn: 'agent' })];
    const filed = {
      ...moved('T', 'reported', agent('assistant'), { minutes: 30 }),
      type: 'created' as const,
      data: { state: 'reported' },
    };
    const feed = [filed, moved('T', 'accepted', you, { minutes: 5, from: 'reported' })];
    expect(todayCounts(feed, ctx(items)).approved).toBe(0);
  });

  // A publish or a migrate between an agent's handoff and your approval is not you taking the item:
  // the approval still counts.
  it('still counts an approval after a publish or a migrate moved the item in between', () => {
    const items = [
      item({ id: 'Q', state: 'fixed', turn: 'none' }),
      item({ id: 'R', state: 'fixed', turn: 'none' }),
      item({ id: 'S', state: 'fixed', turn: 'none' }),
    ];
    const published = moved('Q', 'verify', you, { minutes: 40, from: 'verify', reason: 'publish' });
    const closing = moved('S', 'verify', you, { minutes: 40, from: 'verify' });
    closing.data.published_board = 'b1';
    const feed = [
      moved('Q', 'verify', agent('mender'), { minutes: 60, from: 'fixing' }),
      published,
      moved('Q', 'fixed', you, { minutes: 15, from: 'verify' }),
      moved('R', 'verify', agent('mender'), { minutes: 60, from: 'fixing' }),
      moved('R', 'verify', you, { minutes: 40, from: 'verify', reason: 'migrate' }),
      moved('R', 'fixed', you, { minutes: 15, from: 'verify' }),
      moved('S', 'verify', agent('mender'), { minutes: 60, from: 'fixing' }),
      closing,
      moved('S', 'fixed', you, { minutes: 15, from: 'verify' }),
    ];
    expect(todayCounts(feed, ctx(items)).approved).toBe(3);
  });

  it('never counts publishing a board as an approval: neither the Pedido it closes nor the items it moves', () => {
    const items = [item({ id: 'C', state: 'fixed', turn: 'none' })];
    const closed = moved('C', 'fixed', you, {
      from: 'verify',
      reason: 'Publicado el tablero Menú',
    });
    closed.data.published_board = 'b1';
    const feed = [closed, moved('C', 'fixed', you, { from: 'verify', reason: 'publish' })];
    expect(todayCounts(feed, ctx(items))).toEqual({ handed: 0, approved: 0, sent: 0 });
  });

  it('never counts a move of Otea’s own as yours: closing what an agent moved, giving one back', () => {
    const items = [
      item({ id: 'A', state: 'fixed', turn: 'none' }),
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
    ];
    const otea = { kind: 'otea' as const, name: 'otea' };
    const feed = [
      moved('A', 'verify', agent('mender'), { minutes: 60, from: 'fixing' }),
      moved('A', 'fixed', otea, { minutes: 50, from: 'verify' }),
      moved('B', 'verify', agent('mender'), { minutes: 40, from: 'fixing' }),
      moved('B', 'fixing', otea, { minutes: 30, from: 'verify' }),
    ];
    expect(todayCounts(feed, ctx(items))).toEqual({ handed: 2, approved: 0, sent: 0 });
  });
});

describe('the dek of Te toca', () => {
  it('says how many wait for you, since when the oldest, and what the agents handed over', () => {
    setLanguage('es');
    const items = [
      item({ id: 'A', updatedAt: ago(14) }),
      item({ id: 'B', updatedAt: ago(130) }),
      item({
        id: 'C',
        turn: 'agent',
        state: 'fixing',
        expiredLease: { holder: 'kiln', expiresAt: ago(20) },
      }),
      item({ id: 'D', turn: 'agent', state: 'fixing' }),
    ];
    expect(oldestWaiting(items, NOW)).toBe(130 * MIN);
    expect(tocaDek(items, 5, NOW)).toEqual({
      lead: 'Tres cosas te esperan; la más antigua, desde hace 2 h.',
      handed: { before: 'Los agentes entregaron ', n: 'cinco', after: ' hoy.' },
    });
    expect(tocaDek([items[0] as never], 1, NOW).lead).toBe('Una cosa te espera desde hace 14 min.');
    expect(tocaDek([], 0, NOW)).toEqual({
      lead: 'Nada te espera.',
      handed: { before: 'Los agentes no entregaron nada hoy.', n: '', after: '' },
    });
  });

  it('says in Atasco who went quiet, and since when', () => {
    setLanguage('es');
    const items = [
      item({
        id: 'A',
        turn: 'agent',
        state: 'fixing',
        expiredLease: { holder: 'Kiln', expiresAt: ago(12) },
      }),
      item({ id: 'B', updatedAt: ago(5) }),
    ];
    expect(quietOnes(items, NOW)).toEqual([{ agent: 'Kiln', since: 12 * MIN }]);
    expect(atascoDek(items, NOW)).toEqual({
      lead: 'Una cosa se quedó quieta: ',
      quiet: [{ agent: 'Kiln', text: ' lleva 12 min sin avisar' }],
    });
    expect(atascoDek([], NOW)).toEqual({
      lead: 'Nada parado: los agentes siguen dando señales.',
      quiet: [],
    });
  });
});
