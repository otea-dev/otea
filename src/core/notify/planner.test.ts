import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS,
  GATHER_MS,
  ITEM_COOLDOWN_MS,
  inQuietHours,
  type NotifyPrefs,
  Planner,
  SPACING_MS,
} from './planner.ts';
import type { Signal } from './signals.ts';

const T0 = Date.parse('2026-11-14T10:00:00.000Z');

const turn = (item: string, title = `Title ${item}`): Signal => ({
  key: `turn:${item}:review:`,
  kind: 'turn',
  item,
  title,
});
const stuck = (item: string): Signal => ({
  key: `stuck:${item}:codex:t`,
  kind: 'stuck',
  item,
  title: `Title ${item}`,
  by: 'codex',
});
const replied = (item: string): Signal => ({
  key: `replied:${item}:1:t`,
  kind: 'replied',
  item,
  title: `Title ${item}`,
  by: 'claude',
});

const keys = (signals: Signal[]) => new Set(signals.map(({ key }) => key));

describe('inQuietHours', () => {
  it('is never quiet without quiet hours', () => {
    expect(inQuietHours(null, 3 * 60)).toBe(false);
  });

  it('takes hours that cross midnight', () => {
    const night = { from: '22:00', to: '07:30' };
    expect(inQuietHours(night, 23 * 60)).toBe(true);
    expect(inQuietHours(night, 2 * 60)).toBe(true);
    expect(inQuietHours(night, 7 * 60 + 30)).toBe(false);
    expect(inQuietHours(night, 12 * 60)).toBe(false);
  });

  it('takes hours within a day', () => {
    const lunch = { from: '13:00', to: '14:00' };
    expect(inQuietHours(lunch, 13 * 60 + 15)).toBe(true);
    expect(inQuietHours(lunch, 14 * 60)).toBe(false);
  });
});

describe('Planner', () => {
  let planner: Planner;
  let prefs: NotifyPrefs;
  // Noon: never in the quiet hours the tests set unless they say so.
  const minuteOfDay = () => 12 * 60;

  beforeEach(() => {
    planner = new Planner(minuteOfDay);
    prefs = { ...DEFAULT_PREFS };
  });

  it('waits a moment before telling, so a burst arrives as one', () => {
    const one = [turn('A')];
    planner.offer(one, prefs, T0);
    expect(planner.take(T0 + GATHER_MS - 1, keys(one), prefs)).toEqual([]);
    expect(planner.take(T0 + GATHER_MS, keys(one), prefs)).toEqual([
      { kind: 'turn', item: 'A', title: 'Title A' },
    ]);
    expect(planner.take(T0 + GATHER_MS + 1, keys(one), prefs)).toEqual([]);
  });

  it('groups a burst on several items into one notice', () => {
    const burst = [turn('A'), turn('B')];
    planner.offer(burst, prefs, T0);
    planner.offer([turn('C')], prefs, T0 + 2000);
    const all = keys([...burst, turn('C')]);
    expect(planner.take(T0 + GATHER_MS, all, prefs)).toEqual([
      {
        kind: 'group',
        count: 3,
        of: 'turn',
        items: [
          { item: 'A', title: 'Title A', kind: 'turn' },
          { item: 'B', title: 'Title B', kind: 'turn' },
          { item: 'C', title: 'Title C', kind: 'turn' },
        ],
      },
    ]);
  });

  it('says a mixed group is mixed', () => {
    const burst = [turn('A'), stuck('B')];
    planner.offer(burst, prefs, T0);
    const [notice] = planner.take(T0 + GATHER_MS, keys(burst), prefs);
    expect(notice).toMatchObject({ kind: 'group', count: 2, of: 'mixed' });
  });

  it('tells one thing per item: its turn before its other news', () => {
    const both = [replied('A'), turn('A')];
    planner.offer(both, prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys(both), prefs)).toEqual([
      { kind: 'turn', item: 'A', title: 'Title A' },
    ]);
  });

  it('drops what stopped being true before it went out', () => {
    planner.offer([turn('A')], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, new Set(), prefs)).toEqual([]);
    expect(planner.hasPending()).toBe(false);
  });

  it('tells about an item at most once every few minutes, then what still holds', () => {
    const first = [turn('A')];
    planner.offer(first, prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys(first), prefs)).toHaveLength(1);

    const next = [stuck('A')];
    planner.offer(next, prefs, T0 + 60_000);
    expect(planner.take(T0 + 60_000 + GATHER_MS, keys(next), prefs)).toEqual([]);
    expect(planner.hasPending()).toBe(true);
    expect(planner.take(T0 + GATHER_MS + ITEM_COOLDOWN_MS, keys(next), prefs)).toEqual([
      { kind: 'stuck', item: 'A', title: 'Title A', by: 'codex' },
    ]);
  });

  it('sends the other items of a burst while one waits out its few minutes', () => {
    planner.offer([turn('A')], prefs, T0);
    planner.take(T0 + GATHER_MS, keys([turn('A')]), prefs);

    const burst = [stuck('A'), turn('B')];
    planner.offer(burst, prefs, T0 + 30_000);
    expect(planner.take(T0 + 30_000 + GATHER_MS, keys(burst), prefs)).toEqual([
      { kind: 'turn', item: 'B', title: 'Title B' },
    ]);
    expect(planner.hasPending()).toBe(true);
  });

  it('leaves out the kinds turned off', () => {
    prefs = { ...prefs, replied: false };
    const news = [replied('A'), turn('B')];
    planner.offer(news, prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys(news), prefs)).toEqual([
      { kind: 'turn', item: 'B', title: 'Title B' },
    ]);
  });

  it('tells a question and your turn on review apart, each its own switch', () => {
    const ask: Signal = {
      key: 'turn:B:review::q1',
      kind: 'ask',
      item: 'B',
      title: 'Title B',
      by: 'claude',
    };
    prefs = { ...prefs, turn: false };
    planner.offer([turn('A'), ask], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([turn('A'), ask]), prefs)).toEqual([
      { kind: 'ask', item: 'B', title: 'Title B', by: 'claude' },
    ]);
  });

  it('leaves out what an agent set aside unless the person asked for it', () => {
    const aside: Signal = {
      key: 'aside:A:kiln:t',
      kind: 'aside',
      item: 'A',
      title: 'Title A',
      by: 'kiln',
    };
    planner.offer([aside], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([aside]), prefs)).toEqual([]);

    prefs = { ...prefs, aside: true };
    planner.offer([aside], prefs, T0 + 1000);
    expect(planner.take(T0 + 1000 + GATHER_MS, keys([aside]), prefs)).toEqual([
      { kind: 'aside', item: 'A', title: 'Title A', by: 'kiln' },
    ]);
  });

  it('tells that nobody listens unless the person turned that off, and after a question or a turn', () => {
    const unheard: Signal = {
      key: 'unheard:A:review:',
      kind: 'unheard',
      item: 'A',
      title: 'Title A',
    };
    planner.offer([unheard], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([unheard]), prefs)).toEqual([
      { kind: 'unheard', item: 'A', title: 'Title A' },
    ]);

    const off = { ...prefs, unheard: false };
    const quiet = new Planner(minuteOfDay);
    quiet.offer([unheard], off, T0);
    expect(quiet.hasPending()).toBe(false);

    const both = new Planner(minuteOfDay);
    both.offer([unheard, turn('A')], prefs, T0);
    expect(both.take(T0 + GATHER_MS, keys([unheard, turn('A')]), prefs)).toEqual([
      { kind: 'turn', item: 'A', title: 'Title A' },
    ]);
  });

  it('keeps the question’s words out of the notice when the person chose to hide them', () => {
    const ask: Signal = {
      key: 'turn:A:review::q1',
      kind: 'ask',
      item: 'A',
      title: 'Title A',
      by: 'kiln',
      text: 'Is the discount stackable?',
    };
    planner.offer([ask], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([ask]), prefs)).toEqual([
      { kind: 'ask', item: 'A', title: 'Title A', by: 'kiln', text: 'Is the discount stackable?' },
    ]);
    const hidden = { ...prefs, askText: false };
    const other = new Planner(minuteOfDay);
    other.offer([ask], hidden, T0);
    expect(other.take(T0 + GATHER_MS, keys([ask]), hidden)).toEqual([
      { kind: 'ask', item: 'A', title: 'Title A', by: 'kiln' },
    ]);
  });

  it('keeps the question’s options with its words, and hides them with them', () => {
    const ask: Signal = {
      key: 'turn:A:review::q1',
      kind: 'ask',
      item: 'A',
      title: 'Title A',
      by: 'kiln',
      text: 'Stackable?',
      options: ['Yes', 'No'],
    };
    planner.offer([ask], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([ask]), prefs)).toEqual([
      {
        kind: 'ask',
        item: 'A',
        title: 'Title A',
        by: 'kiln',
        text: 'Stackable?',
        options: ['Yes', 'No'],
      },
    ]);
    const hidden = { ...prefs, askText: false };
    const other = new Planner(minuteOfDay);
    other.offer([ask], hidden, T0);
    expect(other.take(T0 + GATHER_MS, keys([ask]), hidden)).toEqual([
      { kind: 'ask', item: 'A', title: 'Title A', by: 'kiln' },
    ]);
  });

  it('tells nothing from a project the person muted, not even what waited', () => {
    const web = new Planner(minuteOfDay, 'web-1');
    web.offer([turn('A')], prefs, T0);
    prefs = { ...prefs, muted: ['web-1'] };
    expect(web.take(T0 + GATHER_MS, keys([turn('A')]), prefs)).toEqual([]);
    web.offer([turn('B')], prefs, T0 + GATHER_MS);
    expect(web.hasPending()).toBe(false);

    const api = new Planner(minuteOfDay, 'api-2');
    api.offer([turn('C')], prefs, T0);
    expect(api.take(T0 + GATHER_MS, keys([turn('C')]), prefs)).toHaveLength(1);
  });

  // Many agents taking items: one notice, then at most one more every SPACING_MS, holding the rest.
  it('spaces notices out, so many agents never make a stream', () => {
    planner.offer([turn('A')], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([turn('A')]), prefs)).toHaveLength(1);
    const sent = T0 + GATHER_MS;

    const later = [turn('A'), turn('B'), turn('C'), turn('D')];
    planner.offer([turn('B')], prefs, sent + 1000);
    planner.offer([turn('C')], prefs, sent + 5000);
    planner.offer([turn('D')], prefs, sent + 12_000);
    expect(planner.take(sent + 1000 + GATHER_MS, keys(later), prefs)).toEqual([]);
    expect(planner.take(sent + SPACING_MS - 1, keys(later), prefs)).toEqual([]);
    expect(planner.take(sent + SPACING_MS, keys(later), prefs)).toEqual([
      {
        kind: 'group',
        count: 3,
        of: 'turn',
        items: [
          { item: 'B', title: 'Title B', kind: 'turn' },
          { item: 'C', title: 'Title C', kind: 'turn' },
          { item: 'D', title: 'Title D', kind: 'turn' },
        ],
      },
    ]);
    expect(planner.hasPending()).toBe(false);
  });

  // The assistant makes an item every 15 s for a minute (the server looks every 5 s). What is new
  // reaches the person within about 20 s, not minutes later, and never as a stream.
  it('tells what is new within about 20 s, a few notices a minute at most, each item once', () => {
    const TICK = 5000;
    const made = [0, 15, 30, 45, 60].map((s, i) => ({ at: T0 + s * 1000, signal: turn(`I${i}`) }));
    const sent: { at: number; items: string[] }[] = [];
    const holding = keys(made.map(({ signal }) => signal));
    for (let at = T0; at <= T0 + 3 * 60_000; at += TICK) {
      planner.offer(
        made.filter((m) => m.at === at).map((m) => m.signal),
        prefs,
        at,
      );
      for (const notice of planner.take(at, holding, prefs)) {
        const items = notice.kind === 'group' ? notice.items.map((i) => i.item) : [notice.item];
        sent.push({ at, items });
      }
    }
    // Every item is told exactly once.
    expect(sent.flatMap(({ items }) => items).sort()).toEqual(made.map((m) => m.signal.item));
    // Each within 25 s of being made (20 s of spacing and the look's own 5 s).
    for (const { at: madeAt, signal } of made) {
      const told = sent.find(({ items }) => items.includes(signal.item));
      expect((told?.at ?? Number.POSITIVE_INFINITY) - madeAt, signal.item).toBeLessThanOrEqual(
        25_000,
      );
    }
    // And no more than 3 notices in any minute.
    for (const { at } of sent) {
      expect(sent.filter((s) => s.at >= at && s.at < at + 60_000).length).toBeLessThanOrEqual(3);
    }
  });

  it('collapses the news of one item into one notice, never a stack', () => {
    const ask: Signal = {
      key: 'turn:A:review::q1',
      kind: 'ask',
      item: 'A',
      title: 'Title A',
      by: 'claude',
    };
    const news = [replied('A'), stuck('A'), ask];
    planner.offer(news, prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys(news), prefs)).toEqual([
      { kind: 'ask', item: 'A', title: 'Title A', by: 'claude' },
    ]);
  });

  it('starts with what matters on, and what an agent set aside off', () => {
    expect(DEFAULT_PREFS).toEqual({
      turn: true,
      ask: true,
      replied: true,
      stuck: true,
      aside: false,
      unheard: true,
      assistant_reply: true,
      assistant_offline: true,
      askText: true,
      quiet: null,
      muted: [],
    });
  });

  it('gives the assistant’s notices their own item cooldown, switch and project mute', () => {
    const reply: Signal = {
      key: 'assistant_reply:7',
      kind: 'assistant_reply',
      item: 'hablar:3',
      title: '',
      by: 'sage',
      turn: 3,
      text: 'Listo',
    };
    const off = { ...prefs, assistant_reply: false };
    planner.offer([reply], off, T0);
    expect(planner.hasPending()).toBe(false);
    const muted = new Planner(minuteOfDay, 'web');
    muted.offer([reply], { ...prefs, muted: ['web'] }, T0);
    expect(muted.hasPending()).toBe(false);
    planner.offer([reply], prefs, T0);
    expect(planner.take(T0 + GATHER_MS, keys([reply]), prefs)).toEqual([
      { kind: 'assistant_reply', item: 'hablar:3', title: '', by: 'sage', text: 'Listo', turn: 3 },
    ]);
    // Hiding the text hides the reply's words, not the notice.
    const hidden = new Planner(minuteOfDay);
    const quiet = { ...prefs, askText: false };
    hidden.offer([reply], quiet, T0);
    expect(hidden.take(T0 + GATHER_MS, keys([reply]), quiet)).toEqual([
      { kind: 'assistant_reply', item: 'hablar:3', title: '', by: 'sage', turn: 3 },
    ]);
  });

  it('keeps quiet in the quiet hours, and does not catch up after', () => {
    const night = new Planner(() => 23 * 60);
    prefs = { ...prefs, quiet: { from: '22:00', to: '08:00' } };
    night.offer([turn('A')], prefs, T0);
    expect(night.take(T0 + GATHER_MS, keys([turn('A')]), prefs)).toEqual([]);
    expect(night.hasPending()).toBe(false);
  });
});
