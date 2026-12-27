import { beforeEach, describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { updateItemState } from '../store/queries.ts';
import { assistantWake, declareAssistant, startAssistantWait } from './assistant.ts';
import { setAssistantAgentsMax } from './assistant-agents.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { pendingOf, pendingText } from './pending.ts';
import { seeAgent } from './presence.ts';
import { memoryContext, publishAs } from './testing.ts';
import { agentsFull } from './wake-hearing.ts';

// The person's maximum of agents at once (docs/specs/2026-12-23-assistant-connection.md): refused
// where an agent claims, over the whole project, and no worker is asked for past it.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
const pen = { kind: 'agent' as const, name: 'pen' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 3, 9, 0, tick)).toISOString();

describe('the most agents at once', () => {
  let ctx: Context;
  let first: string;
  let second: string;

  beforeEach(() => {
    tick = 0;
    ctx = memoryContext();
    const changes = (id: string, name: string) => {
      const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
      publishAs(ctx, { ...def, name }, id, now);
      return name;
    };
    first = changes('bcam', 'Cambios');
    second = changes('bdoc', 'Docs');
  });

  const make = (collection: string, title: string) =>
    createItem(
      ctx,
      { collection, title, fields: { want: 'x', branch: `cambio/${title}` }, actor: you },
      now,
    ).id;
  // The agent is at work: seen now, holding what it claimed.
  const claim = (id: string, actor: typeof quill) => {
    seeAgent(ctx.db, { agent: actor.name, channel: 'cli', call: true }, now);
    return claimItem(ctx, { id, actor }, now);
  };

  it('refuses a claim past it, on any board, and never for what the agent already works', () => {
    const one = make(first, 'uno');
    const two = make(second, 'dos');
    const three = make(first, 'tres');
    setAssistantAgentsMax(ctx, 1);
    claim(one, quill);

    expect(() => claim(two, pen)).toThrow(/at most 1 agent at work.*quill/s);
    expect(() => claim(one, quill)).not.toThrow();
    // One agent taking a second item is still one agent.
    expect(() => claim(three, quill)).not.toThrow();

    setAssistantAgentsMax(ctx, 2);
    expect(() => claim(two, pen)).not.toThrow();
  });

  // What the assistant's wait tells it to launch a worker for: an item nobody comes to is noted at
  // one look and told once it stood two minutes.
  const told = (): string[] => {
    const wait = startAssistantWait(now);
    const items: string[] = [];
    for (const at of [tick, tick + 125, tick + 131, tick + 137]) {
      tick = at;
      const woke = assistantWake(ctx, wait, now, () => true);
      if (woke?.kind === 'unheard') items.push(...(woke.items ?? []));
    }
    return items;
  };

  it.each([
    [1, false],
    [2, true],
  ])('asks for no worker at the maximum (max %i asks: %s)', (most, asks) => {
    declareAssistant(ctx.db, 'sol', now);
    const busy = make(first, 'uno');
    claim(busy, quill);
    const waiting = make(second, 'dos');
    setAssistantAgentsMax(ctx, most);

    expect(told().includes(waiting)).toBe(asks);
  });

  // B49: where the desk and the CLI say the assistant launches a worker, at the maximum they say the
  // work waits for a free place, by the judgement the wake uses.
  it('says it is full at the maximum, to the desk and in otea pending', () => {
    declareAssistant(ctx.db, 'sol', now);
    claim(make(first, 'uno'), quill);
    make(second, 'dos');
    expect(agentsFull(ctx, now)).toBe(false);

    setAssistantAgentsMax(ctx, 2);
    expect(agentsFull(ctx, now)).toBe(false);
    expect(pendingText(pendingOf(ctx, now))).toContain('Launch its worker');

    setAssistantAgentsMax(ctx, 1);
    expect(agentsFull(ctx, now)).toBe(true);
    const text = pendingText(pendingOf(ctx, now));
    expect(text).toContain('waits for a free place');
    expect(text).not.toContain('Launch its worker');
  });

  // The board nobody works, once it has waited: its entry asks nobody to open a session either.
  it('asks nobody to open a session or paste a text for a board left at the maximum', () => {
    claim(make(first, 'uno'), quill);
    make(second, 'dos');
    setAssistantAgentsMax(ctx, 1);
    tick = 240;
    seeAgent(ctx.db, { agent: 'quill', channel: 'cli', call: true }, now);
    // Nobody on Docs since quill was last seen (it listens for any board), for long enough.
    tick = 480;

    const pending = pendingOf(ctx, now);
    expect(pending.entries.map(({ kind }) => kind)).toContain('worker');
    const text = pendingText(pending);
    expect(text).toContain('waits for a free place');
    expect(text).not.toMatch(/paste|open a session|worker text/i);
  });

  // One judgement with the claim: only a step being done holds a place.
  it('counts no holder of a review, for the desk, pending and the wake', () => {
    declareAssistant(ctx.db, 'sol', now);
    const reviewed = make(first, 'uno');
    claim(reviewed, quill);
    updateItemState(ctx.db, reviewed, 'doit__review', now());
    const waiting = make(second, 'dos');
    setAssistantAgentsMax(ctx, 1);

    expect(agentsFull(ctx, now)).toBe(false);
    expect(pendingText(pendingOf(ctx, now))).toContain('Launch its worker');
    expect(told()).toContain(waiting);
    expect(() => claim(waiting, pen)).not.toThrow();
  });
});
