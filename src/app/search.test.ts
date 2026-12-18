import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../store/database.ts';
import { MIGRATIONS, migrate } from '../store/migrations.ts';
import { appendEvent } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { addCollection } from './collections.ts';
import { postPersonMessage, sayAsAssistant } from './conversation.ts';
import { createItem } from './items.ts';
import { memoryMachine, rememberLocalProject } from './machine.ts';
import type { Project } from './project.ts';
import {
  type Candidate,
  candidatesOf,
  searchElsewhere,
  searchProject,
  searchText,
  TURN_HITS_AT_MOST,
} from './search.ts';
import { memoryContext, projectOf } from './testing.ts';

// otea search: what was said or decided before, in the items (title, fields, the whole thread) and
// in the conversation with the assistant (which only the assistant reads).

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
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const item = (title: string) =>
    createItem(project, {
      collection: 'tasks',
      title,
      fields: { description: 'Now' },
      actor: { kind: 'agent', name: 'sol' },
    }).id;

  const lookIn = { conversation: true };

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

    const found = searchProject(project, 'cursor', lookIn);

    expect(found.items.map((hit) => hit.id)).toEqual([id]);
    expect(found.items[0]).toMatchObject({ kind: 'note', person: true });
    expect(found.turns).toEqual([]);
    const text = searchText([{ found }], 'cursor');
    expect(text).toContain(`${id}  Listado de pedidos`);
    expect(text).toContain("the person's note: ¿Paginamos con offset o con cursor?");
    expect(text).toContain('Items (otea show <id>):');
  });

  it('finds a message of the conversation, in the turn it belongs to, and says how to read it', () => {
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

    const found = searchProject(project, 'long build', lookIn);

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
    // The assistant reads a turn with otea conversation, from the message before it.
    expect(text).toContain(`otea conversation --since ${asked.id - 1}`);
  });

  it('never searches the conversation unless it is asked to, and says it was not searched', () => {
    postPersonMessage(project, { text: 'the secret plan is a long build' }, clock(1000));
    const id = item('A long build task');

    const found = searchProject(project, 'long build', { conversation: false });

    expect(found.items.map((hit) => hit.id)).toEqual([id]);
    expect(found.turns).toEqual([]);
    expect(found.conversation).toBe(false);
    expect(searchText([{ found }], 'long build')).toContain(
      'The conversation with the assistant was not searched',
    );
    expect(
      searchText([{ found: searchProject(project, 'long build', lookIn) }], 'long build'),
    ).not.toContain('was not searched');
  });

  // The desk's own search is a raw lowercase LIKE of every word; this one folds accents and plurals
  // and ranks by the words held, as the items do.
  it('folds accents and finds a turn by any of its words, the one holding most first', () => {
    postPersonMessage(project, { text: 'La migración de la base falló otra vez' }, clock(1000));
    postPersonMessage(project, { text: 'the migration plan for the lease' }, clock(2000));
    postPersonMessage(project, { text: 'why is the lease 15 minutes?' }, clock(3000));
    postPersonMessage(project, { text: 'something unrelated' }, clock(4000));

    expect(searchProject(project, 'migracion', lookIn).turns.map(({ said }) => said)).toEqual([
      'La migración de la base falló otra vez',
    ]);
    // A whole question still finds its turn, though the words of a question are many and common.
    const asked = searchProject(project, 'why is the lease 15 minutes?', lookIn).turns;
    expect(asked[0]?.said).toBe('why is the lease 15 minutes?');
    // Any word counts, the turn that holds the most of them first, then the newest.
    expect(searchProject(project, 'migration lease', lookIn).turns.map(({ said }) => said)).toEqual(
      ['the migration plan for the lease', 'why is the lease 15 minutes?'],
    );
  });

  it('says nothing was found, and keeps the best turns first, five at most', () => {
    expect(searchText([{ found: searchProject(project, 'zzzz', lookIn) }], 'zzzz')).toBe(
      'Nothing found for "zzzz".',
    );
    for (let n = 0; n < TURN_HITS_AT_MOST + 2; n++)
      postPersonMessage(project, { text: `deploy note ${n}` }, clock(1000 * (n + 1)));

    const { turns } = searchProject(project, 'deploy', lookIn);

    expect(turns).toHaveLength(TURN_HITS_AT_MOST);
    expect(turns.map(({ said }) => said)).toEqual([
      'deploy note 6',
      'deploy note 5',
      'deploy note 4',
      'deploy note 3',
      'deploy note 2',
    ]);
  });
});

// The other projects of this computer are read, never opened as a project: opening one migrates it,
// syncs its boards and may forget a local one whose folder is gone.
describe('searching the other projects', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });
  const scratch = () => {
    const dir = mkdtempSync(join(tmpdir(), 'otea-elsewhere-'));
    dirs.push(dir);
    return dir;
  };

  // A project database as the current Otea writes it, with one item titled `title`.
  function projectDb(title: string, version = MIGRATIONS.length): Candidate {
    const folder = scratch();
    mkdirSync(join(folder, 'data'));
    const database = join(folder, 'data', 'otea.db');
    const db = openDatabase(database);
    migrate(db);
    const project = projectOf(folder, { db, presets: memoryContext().presets });
    addCollection(project, { name: 'tasks' });
    createItem(project, {
      collection: 'tasks',
      title,
      fields: { description: 'Now' },
      actor: { kind: 'agent', name: 'sol' },
    });
    postPersonMessage(project, { text: `a message about ${title}` });
    db.exec(`PRAGMA user_version = ${version}`);
    db.close();
    return { id: `p-${dirs.length}`, name: `p${dirs.length}`, folder, database };
  }

  const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

  it('finds the items of another project and reads its database without writing to it', () => {
    const other = projectDb('Cursor para geo-api');
    const before = hash(other.database);

    const { found, skipped } = searchElsewhere([other], 'cursor');

    expect(skipped).toEqual([]);
    expect(found).toHaveLength(1);
    expect(found[0]?.project).toMatchObject({
      id: other.id,
      name: other.name,
      folder: other.folder,
    });
    expect(found[0]?.found.items.map((hit) => hit.title)).toEqual(['Cursor para geo-api']);
    // Its conversation is never searched from here, though a message holds the word.
    expect(found[0]?.found.turns).toEqual([]);
    expect(found[0]?.found.conversation).toBe(false);
    expect(hash(other.database)).toBe(before);
    expect(
      existsSync(`${other.database}-wal`) ? readFileSync(`${other.database}-wal`).length : 0,
    ).toBe(0);
  });

  it('says the project it cannot read and why, and leaves it as it was', () => {
    const gone = { ...projectDb('Gone'), id: 'gone', name: 'gone' };
    rmSync(join(gone.folder ?? '', 'data'), { recursive: true });
    const newer = { ...projectDb('Newer', MIGRATIONS.length + 5), id: 'newer', name: 'newer' };
    const older = { ...projectDb('Older', MIGRATIONS.length - 1), id: 'older', name: 'older' };
    const notADatabase = join(scratch(), 'otea.db');
    writeFileSync(notADatabase, 'this is no database at all, only some words');
    const hashes = [newer, older].map(({ database }) => hash(database));

    const { found, skipped } = searchElsewhere(
      [gone, newer, older, { id: 'x', name: 'x', database: notADatabase }],
      'cursor',
    );

    expect(found).toEqual([]);
    expect(skipped.map(({ name }) => name)).toEqual(['gone', 'newer', 'older', 'x']);
    expect(skipped[0]?.reason).toMatch(/missing/);
    expect(skipped[1]?.reason).toMatch(/newer Otea/);
    expect(skipped[2]?.reason).toMatch(/older Otea/);
    expect(skipped[3]?.reason).toMatch(/could not be read/);
    expect([newer, older].map(({ database }) => hash(database))).toEqual(hashes);
    // What was skipped is said in the answer.
    const text = searchText([], 'cursor', [], skipped);
    expect(text).toContain('Not searched');
    expect(text).toContain('newer');
  });

  it('lists the candidates without forgetting a local project whose folder is gone', () => {
    const machine = memoryMachine();
    const root = scratch();
    rememberLocalProject(machine, { id: 'local-1', root: join(root, 'vanished') });
    rememberLocalProject(machine, { id: 'here', root: join(root, 'here') });

    const candidates = candidatesOf({ OTEA_HOME: join(root, 'no-home') }, machine, 'here');

    expect(candidates.map(({ id }) => id)).toEqual(['local-1']);
    expect(machine.prepare('SELECT id FROM local_projects ORDER BY id').all()).toEqual([
      { id: 'here' },
      { id: 'local-1' },
    ]);
    machine.close();
  });
});
