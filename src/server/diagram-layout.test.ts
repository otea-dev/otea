import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { evidenceDir, evidenceFile } from '../app/evidence.ts';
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

  let dataDir: string;

  // A version of the diagram on the item, its bytes where the server reads them: under their hash,
  // or they would not be the file handed in.
  const attach = (filename: string, source: string) => {
    const sha256 = createHash('sha256').update(source).digest('hex');
    mkdirSync(evidenceDir(dataDir), { recursive: true });
    writeFileSync(evidenceFile(dataDir, sha256), source);
    insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: null,
      kind: 'diagram',
      filename,
      contentType: 'text/plain',
      size: source.length,
      sha256,
      caption: null,
      createdAt: '2026-11-17T09:00:00.000Z',
      actor: kiln,
      channel: 'cli',
    });
    return evidenceFile(dataDir, sha256);
  };
  const boxes = (...ids: string[]) =>
    JSON.stringify({ format: 1, nodes: ids.map((id) => ({ id, label: id })) });

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'otea-layout-'));
    project = { ...memoryProject(), dataDir };
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    attach('orders.diagram.json', boxes('api', 'db'));
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('places a box whose Mermaid name is long, and passes over ids that are no box', async () => {
    const long = `service_${'x'.repeat(100)}`;
    attach('flow.mmd', `flowchart LR\n  ${long} --> b\n`);

    const moved = await move({ [long]: { x: 1, y: 2 }, ghost: { x: 3, y: 4 } }, 'desk', 'flow.mmd');

    expect(moved.status).toBe(200);
    expect(((await moved.json()) as { positions: unknown }).positions).toEqual({
      [long]: { x: 1, y: 2 },
    });
  });

  it('keeps the place of a box whose id is a name every object has', async () => {
    attach('orders.diagram.json', boxes('__proto__', 'constructor'));
    const sent = JSON.parse('{"__proto__":{"x":1,"y":2},"constructor":{"x":3,"y":4}}') as unknown;

    expect((await move(sent)).status).toBe(200);

    expect(JSON.stringify(await positions())).toContain('"__proto__":{"x":1,"y":2}');
    expect(JSON.stringify(await positions())).toContain('"constructor":{"x":3,"y":4}');
  });

  it('forgets the boxes that left the diagram', async () => {
    await move({ api: { x: 1, y: 1 }, db: { x: 2, y: 2 } });
    attach('orders.diagram.json', boxes('api', 'cache'));

    await move({ cache: { x: 3, y: 3 } });

    expect(await positions()).toEqual({ api: { x: 1, y: 1 }, cache: { x: 3, y: 3 } });
  });

  it('refuses a body larger than any layout', async () => {
    const response = await move({ api: { x: 1, y: 1 }, pad: 'x'.repeat(200_000) });

    expect(response.status).toBe(413);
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

  it('gives the desk and the phone the diagram as Otea reads it, one at a time', async () => {
    const read = (file: string, from: 'desk' | 'phone' = 'desk') =>
      call(`/items/CRI-1/diagram?file=${file}`, {}, from);

    for (const from of ['desk', 'phone'] as const) {
      const answer = await read('orders.diagram.json', from);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({
        file: 'orders.diagram.json',
        model: { nodes: [{ id: 'api' }, { id: 'db' }] },
      });
    }
    expect((await read('other.diagram.json')).status).toBe(404);
    expect((await read('all')).status).toBe(404);
  });

  it('one diagram file that cannot be read fails for itself, never the page of the item', async () => {
    const stored = attach('other.diagram.json', boxes('web'));
    rmSync(stored);
    mkdirSync(stored);

    const page = await call('/items/CRI-1');
    const read = await call('/items/CRI-1/diagram?file=other.diagram.json');

    expect(page.status).toBe(200);
    expect(await read.json()).toMatchObject({
      file: 'other.diagram.json',
      why: expect.any(String),
    });
    const good = await call('/items/CRI-1/diagram?file=orders.diagram.json');
    expect(await good.json()).toMatchObject({ model: { nodes: [{ id: 'api' }, { id: 'db' }] } });
  });

  it('says of a file freed or changed since it was last read what a fresh reading would', async () => {
    const read = async () => {
      const page = (await (await call('/items/CRI-1')).json()) as {
        evidence: { boxes?: string[] }[];
      };
      return page.evidence.map(({ boxes }) => boxes?.length);
    };
    const changed = attach('other.diagram.json', boxes('web'));
    const freed = attach('third.diagram.json', boxes('cli'));
    expect(await read()).toEqual([2, 1, 1]);

    writeFileSync(changed, boxes('web', 'job'));
    rmSync(freed);

    expect(await read()).toEqual([2, undefined, undefined]);
  });

  it('refuses what is no position, and a diagram the item does not have', async () => {
    expect((await move({ api: { x: 'left', y: 1 } })).status).toBe(400);
    expect((await move({ api: { x: 1e9, y: 1 } })).status).toBe(400);
    expect((await move({ api: { x: 1, y: 1 } }, 'desk', 'other.diagram.json')).status).toBe(404);
    expect(await positions()).toEqual({});
  });
});
