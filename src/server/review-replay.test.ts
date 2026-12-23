import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { handInOf } from '../app/hand-in.ts';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem, sendBackItem } from '../app/next.ts';
import type { Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence, upsertAgent } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// What a phone sends late: a note or a verdict it kept while the computer did not answer says which
// hand-in it was written on, and lands on no other; and a note changed or taken back while it was on
// its way is left once, as it was last written, or not at all.

const DESK = '192.168.1.24';
const kiln = { kind: 'agent' as const, name: 'kiln' };
const person = { kind: 'human' as const, name: 'fede' };

describe('what the phone sends late', () => {
  let project: Project;
  let server: OteaServer;
  let file: number;

  const post = (path: string, body: unknown, key?: string) =>
    Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: 'POST',
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            cookie: SESSION_COOKIE,
            'content-type': 'application/json',
            ...(key ? { 'idempotency-key': key } : {}),
          },
          body: JSON.stringify(body),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
  const code = async (response: Response) =>
    ((await response.json()) as { error?: { code?: string } }).error?.code;
  const notes = () =>
    project.db
      .prepare(`SELECT type, data FROM events WHERE type LIKE 'note_%' ORDER BY id`)
      .all() as unknown as { type: string; data: string }[];
  // What stands of the thread: each note's words, a taken back one gone.
  const thread = async () => {
    const response = await Promise.resolve(
      server.app.request(
        '/p/memory-aaaaaa/api/items/CRI-1/notes',
        { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    return ((await response.json()) as { notes: { text: string }[] }).notes.map((n) => n.text);
  };
  // The hand-in as the phone reads it, as the stamp it puts on what it writes.
  const stamp = () => {
    const hand = handInOf(project, 'CRI-1');
    return { round: hand.round, handoff: hand.handoff, phase: hand.notes };
  };
  let rounds = 0;
  // A hand-in: a new piece, and a word on what changed once it was sent back.
  const handIn = () => {
    if (rounds++ > 0) piece(rounds);
    handoffItem(project, { id: 'CRI-1', actor: kiln, channel: 'cli', note: 'Otra vuelta.' });
  };
  const sendBack = () =>
    sendBackItem(project, { id: 'CRI-1', actor: person, channel: 'ui', reason: 'No.' });

  const piece = (n: number) =>
    insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'after',
      module: 'eart',
      kind: 'image',
      filename: 'pose.png',
      contentType: 'image/png',
      size: 1,
      sha256: String(n).repeat(64),
      caption: null,
      createdAt: new Date().toISOString(),
      actor: kiln,
      channel: 'cli',
    });

  beforeEach(() => {
    project = memoryProject();
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: person });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    claimItem(project, { id: 'CRI-1', actor: kiln });
    upsertAgent(project.db, {
      name: 'kiln',
      harness: null,
      harnessVersion: null,
      lastSeen: '2026-11-13T12:50:00.000Z',
    });
    rounds = 0;
    file = piece(1);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  // A tick in the table is a choice made of one hand-in: the list says which, of an item at its
  // agent too, and before any as the step it is on alone.
  it('lists each item with the hand-in its page shows', async () => {
    const listed = async () => {
      const response = await Promise.resolve(
        server.app.request(
          '/p/memory-aaaaaa/api/items',
          { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
          { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
        ),
      );
      const items = (await response.json()) as { id: string; handIn?: string }[];
      return items.find((each) => each.id === 'CRI-1')?.handIn;
    };
    expect(await listed()).toBe('sconcept:');
    handIn();
    const first = stamp().handoff;
    expect(await listed()).toBe(first);

    sendBack();
    expect(await listed()).toBe(stamp().handoff);
    claimItem(project, { id: 'CRI-1', actor: kiln });
    handIn();
    expect(stamp().handoff).not.toBe(first);
    expect(await listed()).toBe(stamp().handoff);
  });

  // A move says which hand-in its person saw, none yet too: a delivery that lands while a reason is
  // typed refuses it, with a code the desk words.
  it('says on an item’s page which hand-in it shows, none yet too, and refuses a later one', async () => {
    const shown = async () => {
      const response = await Promise.resolve(
        server.app.request(
          '/p/memory-aaaaaa/api/items/CRI-1',
          { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
          { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
        ),
      );
      return (await response.json()) as { handIn?: string; transitions: { to: string }[] };
    };
    expect((await shown()).handIn).toBe('sconcept:');

    handIn();
    const to = (await shown()).transitions[0]?.to;
    const refused = await post('/items/CRI-1/move', { to, handoff: 'sconcept:' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { details?: unknown } }).error.details).toEqual({
      kind: 'handed_again',
      item: 'CRI-1',
    });
  });

  it('says an item that went to another step moved, not that something was handed in', async () => {
    handIn();
    const read = stamp().handoff;
    const shown = await Promise.resolve(
      server.app.request(
        '/p/memory-aaaaaa/api/items/CRI-1',
        { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    const to = ((await shown.json()) as { transitions: { to: string }[] }).transitions[0]?.to;
    expect((await post('/items/CRI-1/move', { to, handoff: read })).status).toBe(200);

    const refused = await post('/items/CRI-1/move', { to, handoff: read });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { details?: unknown } }).error.details).toEqual({
      kind: 'moved_since',
      item: 'CRI-1',
    });
  });

  it('says which of the two a note written now goes to: the work, or the review', () => {
    expect(stamp().phase).toBe('work');
    handIn();
    expect(stamp().phase).toBe('review');
  });

  it('refuses a note of a review once the item was sent back, or handed in again', async () => {
    handIn();
    const written = stamp();
    sendBack();
    const after = await post('/items/CRI-1/notes', { text: 'La cola', on: written }, 'cap-1');
    expect(after.status).toBe(409);
    expect(await code(after)).toBe('hand_in_moved');

    claimItem(project, { id: 'CRI-1', actor: kiln });
    handIn();
    const later = await post('/items/CRI-1/notes', { text: 'La cola', on: written }, 'cap-2');
    expect(await code(later)).toBe('hand_in_moved');
    expect(await thread()).toEqual([]);

    const now = await post('/items/CRI-1/notes', { text: 'La cola', on: stamp() }, 'cap-3');
    expect(now.status).toBe(201);
    expect(await thread()).toEqual(['La cola']);
  });

  it('refuses a note written during the work once the work was handed in', async () => {
    const written = stamp();
    handIn();
    const late = await post('/items/CRI-1/notes', { text: 'Ojo', on: written }, 'cap-1');
    expect(await code(late)).toBe('hand_in_moved');
    expect(await thread()).toEqual([]);
  });

  it('refuses a note written before the phone had read the hand-in', async () => {
    const blind = await post('/items/CRI-1/notes', { text: 'Ojo', on: null }, 'cap-1');
    expect(await code(blind)).toBe('hand_in_moved');
  });

  it('answers a note it already took, however the round has moved since', async () => {
    handIn();
    const written = stamp();
    const first = await post('/items/CRI-1/notes', { text: 'La cola', on: written }, 'cap-1');
    expect(first.status).toBe(201);
    sendBack();
    const again = await post('/items/CRI-1/notes', { text: 'La cola', on: written }, 'cap-1');
    expect(again.status).toBe(200);
    expect(await thread()).toEqual(['La cola']);
  });

  it('refuses a verdict of a hand-in that is no longer the newest', async () => {
    handIn();
    const written = stamp();
    sendBack();
    claimItem(project, { id: 'CRI-1', actor: kiln });
    handIn();
    const late = await post('/items/CRI-1/review-marks', {
      evidence: file,
      verdict: 'ok',
      round: written.round,
      handoff: written.handoff,
    });
    expect(late.status).toBe(409);
    expect(await code(late)).toBe('hand_in_moved');
    const now = await post('/items/CRI-1/review-marks', {
      evidence: file,
      verdict: 'ok',
      round: stamp().round,
      handoff: stamp().handoff,
    });
    expect(now.status).toBe(200);
  });

  it('leaves the last words of a note sent again changed, never two notes', async () => {
    handIn();
    const on = stamp();
    await post('/items/CRI-1/notes', { text: 'uno', on, rev: 1 }, 'cap-1');
    const changed = await post('/items/CRI-1/notes', { text: 'uno, mejor', on, rev: 2 }, 'cap-1');
    expect(changed.status).toBe(200);
    expect(await thread()).toEqual(['uno, mejor']);
    // The first words, arriving late, change nothing.
    const late = await post('/items/CRI-1/notes', { text: 'uno', on, rev: 1 }, 'cap-1');
    expect(late.status).toBe(200);
    expect(await thread()).toEqual(['uno, mejor']);
  });

  it('takes back a note that had gone, and never makes one taken back before it came', async () => {
    handIn();
    const on = stamp();
    await post('/items/CRI-1/notes', { text: 'uno', on, rev: 1 }, 'cap-1');
    const taken = await post(
      '/items/CRI-1/notes',
      { text: 'uno', on, rev: 2, withdraw: true },
      'cap-1',
    );
    expect(taken.status).toBe(200);
    expect(await thread()).toEqual([]);

    const early = await post(
      '/items/CRI-1/notes',
      { text: 'dos', on, rev: 2, withdraw: true },
      'cap-2',
    );
    expect(early.status).toBe(200);
    await post('/items/CRI-1/notes', { text: 'dos', on, rev: 1 }, 'cap-2');
    expect(await thread()).toEqual([]);
    expect(notes().map((n) => n.type)).toEqual(['note_left', 'note_withdrawn']);
  });

  it('says it could not change a note the agent already has', async () => {
    const on = stamp();
    await post('/items/CRI-1/notes', { text: 'Ojo', on, rev: 1 }, 'cap-1');
    const changed = await post('/items/CRI-1/notes', { text: 'Ojo, mejor', on, rev: 2 }, 'cap-1');
    expect(changed.status).toBeGreaterThanOrEqual(400);
    expect(await thread()).toEqual(['Ojo']);
  });
});
