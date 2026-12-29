import { describe, expect, it } from 'vitest';
import {
  answered,
  halfSaid,
  merge,
  restore,
  savedOf,
  unknownWrite,
  waits,
} from '../admin-ui/logic.js';

const before = savedOf({ state: 'received' });

describe('a draft over what changed elsewhere', () => {
  it('carries only what the owner changed, never what they left as it was', () => {
    const kept = { saved: before, draft: { ...before, reply: 'Lo miro' } };
    // Meanwhile GitHub closed it as done.
    const now = savedOf({ state: 'done', version: '0.38.0' });
    expect(restore(kept, now)).toEqual({ state: 'done', version: '0.38.0', reply: 'Lo miro' });
  });

  it('is gone when what is saved already says it, or nothing was really changed', () => {
    const done = { state: 'done', version: '0.38.0', reply: 'Ya está' };
    expect(restore({ saved: before, draft: done }, done)).toBeUndefined();
    const spaces = { saved: before, draft: { ...before, reply: '  ' } };
    expect(restore(spaces, savedOf({ state: 'in_progress', reply: 'Sí' }))).toBeUndefined();
    expect(restore(undefined, done)).toBeUndefined();
  });

  it('keeps what was typed while a save was on its way', () => {
    const sent = { state: 'in_progress', version: '', reply: 'Voy' };
    const typed = { ...sent, reply: 'Voy, y algo más' };
    const saved = savedOf({ state: 'in_progress', reply: 'Voy' });
    expect(merge(sent, typed, saved)).toEqual(typed);
    expect(merge(sent, sent, saved)).toEqual(saved);
  });
});

it('counts as waiting only what was received and has no answer', () => {
  const each = [
    { state: 'received' },
    { state: 'received', reply: 'Lo miro' },
    { state: 'in_progress' },
    { state: 'done', reply: 'Ya' },
  ];
  expect(each.map(waits)).toEqual([true, false, false, false]);
  expect(each.map(answered)).toEqual([false, true, false, false]);
});

it('tells a write that may have been done from one that was not', () => {
  const may: [number | undefined, string?][] = [
    [0],
    [undefined],
    [200],
    [502],
    [524],
    [500, 'internal'],
  ];
  const not: [number, string?][] = [
    [503, 'unavailable'],
    [502, 'partial'],
    [409, 'stale'],
    [403, 'forbidden'],
    [401],
  ];
  for (const [status, error] of may) {
    expect([status, unknownWrite(status, error ? { error } : {})]).toEqual([status, true]);
  }
  for (const [status, error] of not) {
    expect([status, unknownWrite(status, error ? { error } : {})]).toEqual([status, false]);
  }
});

it('never says a save was not done when its first step is in doubt', () => {
  expect(halfSaid({ done: [], uncertain: true })).toBe('No se sabe si se guardó.');
  expect(halfSaid({ done: [], uncertain: false })).toBe('No se guardó.');
  expect(halfSaid({ done: ['reply'], uncertain: true })).toBe('Se guardó solo una parte.');
});
