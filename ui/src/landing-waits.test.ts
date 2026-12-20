import { describe, expect, it } from 'vitest';
import { landingWaitsForPerson, waitsForPerson } from '../../src/core/waiting.ts';
import { boardCounts, tocaSection } from './derive/toca.ts';
import { lookOf } from './lanes/looks.ts';
import type { Item } from './types.ts';

// What waits for the person is one rule (src/core/waiting.ts): an approved item that Otea could not
// land for a reason only the person can settle is theirs, on every surface; what waits for the remote
// is Otea's (it looks again), and what an agent can solve is the agent's. Nothing else counts.
const NOW = Date.parse('2026-12-20T10:00:00Z');
const item = (landingBy?: Item['landingBy']): Item =>
  ({
    id: 'CAM-1',
    collection: 'Cambios',
    type: 'item',
    title: 'Make it two',
    fields: {},
    presetVersion: 1,
    state: 'sland:doing',
    turn: 'agent',
    createdAt: '2026-12-20T09:00:00Z',
    updatedAt: '2026-12-20T09:30:00Z',
    createdBy: { kind: 'human', name: 'human' },
    lease: null,
    ...(landingBy === undefined ? {} : { landingBy }),
  }) as Item;

describe('an approved item Otea could not land', () => {
  const person = item({
    by: 'person',
    state: 'waiting-person',
    reason: { key: 'local_changes_unnamed', facts: { base: 'main' } },
  });
  const remote = item({
    by: 'otea',
    state: 'waiting-remote',
    reason: { key: 'remote_protected', facts: { remote: 'origin', base: 'main', said: 'GH006' } },
  });
  const agent = item({
    by: 'agent',
    state: 'failed',
    reason: { key: 'base_moved_no_copy', facts: { id: 'CAM-1', base: 'main', branch: 'b' } },
  });

  it('waits for the person only when only they can settle it', () => {
    expect(landingWaitsForPerson(person)).toBe(true);
    expect(waitsForPerson(person, NOW)).toBe(true);
    for (const other of [remote, agent, item({ by: 'otea', state: 'pending' }), item()])
      expect(waitsForPerson(other, NOW)).toBe(false);
  });

  it('is counted in the board’s number, the section of their own steps and a look of theirs', () => {
    expect(boardCounts([person, remote, agent], 'Cambios', NOW).yours).toBe(1);
    const ctx = { now: NOW, feed: [], types: () => undefined };
    expect(tocaSection(person, ctx)).toBe('propios');
    expect(tocaSection(remote, ctx)).not.toBe('propios');
    expect(lookOf(person, NOW)).toBe('yours');
    expect(lookOf(remote, NOW)).not.toBe('yours');
  });
});
