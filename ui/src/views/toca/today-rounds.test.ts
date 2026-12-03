import { describe, expect, it } from 'vitest';
import { agent, item, moved, NOW, officialType, you } from '../../derive/fixtures.ts';
import { todayCounts } from './today.ts';

// Round rc13 (D-2663f1): «Hoy entregaron 9» became 11 while four or five items were Done: the recap
// counted every hand-over, a later round of the same item included, so no list on the desk matched it.
// An item handed over twice today is one item handed over.

const bug = officialType('bug-triage');

describe('what they handed over today', () => {
  it('counts each item once, however many rounds it took', () => {
    const feed = [
      moved('CAM-1', 'verify', agent('kiln'), { minutes: 90, from: 'fixing' }),
      moved('CAM-1', 'fixing', you, { minutes: 80, from: 'verify', reason: 'Falta el borde' }),
      moved('CAM-1', 'verify', agent('kiln'), { minutes: 60, from: 'fixing' }),
      moved('CAM-1', 'fixing', you, { minutes: 50, from: 'verify', reason: 'Y el color' }),
      moved('CAM-1', 'verify', agent('kiln'), { minutes: 30, from: 'fixing' }),
      moved('CAM-2', 'verify', agent('kiln'), { minutes: 20, from: 'fixing' }),
    ];
    const items = [
      item({ id: 'CAM-1', state: 'verify', turn: 'human' }),
      item({ id: 'CAM-2', state: 'verify', turn: 'human' }),
    ];

    expect(todayCounts(feed, { now: NOW, items, types: () => bug }).handed).toBe(2);
  });
});
