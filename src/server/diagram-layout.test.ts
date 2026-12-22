import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { createItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence, selectEvents } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// Where the person put the boxes of an item's diagram: kept on the server, the same on the desk and
// a paired phone, and nobody's request: no event, no note.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const kiln = { kind: 'agent' as const, name: 'kiln' };

describe('a diagram’s layout, over the API', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  const call = (
    path: string,
    init: { method?: string; body?: unknown; origin?: string; cookie?: string } = {},
    from: 'desk' | 'phone' = 'desk',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    const headers = {
      host,
      origin: init.origin ?? `http://${host}`,
      cookie: init.cookie ?? (from === 'desk' ? SESSION_COOKIE : phoneCookie),
      'content-type': 'application/json',
    };
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: init.method ?? 'GET',
          headers,
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };

  const layout = '/items/CRI-1/diagram-layout?file=orders.diagram.json';
  const move = (
    positions: unknown,
    from: 'desk' | 'phone' = 'desk',
    file = 'orders.diagram.json',
  ) => call('/items/CRI-1/diagram-layout', { method: 'POST', body: { file, positions } }, from);
  const positions = async (from: 'desk' | 'phone' = 'desk') =>
    ((await (await call(layout, {}, from)).json()) as { positions: unknown }).positions;

  beforeEach(() => {
    project = memoryProject();
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'fede' } });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: null,
      kind: 'diagram',
      filename: 'orders.diagram.json',
      contentType: 'text/plain',
      size: 1,
      sha256: 'a'.repeat(64),
      caption: null,
      createdAt: '2026-11-17T09:00:00.000Z',
      actor: kiln,
      channel: 'cli',
    });
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('keeps what the desk or the phone moved, by box, and forgets a box set to null', async () => {
    const before = selectEvents(project.db, 'CRI-1').length;

    expect((await move({ api: { x: 10.04, y: -20 }, db: { x: 5, y: 5 } })).status).toBe(200);
    expect((await move({ api: { x: 30, y: 40 }, db: null }, 'phone')).status).toBe(200);

    expect(await positions()).toEqual({ api: { x: 30, y: 40 } });
    expect(await positions('phone')).toEqual({ api: { x: 30, y: 40 } });
    expect(selectEvents(project.db, 'CRI-1')).toHaveLength(before);
  });

  it('takes nothing from a page that is not signed in or from another origin', async () => {
    const body = { file: 'orders.diagram.json', positions: { api: { x: 1, y: 1 } } };
    const stranger = await call('/items/CRI-1/diagram-layout', {
      method: 'POST',
      body,
      cookie: '',
    });
    const other = await call('/items/CRI-1/diagram-layout', {
      method: 'POST',
      body,
      origin: 'http://evil.test',
    });

    expect(stranger.status).toBeGreaterThanOrEqual(401);
    expect(other.status).toBe(403);
    expect(await positions()).toEqual({});
  });

  it('refuses what is no position, and a diagram the item does not have', async () => {
    expect((await move({ api: { x: 'left', y: 1 } })).status).toBe(400);
    expect((await move({ api: { x: 1e9, y: 1 } })).status).toBe(400);
    expect((await move({ 'a b': { x: 1, y: 1 } })).status).toBe(400);
    expect((await move({ api: { x: 1, y: 1 } }, 'desk', 'other.diagram.json')).status).toBe(404);
    expect(await positions()).toEqual({});
  });
});
