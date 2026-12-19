import { describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { updateItemState } from '../store/queries.ts';
import { createItem } from './items.ts';
import { nextFor } from './next.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();

// How an approved item lands used to be in every worker's text, on every claim. It is Otea's own line
// in `otea next`, said once the item is on its land step (the worker's text keeps only «never force
// push»): merge main into the branch, push, never rebase a pushed branch, land from the item's own
// worktree without asking, `otea land sync` once Done, and never ask whether to integrate or update
// after an approval.
describe('what next says of landing an approved item', () => {
  const ctx = memoryContext();
  const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
  publishAs(ctx, def, 'bcam', now);
  const item = (state: string) => {
    const { id } = createItem(
      ctx,
      {
        collection: def.name,
        title: state,
        fields: { want: 'x', branch: `cambio/${state}` },
        actor: you,
      },
      now,
    );
    updateItemState(ctx.db, id, state, now());
    return id;
  };

  it('gives the rules of landing on the land step, not before', () => {
    const landing = nextFor(ctx, 'quill', { collection: def.name }, now);
    expect(landing.item).toBeNull();

    const id = item('land');
    const text = nextFor(ctx, 'quill', { collection: def.name }, now).text;

    expect(text).toContain(id);
    expect(text).toContain('To land it: merge main into the branch (git merge origin/main)');
    expect(text).toContain('Never force push, never rebase a pushed branch.');
    expect(text).toContain('land from it as it is, and never ask for permission to use it');
    expect(text).toContain(`Once ${id} is Done: otea land sync ${id}`);
    expect(text).toContain('never ask again; tell them only when land sync says it could not');
  });

  it('says none of it on a step that is not the landing', () => {
    const id = item('doit');
    const text = nextFor(ctx, 'bea', { collection: def.name }, now).text;

    expect(text).toContain(id);
    expect(text).not.toContain('To land it');
    expect(text).not.toContain('otea land sync');
  });
});
