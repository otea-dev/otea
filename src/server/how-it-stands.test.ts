import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../app/context.ts';
import { createItem, type Item } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { noteHarness, seeAgent } from '../app/presence.ts';
import { useStartProbe } from '../app/process-start.ts';
import { memoryContext, publishAs } from '../app/testing.ts';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { howItStands, whoIsOn } from './how-it-stands.ts';

const T0 = Date.parse('2026-12-16T13:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const STARTED = T0 - 3_600_000;

describe('who is said to be on an item', () => {
  let ctx: Context;

  beforeEach(() => {
    useStartProbe(() => STARTED);
    ctx = memoryContext();
  });
  afterEach(() => useStartProbe());

  // As the desk: a holder with no sign for a while is said so, never as working.
  it('says how long a quiet holder has given no sign', () => {
    publishAs(ctx, tareasDeRepo(), 'brt', at(0));
    publishAs(ctx, cambios(), 'bcam', at(0));
    const ana = { kind: 'agent' as const, name: 'ana-cambios' };
    const { id } = createItem(
      ctx,
      {
        collection: 'Cambios',
        title: 'A',
        fields: { fwhat: 'A' },
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
      },
      at(0),
    );
    seeAgent(ctx.db, { agent: ana.name, channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: ana }, at(0));
    noteHarness(ctx.db, ana.name, process.pid, at(0), true, STARTED);

    expect(howItStands(ctx, at(2 * MIN)).join('\n')).toContain('worked by ana-cambios');
    const later = howItStands(ctx, at(8 * MIN)).join('\n');
    expect(later).toContain('no sign from ana-cambios for 8 min');
    expect(later).not.toContain('worked by');
  });

  // What was put aside waits for nobody to come, even if its start was asked for just before.
  it('says an item set aside is set aside', () => {
    const item = {
      turn: 'agent',
      lease: null,
      setAside: { by: 'quill', at: at(0)() },
    } as unknown as Item;
    expect(whoIsOn(item, T0 + 5000, at(0)())).toBe('set aside for later');
  });

  // An approval only the person can land is theirs, though the item's step is an agent's.
  it('says an item only the person can land waits for them', () => {
    const item = {
      turn: 'agent',
      lease: null,
      landingBy: { by: 'person', state: 'waiting-person' },
    } as unknown as Item;
    expect(whoIsOn(item, T0)).toBe('waits for me');
  });
});
