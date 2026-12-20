import { afterEach, describe, expect, it } from 'vitest';
import { createItem, moveItem, showItem, updateItem } from '../app/items.ts';
import { handoffItem } from '../app/next.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf, publishAs } from '../app/testing.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence, updateItemState } from '../store/queries.ts';
import { formatItemState } from './item-state.ts';
import { itemWarnings } from './item-warnings.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 27, 9, 0, tick++)).toISOString();

// What the assistant reads of an item by default is its state, and every warning Otea has for the
// item is in it: the ones that need a git checkout are told in the CLI tests of each (carried, a
// stray commit, a merge outside Otea, a round that only merges main, a delivery with no code, files
// shared with another item, where it came from); these are the two that the memory fixture reaches.
describe('the state view of an item says every warning', () => {
  const projects: Project[] = [];
  afterEach(() => {
    for (const project of projects.splice(0)) project.db.close();
  });
  const look = (project: Project, id: string, origin = true) => {
    const shown = showItem(project, id, { actor: you, channel: 'ui' }, now);
    const found = itemWarnings(project, '/nowhere', shown);
    return { found, text: formatItemState(shown, found, { events: 4, origin }) };
  };

  it('a request rewritten after its delivery was handed in', () => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    const project = projectOf('/nowhere', ctx);
    projects.push(project);
    const { id } = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    );
    insertEvidence(project.db, {
      itemId: id,
      role: 'after',
      module: 'eart',
      kind: 'image',
      filename: 'a.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'a'.repeat(64),
      caption: null,
      createdAt: now(),
      actor: quill,
      channel: 'cli',
    });
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Done' }, now);
    updateItem(project, { id, actor: you, title: 'Sapo', fields: { fdesc: 'Rápido' } }, now);

    const { found, text } = look(project, id);

    expect(found.warnings.join('\n')).toMatch(/Rana/);
    for (const line of found.warnings) expect(text).toContain(line);
    expect(text).toContain('waits for: the person');
  });

  it('an approved item that must merge main once the one ahead has landed', () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', now);
    const pushed: Record<string, string[]> = {};
    ctx.changed = (branch) => pushed[branch];
    const inReview = (title: string, files: string[]) => {
      pushed[`cambio/${title}`] = files;
      const { id } = createItem(
        ctx,
        {
          collection: def.name,
          title,
          fields: { want: 'x', branch: `cambio/${title}`, commit: 'abc1234' },
          actor: you,
        },
        now,
      );
      updateItemState(ctx.db, id, 'doit__review', now());
      return id;
    };
    const first = inReview('first', ['src/shared.ts']);
    const second = inReview('second', ['src/shared.ts', 'src/own.ts']);
    moveItem(ctx, { id: first, to: 'land', actor: you, channel: 'ui' }, now);
    moveItem(ctx, { id: second, to: 'land', actor: you, channel: 'ui' }, now);
    updateItemState(ctx.db, first, 'done', now());
    const project = projectOf('/nowhere', ctx);
    projects.push(project);

    const { found, text } = look(project, second);

    // The line is Otea's own: that the item ahead landed and this one must merge main first.
    expect(found.warnings.some((line) => line.includes(first))).toBe(true);
    for (const line of found.warnings) expect(text).toContain(line);
    // Not the page: no fields table, no evidence table.
    expect(text).not.toContain('Evidence:');
  });
});
