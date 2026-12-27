import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { waitsForPerson } from '../../../../src/core/waiting.ts';
import { ago, item, NOW, officialType } from '../../derive/fixtures.ts';
import type { LaneBlock } from '../../lanes/LaneList.tsx';
import { lookOf } from '../../lanes/looks.ts';
import type { Item } from '../../types.ts';
import { rowCall, tocaBlocks } from './TocaView.tsx';

// D-448242: the holder's session ended while its lease still ran. The server sends the item with no
// lease and an expired one marked `gone` (src/app/items.ts); the desk never says an agent «is on it»
// for it, counts it under Stuck, and says who left and when.
const bug = officialType('bug-triage');
const collectionOf = () => ({
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [{ ...bug, name: 'item' }],
  view: { kind: 'list' as const, groupBy: 'state', columns: [] },
  icon: null,
});
const ctx = { now: NOW, feed: [], types: () => bug };
const app = (all: Item[]) => ({
  all,
  now: NOW,
  feed: [],
  collectionOf,
  route: { view: 'toca' as const, item: 'A' },
});
const markup = (n: ReactNode) => renderToStaticMarkup(createElement(Fragment, null, n));
const section = (blocks: LaneBlock[], title: string) => {
  const at = blocks.findIndex((b) => b.kind === 'sec' && b.title === title);
  const next = blocks.findIndex((b, i) => i > at && b.kind === 'sec');
  return blocks.slice(at + 1, next < 0 ? undefined : next);
};

describe('an item whose holder left (its session ended, the lease still runs)', () => {
  const gone = item({
    id: 'G',
    turn: 'agent',
    state: 'fixing',
    expiredLease: { holder: 'claude-b', expiresAt: ago(7), gone: true },
  });
  const queued = item({
    id: 'Q',
    turn: 'agent',
    state: 'fixing',
    expiredLease: { holder: 'claude-b', expiresAt: ago(7), gone: true, connected: true },
  });

  it('is stuck, counted as waiting for the person, and not «on it» for anybody', () => {
    expect(waitsForPerson(gone, NOW)).toBe(true);
    expect(lookOf(gone, NOW)).toBe('stuck');
    const blocks = tocaBlocks(app([gone]), false);
    expect(section(blocks, 'Stuck').filter((b) => b.kind === 'row')).toHaveLength(1);
    expect(section(blocks, 'On the way').filter((b) => b.kind === 'row')).toHaveLength(0);
    expect(rowCall(gone, 'atasco', ctx).sub).toEqual({ key: 'toca.sub.nobody' });
    // Nor once its lease ran out too, with its session known to have ended.
    const lapsed = {
      ...gone,
      expiredLease: { holder: 'claude-b', expiresAt: ago(7), session: 'closed' as const },
    };
    expect(rowCall(lapsed, 'atasco', ctx).sub).toEqual({ key: 'toca.sub.nobody' });
    const row = blocks.find((b) => b.kind === 'row');
    const html = row && row.kind === 'row' ? markup(row.content) : '';
    expect(html).toMatch(/claude-b left at \d\d:\d\d/);
    expect(html).not.toMatch(/claude-b is on it/);
    expect(html).toContain('nobody is on it');
    // Once: the age column says how long ago, never the same sentence again.
    expect(html.match(/left at \d\d:\d\d/g)).toHaveLength(1);
    expect(html).toContain('7 min');
  });

  it('is no wait of the person while another agent waits to take it, and says who left', () => {
    expect(waitsForPerson(queued, NOW)).toBe(false);
    expect(lookOf(queued, NOW)).toBe('queued');
    expect(rowCall(queued, 'encamino', ctx).sub).toEqual({
      key: 'toca.sub.leftQueued',
      agent: 'claude-b',
    });
  });
});
