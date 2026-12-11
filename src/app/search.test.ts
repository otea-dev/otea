import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendEvent } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { addCollection } from './collections.ts';
import { postPersonMessage, sayAsAssistant } from './conversation.ts';
import { createItem } from './items.ts';
import type { Project } from './project.ts';
import { searchEverywhere, searchProject, searchText, TURN_HITS_AT_MOST } from './search.ts';
import { memoryContext, projectOf } from './testing.ts';

// otea search: what was said or decided before, in the items (title, fields, the whole thread) and
// in the conversation with the assistant.

const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const clock = (offsetMs: number) => () => new Date(T0 + offsetMs).toISOString();

describe('searching the items and the conversation', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-search-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const item = (title: string) =>
    createItem(project, {
      collection: 'tasks',
      title,
      fields: { description: 'Now' },
      actor: { kind: 'agent', name: 'sol' },
    }).id;

  it('finds a word that only a note in an item’s thread holds, and says whose it is', () => {
    const id = item('Listado de pedidos');
    appendEvent(project.db, {
      itemId: id,
      type: 'note_left',
      actor: { kind: 'human', name: 'fede' },
      at: clock(1000)(),
      data: { note: 1, text: '¿Paginamos con offset o con cursor?' },
    });
    item('Otra cosa');

    const found = searchProject(project, 'cursor');

    expect(found.items.map((hit) => hit.id)).toEqual([id]);
    expect(found.items[0]).toMatchObject({ kind: 'note', person: true });
    expect(found.turns).toEqual([]);
    const text = searchText([{ found }], 'cursor');
    expect(text).toContain(`${id}  Listado de pedidos`);
    expect(text).toContain("the person's note: ¿Paginamos con offset o con cursor?");
    expect(text).toContain('Items (otea show <id>):');
  });

  it('finds a message of the conversation, in the turn it belongs to, and says how to open it', () => {
    const asked = postPersonMessage(
      project,
      { text: 'why is the lease 15 minutes?' },
      clock(1000),
    ).message;
    sayAsAssistant(
      project,
      { agent: 'sol', text: 'It covers a long build.', replyTo: asked.id, kind: 'consultation' },
      clock(2000),
    );
    postPersonMessage(project, { text: 'add dark mode' }, clock(3000));

    const found = searchProject(project, 'long build');

    expect(found.items).toEqual([]);
    expect(found.turns).toHaveLength(1);
    expect(found.turns[0]).toMatchObject({
      turn: asked.id,
      said: 'It covers a long build.',
      by: 'sol',
      asked: 'why is the lease 15 minutes?',
    });
    const text = searchText([{ found }], 'long build');
    expect(text).toContain('Conversation with the assistant');
    expect(text).toContain(`turn ${asked.id}`);
    expect(text).toContain('2026-11-26');
    expect(text).toContain('It covers a long build.');
  });

  it('says nothing was found, and keeps the newest turns first, five at most', () => {
    expect(searchText([{ found: searchProject(project, 'zzzz') }], 'zzzz')).toBe(
      'Nothing found for "zzzz".',
    );
    for (let n = 0; n < TURN_HITS_AT_MOST + 2; n++)
      postPersonMessage(project, { text: `deploy note ${n}` }, clock(1000 * (n + 1)));

    const { turns } = searchProject(project, 'deploy');

    expect(turns).toHaveLength(TURN_HITS_AT_MOST);
    expect(turns.map(({ said }) => said)).toEqual([
      'deploy note 6',
      'deploy note 5',
      'deploy note 4',
      'deploy note 3',
      'deploy note 2',
    ]);
  });

  it('searches every project given, this one first, each hit with its project', () => {
    item('Cursor para el listado');
    const other = projectOf(root, memoryContext());
    addCollection(other, { name: 'tasks' });
    createItem(other, {
      collection: 'tasks',
      title: 'Cursor en geo-api',
      fields: { description: 'Now' },
      actor: { kind: 'agent', name: 'sol' },
    });
    try {
      const found = searchEverywhere(
        [
          { id: 'zeta-1', name: 'zeta', project: other },
          { id: 'alpha-1', name: 'alpha', project },
          { id: 'gone-1', name: 'gone' },
        ],
        'alpha-1',
        'cursor',
      );

      expect(found.map(({ project: where }) => where.name)).toEqual(['alpha', 'zeta']);
      const text = searchText(found, 'cursor');
      expect(text.indexOf('alpha')).toBeLessThan(text.indexOf('zeta'));
      expect(text).toContain('zeta');
    } finally {
      other.db.close();
    }
  });
});
