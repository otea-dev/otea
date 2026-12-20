import { beforeEach, describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { pendingCounts } from '../core/pending.ts';
import type { Context } from './context.ts';
import {
  dismissProposal,
  paperworkOf,
  paperworkView,
  setPaperwork,
  tellPaperwork,
} from './paperwork.ts';
import { pendingOf, pendingText } from './pending.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const T0 = Date.parse('2026-12-20T09:00:00.000Z');
const at = (minutes: number) => () => new Date(T0 + minutes * 60_000).toISOString();

// Who does a project's paperwork (app/paperwork.ts): a project that had work changes only with the
// person's tap, and Otea's offer is one row that waits for it, counted once.
describe('who does the paperwork', () => {
  let ctx: Context;

  // A project from before: the upgrade wrote `agent`, and it has a board whose work lands in a branch.
  const upgraded = (withCode = true) => {
    ctx = memoryContext();
    ctx.db.exec("INSERT INTO paperwork (id, mode) VALUES (1, 'agent')");
    if (withCode)
      publishAs(
        ctx,
        instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true }),
        'bcam',
        at(0),
      );
  };
  const proposals = () => pendingOf(ctx, at(5)).entries.filter(({ kind }) => kind === 'proposal');

  beforeEach(() => upgraded());

  it("stays the agent's until the person says so, and Otea offers once, as one thing that waits", () => {
    expect(paperworkOf(ctx)).toBe('agent');
    const pending = pendingOf(ctx, at(5));
    expect(proposals()).toHaveLength(1);
    expect(pendingCounts(pending.entries).proposal).toBe(1);
    expect(pending.count).toBe(1);
    // The assistant reads it where it reads everything, and is told it is not its to answer.
    expect(pendingText(pending)).toContain("offers to prepare each agent's folder");
    expect(pendingText(pending)).toContain('never accept it or turn it down for them');
  });

  it("takes the person's yes: Otea does the paperwork and the offer is gone", () => {
    const view = setPaperwork(ctx, 'otea', you, at(6));
    expect(view).toMatchObject({ mode: 'otea', setAt: at(6)(), dismissed: false, proposal: false });
    expect(paperworkOf(ctx)).toBe('otea');
    expect(proposals()).toHaveLength(0);
    expect(pendingOf(ctx, at(7)).count).toBe(0);
  });

  it('takes «not now»: nothing changes, nothing is offered again, and the person may still say yes', () => {
    const view = dismissProposal(ctx, you, at(6));
    expect(view).toMatchObject({ mode: 'agent', dismissed: true, proposal: false });
    expect(proposals()).toHaveLength(0);
    expect(setPaperwork(ctx, 'otea', you).mode).toBe('otea');
    // And back, with one tap: nothing is lost either way.
    expect(setPaperwork(ctx, 'agent', you).mode).toBe('agent');
    expect(proposals()).toHaveLength(0);
  });

  it('takes «agent» as an answer too: going back to the agent never brings the offer back', () => {
    // From a project that was offered and said yes, then changed its mind.
    setPaperwork(ctx, 'otea', you, at(6));
    expect(setPaperwork(ctx, 'agent', you, at(7))).toMatchObject({
      mode: 'agent',
      dismissed: true,
      proposal: false,
    });
    expect(proposals()).toHaveLength(0);
    expect(pendingOf(ctx, at(8)).count).toBe(0);
    // And a project born with Otea (a row of `otea`) that the person puts back to the agent.
    ctx = memoryContext();
    publishAs(
      ctx,
      instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true }),
      'bcam',
      at(0),
    );
    ctx.db.exec("INSERT INTO paperwork (id, mode) VALUES (1, 'otea')");
    setPaperwork(ctx, 'agent', you, at(9));
    expect(proposals()).toHaveLength(0);
    expect(paperworkView(ctx).proposal).toBe(false);
  });

  it("is the person's alone: an agent, or Otea itself, cannot say it", () => {
    for (const actor of [
      { kind: 'agent' as const, name: 'quill' },
      { kind: 'otea' as const, name: 'otea' },
    ]) {
      expect(() => setPaperwork(ctx, 'otea', actor)).toThrow(
        expect.objectContaining({ code: 'forbidden' }),
      );
      expect(() => dismissProposal(ctx, actor)).toThrow(
        expect.objectContaining({ code: 'forbidden' }),
      );
    }
    expect(paperworkOf(ctx)).toBe('agent');
    expect(() => setPaperwork(ctx, 'both', you)).toThrow(
      expect.objectContaining({ code: 'invalid_fields' }),
    );
  });

  it('tells a project made with Otea doing all this, once and only on the desk, and never counts it', () => {
    ctx = memoryContext();
    ctx.db.exec(
      "INSERT INTO paperwork (id, mode, set_by, set_at) VALUES (1, 'otea', 'otea', '2026-12-20T08:00:00.000Z')",
    );
    expect(paperworkView(ctx)).toMatchObject({ mode: 'otea', firstNote: true, proposal: false });
    // A note, no entry of Your turn: it adds to no number.
    expect(pendingOf(ctx, at(5)).count).toBe(0);
    expect(() => tellPaperwork(ctx, { kind: 'agent', name: 'quill' })).toThrow(
      expect.objectContaining({ code: 'forbidden' }),
    );
    expect(paperworkView(ctx).firstNote).toBe(true);
    expect(tellPaperwork(ctx, you, at(6)).firstNote).toBe(false);
    // Said once: the person's own choice later does not bring it back.
    setPaperwork(ctx, 'otea', you, at(7));
    expect(paperworkView(ctx).firstNote).toBe(false);
    // A project the person switched themselves was told by their own act.
    upgraded();
    setPaperwork(ctx, 'otea', you, at(8));
    expect(paperworkView(ctx).firstNote).toBe(false);
  });

  it('offers nothing to a project whose boards land no code, or that was never marked', () => {
    upgraded(false);
    expect(proposals()).toHaveLength(0);
    expect(paperworkView(ctx).proposal).toBe(false);
    ctx = memoryContext();
    publishAs(
      ctx,
      instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true }),
      'bcam',
      at(0),
    );
    expect(paperworkOf(ctx)).toBe('agent');
    expect(proposals()).toHaveLength(0);
  });
});
