import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { createItem, getItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { notesView, replyNote } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { marksOf } from '../app/review-marks.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence } from '../store/queries.ts';
import { insertReplay } from '../store/replays.ts';
import { createServer, type OteaServer } from './server.ts';
import { anonymous, LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

vi.mock('../store/replays.ts', async (original) => {
  const real = await original<typeof import('../store/replays.ts')>();
  return { ...real, insertReplay: vi.fn(real.insertReplay) };
});

// The send-back of a review is one act: every note, the verdicts and the move, or nothing, and
// sent again under the same key it answers the first send. The marks of a file are the person's, from
// the desk or a paired phone.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const kiln = { kind: 'agent' as const, name: 'kiln' };
const you = { kind: 'human' as const, name: 'fede' };

describe('the send-back, the marks and the hand-in over the API', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;
  let shot: number;

  const call = (
    path: string,
    init: { method?: string; body?: unknown; key?: string } = {},
    from: 'desk' | 'phone' = 'desk',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: init.method ?? 'GET',
          headers: {
            host,
            origin: `http://${host}`,
            cookie: from === 'desk' ? SESSION_COOKIE : phoneCookie,
            'content-type': 'application/json',
            ...(init.key === undefined ? {} : { 'idempotency-key': init.key }),
          },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };
  const sendBack = (body: unknown, key?: string) =>
    call('/items/CRI-1/send-back', { method: 'POST', body, ...(key ? { key } : {}) });
  const note = (text: string, place: unknown) => ({ text, anchor: { evidence: shot, place } });

  beforeEach(() => {
    project = memoryProject();
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: you });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    claimItem(project, { id: 'CRI-1', actor: kiln });
    shot = insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: 'eart',
      kind: 'image',
      filename: 'pose.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'a'.repeat(64),
      caption: null,
      createdAt: new Date().toISOString(),
      actor: kiln,
      channel: 'cli',
    });
    handoffItem(project, { id: 'CRI-1', actor: kiln, channel: 'cli', note: 'Listo' });
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('sends every note, the verdict and the move together', async () => {
    const response = await sendBack({
      round: 1,
      notes: [
        note('Alinea', { kind: 'zone', x: 10, y: 10, w: 20, h: 20 }),
        note('El color', { kind: 'item' }),
      ],
      verdicts: [{ evidence: shot, verdict: 'fix' }],
    });
    expect(response.status).toBe(200);
    expect(getItem(project, 'CRI-1').turn).toBe('agent');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(2);
    expect(marksOf(project, 'CRI-1')).toMatchObject([{ verdict: 'fix' }]);
  });

  it('goes to the way back the person picked, in the same one act', async () => {
    const response = await sendBack({
      round: 1,
      to: 'sconcept',
      notes: [note('Alinea', { kind: 'item' })],
    });
    expect(response.status).toBe(200);
    expect(getItem(project, 'CRI-1').state).toBe('sconcept');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(1);
  });

  it('refuses a way that is no way back, and writes nothing', async () => {
    const response = await sendBack({
      round: 1,
      to: 'sanimate',
      notes: [note('Alinea', { kind: 'item' })],
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(getItem(project, 'CRI-1').turn).toBe('human');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
  });

  it('writes nothing when one note is refused: no note, no verdict, no move', async () => {
    const response = await sendBack({
      round: 1,
      notes: [
        note('Alinea', { kind: 'zone', x: 10, y: 10, w: 20, h: 20 }),
        note('Fuera', { kind: 'zone', x: 95, y: 10, w: 20, h: 20 }),
      ],
      verdicts: [{ evidence: shot, verdict: 'fix' }],
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(getItem(project, 'CRI-1').turn).toBe('human');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
    expect(marksOf(project, 'CRI-1')).toHaveLength(0);
  });

  it('answers a send-back sent again under its key with the first, and writes nothing twice', async () => {
    const body = { round: 1, notes: [note('Alinea', { kind: 'item' })], verdicts: [] };
    const first = await sendBack(body, 'k-1');
    const again = await sendBack(body, 'k-1');
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(await again.json()).toEqual(await first.json());
    expect(notesView(project, 'CRI-1').notes).toHaveLength(1);
    // Under another key, or none, the item is no longer in review: refused, nothing doubled.
    const other = await sendBack(body, 'k-2');
    expect(other.status).toBeGreaterThanOrEqual(400);
    expect(notesView(project, 'CRI-1').notes).toHaveLength(1);
  });

  it('takes a note that comes with its id once, however it arrived the first time', async () => {
    // The phone's own send of it, whose answer it never heard, then the send-back that holds it.
    const first = note('Alinea', { kind: 'item' });
    await call('/items/CRI-1/notes', { method: 'POST', body: first, key: 'cap-1' });
    const response = await sendBack({
      round: 1,
      notes: [
        { ...first, id: 'cap-1' },
        // Other words under the same id are another note: nothing typed since is dropped.
        { ...note('Alinea mejor', { kind: 'item' }), id: 'cap-1' },
      ],
    });

    expect(response.status).toBe(200);
    expect(notesView(project, 'CRI-1').notes.map((n) => [n.text, n.client])).toEqual([
      ['Alinea', 'cap-1'],
      ['Alinea mejor', 'cap-1'],
    ]);
  });

  it('is refused, with nothing written, when it was made for another round', async () => {
    const stale = await sendBack({ round: 2, notes: [note('Alinea', { kind: 'item' })] });
    expect(stale.status).toBe(409);
    const without = await sendBack({ notes: [note('Alinea', { kind: 'item' })] });
    expect(without.status).toBe(400);
    expect(getItem(project, 'CRI-1').turn).toBe('human');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
    // Round 1 goes back, round 2 is handed in; a tab still on round 1, or an offline retry under a
    // new key, finds the item at round 2 and writes nothing.
    expect(
      (await sendBack({ round: 1, notes: [note('Alinea', { kind: 'item' })] }, 'k-a')).status,
    ).toBe(200);
    claimItem(project, { id: 'CRI-1', actor: kiln });
    replyNote(project, { id: 'CRI-1', note: 1, text: 'Hecho', actor: kiln, channel: 'cli' });
    insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: 'eart',
      kind: 'image',
      filename: 'pose.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'b'.repeat(64),
      caption: null,
      createdAt: new Date().toISOString(),
      actor: kiln,
      channel: 'cli',
    });
    handoffItem(project, { id: 'CRI-1', actor: kiln, channel: 'cli', note: 'Dos' });
    const retry = await sendBack({ round: 1, notes: [note('Otra', { kind: 'item' })] }, 'k-b');
    expect(retry.status).toBe(409);
    expect(getItem(project, 'CRI-1').turn).toBe('human');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(1);
  });

  it('keeps its replay record in the same write: when it cannot be kept, nothing is written', async () => {
    vi.mocked(insertReplay).mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const response = await sendBack({ round: 1, notes: [note('Alinea', { kind: 'item' })] }, 'k-c');
    expect(response.status).toBe(500);
    expect(getItem(project, 'CRI-1').turn).toBe('human');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
    // The same key, sent again, is a first send.
    const again = await sendBack({ round: 1, notes: [note('Alinea', { kind: 'item' })] }, 'k-c');
    expect(again.status).toBe(200);
    expect(notesView(project, 'CRI-1').notes).toHaveLength(1);
  });

  it('takes marks from the desk and a paired phone, never from another program', async () => {
    const body = { evidence: shot, verdict: 'ok' };
    const phone = await call('/items/CRI-1/review-marks', { method: 'POST', body }, 'phone');
    expect(phone.status).toBe(200);
    const read = (await (await call('/items/CRI-1/hand-in')).json()) as {
      items: { mark: { verdict: string; seen: boolean } }[];
      progress: { ok: number };
    };
    expect(read.items[0]?.mark).toMatchObject({ verdict: 'ok', seen: true });
    expect(read.progress.ok).toBe(1);
    const bare = await anonymous(server, '/p/memory-aaaaaa/api/items/CRI-1/review-marks');
    expect(bare.status).toBeGreaterThanOrEqual(400);
    const post = await Promise.resolve(
      server.app.request('/p/memory-aaaaaa/api/items/CRI-1/review-marks', {
        method: 'POST',
        headers: { host: LOCAL_HOST, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(post.status).toBeGreaterThanOrEqual(400);
    const refused = await call('/items/CRI-1/review-marks', {
      method: 'POST',
      body: { evidence: shot + 50, seen: true },
    });
    expect(refused.status).toBe(404);
  });
});
