import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  actorLabel,
  ageLabel,
  describeEvent,
  formatTime,
  itemWord,
  momentLabel,
  momentParts,
  relayOf,
} from './format.ts';
import { setLanguage } from './i18n/i18n.ts';
import { dateWord } from './topics.ts';
import type { ItemEvent } from './types.ts';

const event = (type: string, data: Record<string, unknown>): ItemEvent => ({
  id: 1,
  type,
  actor: { kind: 'agent', name: 'claude' },
  at: 't',
  data,
});

// The first Intl date format in a worker loads ICU's time zone data, which took over 5s on a
// loaded Windows runner. Loading it here keeps that cost out of the tests' own time limit.
beforeAll(() => {
  for (const zone of [undefined, 'UTC', 'America/Argentina/Buenos_Aires']) {
    formatTime('2026-01-01T00:00:00.000Z', zone);
  }
  momentLabel('2025-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:00:00.000Z'), 'UTC');
});

describe('format', () => {
  it('labels an actor with its kind and name', () => {
    expect(actorLabel({ kind: 'human', name: 'ana' })).toBe('ana (human)');
  });

  it('reads the relay of an event: who relayed it and what the human said', () => {
    expect(relayOf(event('transitioned', { via: 'claude-a', quote: 'Drop it' }))).toEqual({
      via: 'claude-a',
      quote: 'Drop it',
    });
    expect(relayOf(event('released', { via: 'claude-a', holder: 'codex' }))).toEqual({
      via: 'claude-a',
      quote: null,
    });
    expect(relayOf(event('transitioned', { channel: 'ui' }))).toBeNull();
    expect(relayOf(event('transitioned', { via: 42 }))).toBeNull();
  });

  it.each([
    [event('created', { state: 'todo' }), 'Created in todo'],
    [event('transitioned', { from: 'todo', to: 'in_progress' }), 'Moved from todo to in_progress'],
    [
      event('transitioned', { from: 'review', to: 'todo', reason: 'Add tests' }),
      'Moved from review to todo: Add tests',
    ],
    [
      event('updated', {
        changes: {
          description: { from: null, to: 'Steps' },
          priority: { from: 'low', to: 'high' },
        },
      }),
      'Updated description (was empty), priority (was low)',
    ],
    [
      event('updated', { changes: { description: { from: 'x'.repeat(50), to: 'y' } } }),
      `Updated description (was ${'x'.repeat(40)}…)`,
    ],
    [event('claimed', { holder: 'claude', expiresAt: 'x' }), 'Claimed by claude'],
    [
      event('claimed', { holder: 'codex', expiresAt: 'x', previous: 'claude' }),
      'Claimed by codex, taking over from claude',
    ],
    [event('released', { holder: 'claude', cause: 'release' }), 'Released by claude'],
    [
      event('released', { holder: 'claude', cause: 'handoff' }),
      'Lease of claude released on handoff',
    ],
    [
      event('evidence_added', { evidenceId: 1, role: 'before', kind: 'image', filename: 'a.png' }),
      'Attached a.png (before)',
    ],
    [
      event('evidence_added', {
        evidenceId: 2,
        role: 'single',
        kind: 'log',
        filename: 'test.log',
        caption: 'All green',
      }),
      'Attached test.log: All green',
    ],
    [
      event('evidence_detached', { evidenceId: 2, filename: 'test.log', channel: 'cli' }),
      'Took back test.log, attached by mistake',
    ],
    [
      event('relation_added', { kind: 'parent', from: 'P-2', to: 'E-1', channel: 'cli' }),
      'Linked: P-2 is a child of E-1',
    ],
    [
      event('relation_removed', { kind: 'blocks', from: 'P-2', to: 'P-3', channel: 'ui' }),
      'Unlinked: P-2 blocks P-3',
    ],
    [
      event('relation_added', { kind: 'relates', from: 'B-1', to: 'B-2' }),
      'Linked: B-1 relates to B-2',
    ],
    [event('note_left', { note: 1, text: 'hi', step: 's', round: 1 }), 'Left a note'],
    [event('note_answered', { note: 3, text: 'done' }), 'Answered note 3'],
    [event('commented', { text: 'hi' }), 'commented'],
  ])('describes %j', (input, expected) => {
    expect(describeEvent(input)).toBe(expected);
  });

  it('formats a timestamp as date and 24h time in the given zone', () => {
    expect(formatTime('2026-03-04T05:06:07.000Z', 'UTC')).toBe('2026-03-04 05:06');
    expect(formatTime('2026-03-04T23:30:00.000Z', 'America/Argentina/Buenos_Aires')).toBe(
      '2026-03-04 20:30',
    );
  });

  it('returns invalid timestamps unchanged', () => {
    expect(formatTime('not a date', 'UTC')).toBe('not a date');
  });
});

describe('ageLabel', () => {
  const now = Date.parse('2026-10-31T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it.each([
    [20_000, 'now'],
    [12 * 60_000, '12m'],
    [3 * 3_600_000, '3h'],
    [30 * 3_600_000, 'yesterday'],
    [5 * 86_400_000, '5d'],
  ])('says %ims ago as %s', (ms, label) => {
    expect(ageLabel(ago(ms), now)).toBe(label);
  });

  it('says nothing for a date it cannot read', () => {
    expect(ageLabel('nope', now)).toBe('');
  });
});

describe('momentLabel', () => {
  const now = Date.parse('2026-10-31T18:00:00.000Z');

  it('gives the time alone today, the day and time before, and the year from another year', () => {
    expect(momentLabel('2026-10-31T12:31:00.000Z', now, 'UTC')).toBe('12:31');
    expect(momentLabel('2026-10-28T12:31:00.000Z', now, 'UTC')).toBe('28 Oct, 12:31');
    expect(momentLabel('2025-01-02T09:05:00.000Z', now, 'UTC')).toBe('2 Jan 2025, 09:05');
  });
});

describe('momentParts', () => {
  const now = Date.parse('2026-10-31T18:00:00.000Z');

  it('splits a moment into its day, if not today, and its time, for History to stack them', () => {
    expect(momentParts('2026-10-31T12:31:00.000Z', now, 'UTC')).toEqual({ time: '12:31' });
    expect(momentParts('2026-10-28T12:31:00.000Z', now, 'UTC')).toEqual({
      day: '28 Oct',
      time: '12:31',
    });
    expect(momentParts('2025-01-02T09:05:00.000Z', now, 'UTC')).toEqual({
      day: '2 Jan 2025',
      time: '09:05',
    });
  });
});

// The date formatters are kept from one call to the next: what they say must still follow the zone
// asked for, the page's language and the computer's own zone.
describe('dates said one after another', () => {
  const at = '2026-03-04T23:30:00.000Z';
  const now = Date.parse('2026-10-31T18:00:00.000Z');
  const own = process.env.TZ;
  afterEach(() => {
    setLanguage('en');
    if (own === undefined) delete process.env.TZ;
    else process.env.TZ = own;
  });

  it('follow the zone asked for and the language on screen', () => {
    for (let twice = 0; twice < 2; twice++) {
      expect(formatTime(at, 'UTC')).toBe('2026-03-04 23:30');
      expect(formatTime(at, 'Asia/Tokyo')).toBe('2026-03-05 08:30');
      expect(momentLabel('2026-01-04T10:00:00.000Z', now, 'UTC')).toBe('4 Jan, 10:00');
      setLanguage('es');
      expect(momentLabel('2026-01-04T10:00:00.000Z', now, 'UTC')).toBe('4 ene, 10:00');
      expect(dateWord('2026-01-04T12:00:00.000Z', now)).toBe('4 ene');
      setLanguage('en');
      expect(dateWord('2026-01-04T12:00:00.000Z', now)).toBe('Jan 4');
    }
  });

  it('follow the computer’s zone when it changes while the page is open', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(formatTime(at)).toBe('2026-03-05 08:30');
    expect(dateWord(at, now)).toBe('Mar 5');
    process.env.TZ = 'America/Argentina/Buenos_Aires';
    expect(formatTime(at)).toBe('2026-03-04 20:30');
    expect(dateWord(at, now)).toBe('Mar 4');
  });
});

describe('itemWord', () => {
  it('reads an item word after a verb: lower-cased, unless it is an acronym', () => {
    expect(itemWord('Pieza')).toBe('pieza');
    expect(itemWord('Tarea de repo')).toBe('tarea de repo');
    expect(itemWord('CAM')).toBe('CAM');
    expect(itemWord('iOS')).toBe('iOS');
  });
});
