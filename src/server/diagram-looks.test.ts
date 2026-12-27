import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { detachEvidence, evidenceDir, evidenceFile } from '../app/evidence.ts';
import { createItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import type { Actor } from '../core/item.ts';
import { insertEvidence, selectEvents } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// What the person chose for the boxes and arrows of an item's diagram: kept on the server beside
// their places, the same on the desk and a paired phone, and nobody's request: no event, no note.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const kiln = { kind: 'agent' as const, name: 'kiln' };

describe('a diagram’s looks, over the API', () => {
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

  const FILE = 'orders.diagram.json';
  const change = (changes: object, from: 'desk' | 'phone' = 'desk', file = FILE) =>
    call('/items/CRI-1/diagram-looks', { method: 'POST', body: { file, ...changes } }, from);
  const looks = async (from: 'desk' | 'phone' = 'desk') =>
    (
      (await (await call(`/items/CRI-1/diagram-looks?file=${FILE}`, {}, from)).json()) as {
        looks: unknown;
      }
    ).looks;

  let dataDir: string;
  // Stored under their hash, or they would not be the files handed in.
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
  };
  const diagram = (boxes: string[], arrows: string[] = []) =>
    JSON.stringify({
      format: 1,
      nodes: boxes.map((id) => ({ id, label: id })),
      edges: arrows.map((id) => ({ id, from: boxes[0], to: boxes.at(-1) })),
    });

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'otea-looks-'));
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
    attach(FILE, diagram(['api', 'db'], ['e1', 'e2']));
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('keeps what the desk or the phone chose, and takes away what is set to null', async () => {
    const before = selectEvents(project.db, 'CRI-1').length;
    const first = await change({
      boxes: { api: { shape: 'diamond', color: 'teal' }, db: { icon: 'none' } },
      arrows: { e1: { line: 'dashed', width: 'thick' } },
      style: { colour: false, kinds: true, icons: true },
    });
    expect(first.status).toBe(200);
    expect((await change({ boxes: { db: null }, style: null }, 'phone')).status).toBe(200);

    const kept = {
      boxes: { api: { shape: 'diamond', color: 'teal' } },
      arrows: { e1: { line: 'dashed', width: 'thick' } },
    };
    expect(await looks()).toEqual(kept);
    expect(await looks('phone')).toEqual(kept);
    expect(selectEvents(project.db, 'CRI-1')).toHaveLength(before);
  });

  it('holds in a later round, and forgets what left the diagram', async () => {
    await change({
      boxes: { api: { color: 'teal' }, db: { color: 'rose' } },
      arrows: { e1: { line: 'dotted' }, e2: { line: 'dashed' } },
    });
    attach(FILE, diagram(['api', 'cache'], ['e2']));

    expect(await looks()).toMatchObject({ boxes: { api: { color: 'teal' } } });
    await change({ boxes: { cache: { color: 'plum' } }, arrows: { ghost: { line: 'dotted' } } });

    expect(await looks()).toEqual({
      boxes: { api: { color: 'teal' }, cache: { color: 'plum' } },
      arrows: { e2: { line: 'dashed' } },
    });
  });

  it('takes only names from its own lists', async () => {
    for (const changes of [
      { boxes: { api: { color: 'green' } } },
      { boxes: { api: { shape: 'blob' } } },
      { boxes: { api: { icon: '<svg>' } } },
      { boxes: { api: { color: 'teal', css: 'x' } } },
      { arrows: { e1: { line: 'wavy' } } },
      { arrows: { e1: { width: 3 } } },
      { style: { colour: 'yes', kinds: true, icons: true } },
      { style: { colour: true } },
    ]) {
      expect((await change(changes)).status, JSON.stringify(changes)).toBe(400);
    }
    expect((await change({ boxes: { api: {} } }, 'desk', 'other.diagram.json')).status).toBe(404);
    expect(await looks()).toEqual({ boxes: {}, arrows: {} });
  });

  it('keeps the look of a box whose id is a name every object has', async () => {
    attach(FILE, diagram(['__proto__', 'constructor']));
    const boxes = JSON.parse('{"__proto__":{"color":"teal"},"constructor":{"color":"rose"}}');

    expect((await change({ boxes })).status).toBe(200);

    const kept = JSON.stringify(await looks());
    expect(kept).toContain('"__proto__":{"color":"teal"}');
    expect(kept).toContain('"constructor":{"color":"rose"}');
  });

  it('refuses a body larger than any set of looks', async () => {
    const response = await change({ boxes: {}, pad: 'x'.repeat(200_000) });

    expect(response.status).toBe(413);
  });

  it('takes nothing from a page that is not signed in or from another origin', async () => {
    const body = { file: FILE, boxes: { api: { color: 'teal' } } };
    const post = { method: 'POST', body };
    const stranger = await call('/items/CRI-1/diagram-looks', { ...post, cookie: '' });
    const other = await call('/items/CRI-1/diagram-looks', {
      ...post,
      origin: 'http://evil.test',
    });

    expect(stranger.status).toBeGreaterThanOrEqual(401);
    expect(other.status).toBe(403);
    expect(await looks()).toEqual({ boxes: {}, arrows: {} });
  });

  const picture = (item: string, filename: string, actor: Actor = kiln) =>
    insertEvidence(project.db, {
      itemId: item,
      role: 'single',
      module: null,
      kind: 'image',
      filename,
      contentType: 'image/png',
      size: 1,
      sha256: createHash('sha256').update(`${item}/${filename}`).digest('hex'),
      caption: null,
      createdAt: '2026-11-17T09:00:00.000Z',
      actor,
      channel: actor.kind === 'human' ? 'ui' : 'cli',
    });

  it('puts a picture of the item in a box, the person’s own too, and lists those only', async () => {
    createItem(project, {
      collection: 'Criaturas',
      title: 'Otra',
      fields: { fdesc: 'x' },
      actor: kiln,
      channel: 'cli',
    });
    const mine = picture('CRI-1', 'mine.png', { kind: 'human', name: 'human' });
    const theirs = picture('CRI-2', 'other.png');

    const listed = await (await call('/items/CRI-1/diagram-pictures', {}, 'phone')).json();
    expect(listed).toEqual({ pictures: [{ id: mine, name: 'mine.png', same: [] }] });

    expect((await change({ boxes: { api: { picture: mine } } })).status).toBe(200);
    expect(await looks('phone')).toEqual({ boxes: { api: { picture: mine } }, arrows: {} });

    for (const not of [theirs, mine + 50]) {
      expect((await change({ boxes: { db: { picture: not } } })).status).toBeGreaterThanOrEqual(
        400,
      );
    }
    expect(await looks()).toEqual({ boxes: { api: { picture: mine } }, arrows: {} });
  });

  it('draws a box in its words once its picture left the item', async () => {
    const mine = picture('CRI-1', 'mine.png', { kind: 'human', name: 'human' });
    await change({ boxes: { api: { picture: mine, color: 'teal' } } });

    detachEvidence(project, {
      id: 'CRI-1',
      evidence: mine,
      actor: { kind: 'human', name: 'human' },
      channel: 'ui',
    });

    expect(await looks()).toEqual({
      boxes: { api: { color: 'teal', picture: 'none' } },
      arrows: {},
    });
  });

  it('keeps a picture that left the item through other changes, and refuses nothing for it', async () => {
    const mine = picture('CRI-1', 'mine.png', { kind: 'human', name: 'human' });
    await change({ boxes: { api: { picture: mine, color: 'teal' } } });
    detachEvidence(project, {
      id: 'CRI-1',
      evidence: mine,
      actor: { kind: 'human', name: 'human' },
      channel: 'ui',
    });
    const kept = () =>
      project.db
        .prepare("SELECT target, look FROM diagram_look WHERE part = 'box' ORDER BY target")
        .all()
        .map(({ target, look }) => [target, JSON.parse(String(look))]);

    // As the page says it back: the picture it was given to draw, which is none.
    expect((await change({ boxes: { api: { picture: 'none', color: 'plum' } } })).status).toBe(200);
    expect(kept()).toEqual([['api', { picture: mine, color: 'plum' }]]);
    // An undo of before the file left names it: the whole batch is taken.
    const batch = { boxes: { api: { picture: mine }, db: { color: 'rose' } } };
    expect((await change(batch)).status).toBe(200);
    expect(kept()).toEqual([
      ['api', { picture: mine }],
      ['db', { color: 'rose' }],
    ]);
  });
});
