import { describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { publishBoard, saveDraft } from './boards.ts';
import { liveBoardOf } from './next.ts';
import { memoryContext, publishAs } from './testing.ts';

// Every list the desk reads asks for the board of each item, so what a stored version says is kept
// once read (app/next.ts). It is kept by the stored words themselves: it can never be an old answer.
describe('the live version of a board, read again and again', () => {
  it('is the one published now, and what one reader does to its answer reaches no other', () => {
    const ctx = memoryContext();
    const def = publishAs(
      ctx,
      instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true }),
      'bcam',
    );
    const read = () => liveBoardOf(ctx, def.name);
    const first = read();
    expect(first?.def.item).toBe(def.item);
    try {
      if (first) first.def.item = 'Scribbled';
    } catch {}
    expect(read()?.def.item).toBe(def.item);

    saveDraft(ctx, 'bcam', { definition: { ...def, item: 'Fix' }, baseVersion: 1 });
    publishBoard(ctx, 'bcam', { moves: {}, by: { kind: 'human', name: 'fede' } });
    expect(read()).toMatchObject({ version: 2, def: { item: 'Fix' } });
  });
});
