import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OTEA_ACTOR } from '../core/item.ts';
import { saveRole } from '../store/assistant.ts';
import { listBoards } from '../store/boards.ts';
import { declareAssistant } from './assistant.ts';
import { archiveBoard } from './board-archive.ts';
import { createBoard, ensureRequestsBoard, hasOwnBoards } from './boards.ts';
import type { Context } from './context.ts';
import { firstOpen } from './first-open.ts';
import { initBoards } from './init-boards.ts';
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
    expect(hasOwnBoards(ctx)).toBe(true);
    expect(firstOpen(ctx)).toBe(false);
  });

  // An archived board means the project was set up once: it is not at its first open, and its
  // assistant's text has no onboarding.
  it('counts an archived board as one of its own', () => {
    const [made] = initBoards(ctx, 'todos', 'en');
    archiveBoard(ctx, made?.id ?? '', { by: OTEA_ACTOR });
    expect(listBoards(ctx.db)).toEqual([]);
    expect(hasOwnBoards(ctx)).toBe(true);
    expect(firstOpen(ctx)).toBe(false);
  });

  // A draft nobody has published is no board yet: `otea board` does not list it (it waits as a
  // Pedido in Requests), and the text tells the assistant so.
  it('does not count a draft that was never published', () => {
    createBoard(ctx, { name: 'Ideas', lang: 'en' });
    expect(hasOwnBoards(ctx)).toBe(false);
    expect(firstOpen(ctx)).toBe(true);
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
