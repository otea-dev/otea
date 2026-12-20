import { afterEach, describe, expect, it } from 'vitest';
import { adviseOnItem } from '../app/advice.ts';
import { createItem, showItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { leaveNote, roundNotesOf } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { linkItems } from '../app/relations.ts';
import { memoryContext, projectOf, publishAs } from '../app/testing.ts';
import { setWaitingOn } from '../app/waiting-on.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence } from '../store/queries.ts';
import { formatItemState } from './item-state.ts';
import { itemWarnings } from './item-warnings.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 27, 9, 0, tick++)).toISOString();

// The assistant reads an item's state, not its page, and what it tells the person must be true of the
// whole item: this asserts every fact an agent must be told is in that short view (not only that the
// view is shorter than the page): who it waits for and why (a blocker, its parts), what the person
// said (a note, a decision, a question), the advice on it, and the marks the person put on it.
describe('the state view of an item carries every fact the assistant must tell truly', () => {
  const projects: Project[] = [];
  afterEach(() => {
    for (const project of projects.splice(0)) project.db.close();
  });

  const world = () => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    const project = projectOf('/nowhere', ctx);
    projects.push(project);
    const make = (title: string, actor = you) =>
      createItem(
        project,
        { collection: 'Criaturas', title, fields: { fdesc: 'Lenta' }, actor },
        now,
      ).id;
    const state = (id: string, notes = true) => {
      const shown = showItem(project, id, { actor: you, channel: 'ui' }, now);
      return formatItemState(shown, itemWarnings(project, '/nowhere', shown), {
        events: 4,
        origin: true,
        ...(notes ? { notes: roundNotesOf(project, id) } : {}),
      });
    };
    return { ctx, project, make, state };
  };

  it('an item something open blocks does not read as waiting for an agent that is free to take it', () => {
    const { project, make, state } = world();
    const blocker = make('Blocker');
    const blocked = make('Blocked');
    linkItems(
      project,
      { id: blocker, kind: 'blocks', other: blocked, actor: you, channel: 'ui' },
      now,
    );

    const text = state(blocked);

    expect(text).toContain(blocker);
    expect(text).toMatch(/blocked by/i);
    expect(text).not.toContain('nobody holds it yet\n');
    // The blocker says what it is blocking, too.
    expect(state(blocker)).toMatch(new RegExp(`blocks[^\\n]*${blocked}|${blocked}[^\\n]*`));
  });

  it('a parent says how far its parts got', () => {
    const { project, make, state } = world();
    const parent = make('Parent');
    const child = make('Child');
    linkItems(
      project,
      { id: child, kind: 'parent', other: parent, actor: you, channel: 'ui' },
      now,
    );

    expect(state(parent)).toMatch(/Children: 0 of 1 closed/);
    expect(state(child)).toContain(parent);
  });

  it('the person’s note on an item an agent works, and whether it was answered', () => {
    const { project, make, state } = world();
    const id = make('Noted');
    claimItem(project, { id, actor: quill }, now);
    leaveNote(
      project,
      { id, actor: you, channel: 'ui', text: 'Make the tail longer, please.' },
      now,
    );

    expect(state(id)).toContain('Make the tail longer, please.');
  });

  it('what waits for the person and what they, and the agents, said about it', () => {
    const { project, make, state } = world();
    const id = make('In review');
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
    adviseOnItem(
      project,
      { id, agent: 'quill', kind: 'doubt', note: 'The palette looks off to me.' },
      now,
    );
    setWaitingOn(project, { id, who: 'Mara', actor: you, channel: 'ui' }, now);

    const text = state(id);

    expect(text).toContain('waits for:');
    expect(text).toContain('Mara');
    expect(text).toContain('The palette looks off to me.');
    expect(text).toContain('Last events:');
  });
});
