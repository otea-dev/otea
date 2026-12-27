import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stateOf } from '../core/board/engine.ts';
import { DONE } from '../core/board/model.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { setAssistantAgentsMax } from './assistant-agents.ts';
import { addCollection } from './collections.ts';
import type { Context } from './context.ts';
import { escalateToAssistant } from './escalate.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { clockSignature } from './liveness.ts';
import { pendingOf, pendingStamp } from './pending.ts';
import { seeAgent } from './presence.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs, REVIEWS } from './testing.ts';

// Truth audit nb5. Every pending entry that appears or goes with time alone must reach an open desk
// without a reload, so the server looks at one stamp of what waits for the person on a timer
// (`pendingStamp`, in `clockSignature`). The guard: across a stretch of time with no write, the
// stamp differs between two looks whenever what `otea pending` lists differs. A time-driven entry
// the stamp did not cover (a new one added to pending.ts that reads the clock) fails here.
const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const you = { kind: 'human' as const, name: 'fede' };

const listed = (ctx: Context, ms: number): string =>
  JSON.stringify(
    pendingOf(ctx, at(ms), { blocks: false }).entries.map(({ kind, ref }) => [kind, ref]),
  );

// The minutes at which what is listed differs from the look before it, stepping `step` apart; the
// stamp must differ at every one of them.
function changesAt(ctx: Context, until: number, step: number): number[] {
  const out: number[] = [];
  for (let ms = step; ms <= until; ms += step) {
    const moved = listed(ctx, ms) !== listed(ctx, ms - step);
    const stamped = pendingStamp(ctx, at(ms)) !== pendingStamp(ctx, at(ms - step));
    if (moved) {
      expect(stamped, `the stamp did not move at minute ${ms / MIN}`).toBe(true);
      out.push(ms);
    }
  }
  return out;
}

describe('what time alone adds to or takes from what waits for the person moves the stamp', () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    root = undefined;
  });

  it('a board with work and nobody on it, at its third minute', () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', at(0));
    for (const title of ['regar', 'podar']) {
      createItem(
        ctx,
        { collection: def.name, title, fields: { want: 'x', branch: `c/${title}` }, actor: you },
        at(0),
      );
    }

    expect(changesAt(ctx, 10 * MIN, 10_000)).toEqual([3 * MIN]);
  });

  it('a lease that runs out with nobody there: the item is stuck, at once', () => {
    const ctx = memoryContext();
    publishAs(ctx, tareasDeRepo(), 'brt', at(0));
    publishAs(ctx, cambios(), 'bcam', at(0));
    const { id } = createItem(
      ctx,
      { collection: 'Cambios', title: 'A', fields: { fwhat: 'A' }, actor: you, channel: 'ui' },
      at(0),
    );
    seeAgent(ctx.db, { agent: 'ana-cambios', channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: { kind: 'agent', name: 'ana-cambios' } }, at(0));

    const moved = changesAt(ctx, 30 * MIN, 30_000);

    expect(moved).toHaveLength(1);
    expect(listed(ctx, 30 * MIN)).toContain(`"stuck","${id}"`);
  });

  it('an escalation that waited ten minutes with the assistant connected', () => {
    root = mkdtempSync(join(tmpdir(), 'otea-stamp-'));
    const project: Project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'reviews', preset: 'reviews' });
    declareAssistant(project.db, 'sol', at(0));
    const { id } = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: { kind: 'agent', name: 'kiln' } },
      at(1000),
    );
    escalateToAssistant(project, { agent: 'kiln', about: id, text: 'a problem' }, at(2000));

    const moved = changesAt(project, 20 * MIN, 30_000);

    expect(moved).toHaveLength(1);
    expect(moved[0]).toBeGreaterThanOrEqual(10 * MIN);
    project.db.close();
  });

  // D-1595a2: an escalation from a name nobody launched is in no count, but it is listed apart once it
  // is shown, so its appearance with time alone reaches the open desk too.
  it('an escalation of an agent nobody launched that waited ten minutes, listed apart', () => {
    root = mkdtempSync(join(tmpdir(), 'otea-stamp-'));
    const project: Project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'reviews', preset: 'reviews' });
    declareAssistant(project.db, 'sol', at(0));
    const { id } = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: { kind: 'agent', name: 'kiln' } },
      at(1000),
    );
    escalateToAssistant(project, { agent: 'intruso-a', about: id, text: 'a problem' }, at(2000));

    // No entry changes (it is in no count), so the stamp is read against the apart list itself.
    const apart = (ms: number) => pendingOf(project, at(ms)).unverified?.length ?? 0;
    expect(apart(9 * MIN)).toBe(0);
    expect(apart(11 * MIN)).toBe(1);
    expect(pendingStamp(project, at(11 * MIN))).not.toBe(pendingStamp(project, at(9 * MIN)));
    project.db.close();
  });

  it("closed work leaves the day's done list after 24 hours", () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', at(0));
    const { id } = createItem(
      ctx,
      {
        collection: def.name,
        title: 'regar',
        fields: { want: 'x', branch: 'c/regar' },
        actor: you,
      },
      at(0),
    );
    const state = stateOf({ closed: DONE });
    updateItemState(ctx.db, id, state, at(MIN)());
    appendEvent(ctx.db, {
      itemId: id,
      type: 'transitioned',
      actor: you,
      at: at(MIN)(),
      data: { from: 'x', to: state },
    });

    expect(pendingStamp(ctx, at(2 * MIN))).not.toBe(pendingStamp(ctx, at(25 * 60 * MIN)));
  });

  it('is part of what an open desk compares', () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', at(0));
    createItem(
      ctx,
      {
        collection: def.name,
        title: 'regar',
        fields: { want: 'x', branch: 'c/regar' },
        actor: you,
      },
      at(0),
    );

    expect(clockSignature(ctx, at(MIN))).not.toBe(clockSignature(ctx, at(4 * MIN)));
  });

  // The maximum of agents frees up with time alone (an agent between two items stops counting),
  // with nothing pending to tell it by: the desk says «waits for a free place» from it.
  it('is told when the maximum of agents is reached', () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', at(0));
    const { id } = createItem(
      ctx,
      {
        collection: def.name,
        title: 'regar',
        fields: { want: 'x', branch: 'c/regar' },
        actor: you,
      },
      at(0),
    );
    seeAgent(ctx.db, { agent: 'quill', channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: { kind: 'agent', name: 'quill' } }, at(0));
    const free = clockSignature(ctx, at(MIN));

    setAssistantAgentsMax(ctx, 1);

    expect(clockSignature(ctx, at(MIN))).not.toBe(free);
  });
});
