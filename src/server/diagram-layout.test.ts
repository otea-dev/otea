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

  // ---- arrows shaped by hand, kept beside the places ----

  const drawing = (...edges: [string, string, string][]) =>
    JSON.stringify({
      format: 1,
      nodes: ['api', 'db', 'cache'].map((id) => ({ id, label: id })),
      edges: edges.map(([id, from, to]) => ({ id, from, to })),
    });
  // What a shape was made for, as the page sends it: the two boxes and where they stood, the
  // arrow's words and how many arrows went from the one to the other.
  const made = (from: string, to: string) => ({
    ends: [from, to],
    words: '',
    among: 1,
    places: [
      { x: 0, y: 0 },
      { x: 400.5, y: -20 },
    ],
  });
  const hand = {
    path: { from: { side: 'r', at: 0 }, to: { side: 'l', at: 12.5 }, via: [300] },
    label: 0.25,
    ...made('api', 'db'),
  };
  const words = (label: number) => ({ label, ...made('api', 'db') });
  const shape = (paths: unknown, from: 'desk' | 'phone' = 'desk', file = 'orders.diagram.json') =>
    call('/items/CRI-1/diagram-layout', { method: 'POST', body: { file, paths } }, from);
  const read = async (from: 'desk' | 'phone' = 'desk', file = 'orders.diagram.json') =>
    (await (await call(`/items/CRI-1/diagram-layout?file=${file}`, {}, from)).json()) as {
      positions: unknown;
      paths: Record<string, unknown>;
    };

  it('keeps an arrow’s shape by its id, with what it was made for, and no event', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));
    const before = selectEvents(project.db, 'CRI-1').length;
    const sent = { ...hand, words: 'writes', among: 2 };

    expect((await shape({ e1: sent })).status).toBe(200);

    expect((await read()).paths).toEqual({ e1: sent });
    expect((await read('phone')).paths).toEqual({ e1: sent });
    expect(selectEvents(project.db, 'CRI-1')).toHaveLength(before);
  });

  it('takes no shape from a paired phone', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));
    await shape({ e1: hand });

    expect((await shape({ e1: words(0.9) }, 'phone')).status).toBe(403);
    expect((await shape({ e1: null }, 'phone')).status).toBe(403);

    expect((await read()).paths).toEqual({ e1: hand });
  });

  it('forgets one shape set to null, and keeps the shapes a write of places says nothing of', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db'], ['e2', 'db', 'cache']));
    await shape({ e1: hand, e2: words(0.5) });

    await move({ api: { x: 1, y: 1 } });
    expect(Object.keys((await read()).paths)).toEqual(['e1', 'e2']);

    await shape({ e2: null });
    expect(Object.keys((await read()).paths)).toEqual(['e1']);
  });

  it('keeps the shape of an arrow a later version lacks or changed, whatever is written meanwhile', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db'], ['e2', 'db', 'cache']));
    await shape({ e1: hand, e2: words(0.5) });
    // A draft with one arrow missing and the other turned round.
    attach('orders.diagram.json', drawing(['e2', 'cache', 'db']));

    expect((await move({ api: { x: 1, y: 1 } })).status).toBe(200);
    expect((await shape({ e2: words(0.7) })).status).toBe(200);

    expect((await read()).paths).toEqual({ e1: hand, e2: words(0.7) });
  });

  // A write of places and shapes, and what it answers.
  const write = async (paths: unknown) => {
    const sent = await call('/items/CRI-1/diagram-layout', {
      method: 'POST',
      body: { file: 'orders.diagram.json', positions: { api: { x: 1, y: 1 } }, paths },
    });
    return { status: sent.status, ...((await sent.json()) as { refused?: string[] }) };
  };

  it('saves the places that come with a shape it refuses, and says which arrow it was', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));

    const answer = await write({ e1: hand, e9: hand, 'new:1': hand });

    expect(answer).toMatchObject({ status: 200, refused: ['e9', 'new:1'] });
    expect((await read()).paths).toEqual({ e1: hand });
    expect(await positions()).toEqual({ api: { x: 1, y: 1 } });
  });

  it('refuses every shape while the newest version cannot be read, and saves the places', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));
    await shape({ e1: hand });
    attach('orders.diagram.json', 'not a diagram');

    expect(await write({ e1: words(0.9) })).toMatchObject({ status: 200, refused: ['e1'] });

    expect((await read()).paths).toEqual({ e1: hand });
    expect(await positions()).toEqual({ api: { x: 1, y: 1 } });
  });

  it('takes a shape away on null, also of an arrow that is gone or in a file that cannot be read', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db'], ['e2', 'db', 'cache']));
    await shape({ e1: hand, e2: words(0.5) });
    attach('orders.diagram.json', drawing(['e2', 'db', 'cache']));
    expect((await shape({ e1: null })).status).toBe(200);
    attach('orders.diagram.json', 'not a diagram');
    expect((await shape({ e2: null })).status).toBe(200);

    expect((await read()).paths).toEqual({});
  });

  it('holds at most 1000 shapes for one file', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));
    const put = project.db.prepare(
      `INSERT INTO diagram_path (item_id, file, edge_id, from_node, to_node, words, among,
         from_x, from_y, to_x, to_y, hand, at)
       VALUES ('CRI-1', 'orders.diagram.json', ?, 'a', 'b', '', 1, 0, 0, 0, 0, '{"label":0.5}', 't')`,
    );
    for (let i = 0; i < 999; i++) put.run(`old${i}`);
    put.run('e1');
    attach('orders.diagram.json', drawing(['e1', 'api', 'db'], ['e2', 'db', 'cache']));

    // One kept already is still written; a new one is not, and the places are saved.
    expect(await write({ e1: hand, e2: hand })).toMatchObject({ status: 200, refused: ['e2'] });
    expect(Object.keys((await read()).paths)).toHaveLength(1000);
    expect((await read()).paths).toMatchObject({ e1: hand });
    expect(await positions()).toEqual({ api: { x: 1, y: 1 } });

    // All of them can be given back at once.
    const all = Object.fromEntries(Array.from({ length: 999 }, (_, i) => [`old${i}`, null]));
    expect((await shape({ ...all, e1: null })).status).toBe(200);
    expect((await read()).paths).toEqual({});
  });

  it('keeps the shape of an arrow whose id is a name every object has', async () => {
    attach(
      'orders.diagram.json',
      drawing(['__proto__', 'api', 'db'], ['constructor', 'db', 'cache']),
    );
    const of = (from: string, to: string) => JSON.stringify({ label: 0.5, ...made(from, to) });
    const sent = JSON.parse(
      `{"__proto__":${of('api', 'db')},"constructor":${of('db', 'cache')}}`,
    ) as unknown;

    expect((await shape(sent)).status).toBe(200);

    const kept = JSON.stringify((await read()).paths);
    expect(kept).toMatch(/"__proto__":\{[^}]*"ends":\["api","db"\]/);
    expect(kept).toMatch(/"constructor":\{[^}]*"ends":\["db","cache"\]/);
  });

  it('names a Mermaid arrow by its two ends', async () => {
    attach('flow.mmd', 'flowchart LR\n  api --> db\n  api --> db\n');

    expect((await shape({ 'api->db#2': hand }, 'desk', 'flow.mmd')).status).toBe(200);

    expect((await read('desk', 'flow.mmd')).paths).toEqual({ 'api->db#2': hand });
  });

  it('refuses a shape no hand makes, and keeps nothing of it', async () => {
    attach('orders.diagram.json', drawing(['e1', 'api', 'db']));
    const port = { side: 'r', at: 0 };
    const path = { from: port, to: port, via: [0] };
    const absurd = [
      { path: { ...path, via: Array.from({ length: 41 }, () => 0) } },
      { path: { ...path, via: [1e9] } },
      { path: { ...path, from: { side: 'x', at: 0 } } },
      { path: { ...path, to: { side: 'r', at: 1e9 } } },
      { path: { from: port, via: [] } },
      { label: 2 },
      { label: 'middle' },
      { colour: 'red' },
      { ends: ['api'] },
      { ends: ['api', 'x'.repeat(3000)] },
      { words: 'x'.repeat(3000) },
      { among: 0 },
      { among: 1.5 },
      { places: [{ x: 0, y: 0 }] },
      {
        places: [
          { x: 1e9, y: 0 },
          { x: 0, y: 0 },
        ],
      },
      7,
    ];

    for (const bad of absurd)
      expect((await shape({ e1: bad === 7 ? 7 : { ...hand, ...(bad as object) } })).status).toBe(
        400,
      );
    // A shape says what it was made for.
    expect((await shape({ e1: { label: 0.5 } })).status).toBe(400);
    const many = Object.fromEntries(Array.from({ length: 1401 }, (_, i) => [`a${i}`, null]));
    expect((await shape(many)).status).toBe(400);

    expect((await read()).paths).toEqual({});
  });

  it('reads places kept before arrows could be shaped', async () => {
    project.db
      .prepare(
        `INSERT INTO diagram_layout (item_id, file, node_id, x, y, at)
         VALUES ('CRI-1', 'orders.diagram.json', 'api', 4, 5, 't')`,
      )
      .run();

    expect(await read()).toEqual({
      file: 'orders.diagram.json',
      positions: { api: { x: 4, y: 5 } },
      paths: {},
    });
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
