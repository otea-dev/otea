import { describe, expect, it } from 'vitest';
import {
  ACTING_MS,
  askedOf,
  connectsOf,
  lastActOf,
  type OrbFacts,
  orbStateOf,
} from './orb-state.ts';

// The mark says only what is true: each state is read from a fact the desk already holds.

const NOW = Date.parse('2026-11-28T12:00:00Z');
const listening = { name: 'sol', state: 'listening' } as const;

const facts = (over: Partial<OrbFacts> = {}): OrbFacts => ({
  assistant: listening,
  asked: 0,
  thinking: false,
  actedAt: null,
  unreachable: false,
  now: NOW,
  ...over,
});

describe('the assistant’s mark: which state it says', () => {
  it('listens when it is connected and nothing else holds', () => {
    expect(orbStateOf(facts())).toBe('listening');
    expect(orbStateOf(facts({ assistant: { name: 'sol', state: 'connected' } }))).toBe('listening');
  });

  it('is offline when the assistant is, when the project has none and while it is not read', () => {
    expect(orbStateOf(facts({ assistant: { name: 'sol', state: 'offline' } }))).toBe('offline');
    expect(orbStateOf(facts({ assistant: null }))).toBe('offline');
    expect(orbStateOf(facts({ assistant: undefined }))).toBe('offline');
  });

  it('says nothing of the assistant when the phone cannot reach the PC', () => {
    expect(orbStateOf(facts({ unreachable: true, asked: 1, thinking: true }))).toBe('offline');
  });

  it('thinks while it holds the person’s last message', () => {
    expect(orbStateOf(facts({ thinking: true }))).toBe('thinking');
  });

  it('acts for a short window after it made or moved something, then settles', () => {
    expect(orbStateOf(facts({ actedAt: NOW - 1_000 }))).toBe('acting');
    expect(orbStateOf(facts({ actedAt: NOW - ACTING_MS - 1 }))).toBe('listening');
    expect(orbStateOf(facts({ actedAt: NOW - 1_000, thinking: true }))).toBe('acting');
  });

  it('says a message waits when the assistant asked something, before acting or thinking', () => {
    expect(orbStateOf(facts({ asked: 1, thinking: true, actedAt: NOW }))).toBe('message');
  });

  it('is offline even with something waiting: nobody is there to be heard', () => {
    expect(
      orbStateOf(facts({ assistant: { name: 'sol', state: 'offline' }, asked: 2, thinking: true })),
    ).toBe('offline');
  });
});

describe('what the mark reads from the desk’s data', () => {
  const entry = (kind: string, ref: string, about?: string) => ({
    kind: kind as 'assistant',
    ref,
    title: ref,
    since: null,
    ...(about ? { about } : {}),
  });
  const pending = (entries: ReturnType<typeof entry>[]) =>
    ({ count: entries.length, entries, blocks: [], queues: [], assistant: null }) as never;

  it('counts the assistant’s questions with the rule that counts what waits for the person', () => {
    expect(
      askedOf({
        all: [],
        now: NOW,
        pending: pending([entry('assistant', '4'), entry('note', 'B-1')]),
      }),
    ).toBe(1);
    expect(askedOf({ all: [], now: NOW, pending: undefined })).toBe(0);
  });

  // D-615c59: a question about an item that already waits is a decision of its own beside the item.
  it('counts a question about an item that already waits as a question of its own', () => {
    const waiting = { id: 'CAM-4', turn: 'human', lease: null } as never;
    expect(
      askedOf({
        all: [waiting],
        now: NOW,
        pending: pending([entry('assistant', '7', 'CAM-4')]),
      }),
    ).toBe(1);
  });

  const event = (type: string, name: string, at: number, kind = 'agent') =>
    ({ type, actor: { kind, name }, at: new Date(at).toISOString() }) as never;

  it('takes the assistant’s own creations and moves as its acts, nobody else’s', () => {
    const feed = [
      event('created', 'sol', NOW - 5_000),
      event('transitioned', 'quill', NOW - 1_000),
      event('transitioned', 'sol', NOW - 3_000, 'human'),
      event('updated', 'sol', NOW - 500),
    ];
    expect(lastActOf(feed, 'sol')).toBe(NOW - 5_000);
    expect(lastActOf(feed, undefined)).toBeNull();
    expect(lastActOf([], 'sol')).toBeNull();
  });
});

// «Conectar asistente» is said only of what is known: away, or none. Before the first answer
// (undefined) the button keeps its plain look, and a phone that cannot reach the PC knows nothing.
describe('when the buttons say «Conectar asistente»', () => {
  const connects = (over: Partial<OrbFacts>) => connectsOf(facts(over));

  it('says it for an assistant that is away and for a project with none', () => {
    expect(connects({ assistant: { name: 'sol', state: 'offline' } })).toBe(true);
    expect(connects({ assistant: null })).toBe(true);
  });

  it('does not say it before it is known, while it listens, or when the PC cannot be reached', () => {
    expect(connects({ assistant: undefined })).toBe(false);
    expect(connects({})).toBe(false);
    expect(connects({ assistant: { name: 'sol', state: 'offline' }, unreachable: true })).toBe(
      false,
    );
  });
});
