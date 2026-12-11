import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveRole } from '../store/assistant.ts';
import { declareAssistant } from './assistant.ts';
import type { Context } from './context.ts';
import { firstOpen } from './first-open.ts';
import { initBoards } from './init-boards.ts';
import { ensureRequestsBoard } from './boards.ts';
import { memoryContext } from './testing.ts';

// «First open» is what the desk lands on the assistant for: a project nobody has set up yet, with
// no board of its own and no assistant. The built-in Requests board does not count as a board of
// its own, so a project that only holds a loose request is still at its first open.
describe('the first open of a project', () => {
  let ctx: Context;

  beforeEach(() => {
    ctx = memoryContext();
  });

  afterEach(() => ctx.db.close());

  it('is true with no board of its own and no assistant, and Requests alone does not change that', () => {
    expect(firstOpen(ctx)).toBe(true);
    ensureRequestsBoard(ctx, 'en');
    expect(firstOpen(ctx)).toBe(true);
  });

  it('ends once a board of its own exists', () => {
    initBoards(ctx, 'todos', 'en');
    expect(firstOpen(ctx)).toBe(false);
  });

  it('ends once the project has an assistant, boards or none', () => {
    declareAssistant(ctx.db, 'sol');
    expect(firstOpen(ctx)).toBe(false);
  });

  it('is not an assistant that was freed: a role taken back leaves the project as it is', () => {
    declareAssistant(ctx.db, 'sol');
    saveRole(ctx.db, 'sol', null, new Date().toISOString());
    // Nobody holds the post and nothing was drafted: onboarding is what is still missing.
    expect(firstOpen(ctx)).toBe(true);
  });
});
