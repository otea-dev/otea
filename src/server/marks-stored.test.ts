import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachFiles } from '../app/intake.ts';
import { createItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf, publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { jpegHeader, pngBytes } from '../core/facts-testing.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';
import { HUMAN_IN_UI } from './writes.ts';

// The person marks a picture they attached, after it was stored: kept beside its file, whose row
// is never touched, and only for them and their own pictures.

const ORIGIN = `http://${LOCAL_HOST}`;
const PICTURE = pngBytes(320, 200);
const ZONE = { x: 10, y: 20, w: 100, h: 50, text: '  keep this --as typed ' };
const marked = (...marks: unknown[]) => ({ w: 320, h: 200, marks });

type Entry = {
  id: number;
  filename: string;
  markable?: true;
  marks?: { over?: true; marks: { n: number; text: string }[] };
};

describe('POST /api/items/:id/evidence/:evidence/marks', () => {
  let project: Project;
  let server: OteaServer;
  let item: string;

  const call = (path: string, init: RequestInit = {}, cookie = SESSION_COOKIE) =>
    Promise.resolve(
      server.app.request(`/p/memory-aaaaaa/api${path}`, {
        ...init,
        headers: { host: LOCAL_HOST, origin: ORIGIN, cookie, ...init.headers },
      }),
    );

  const attach = async (name: string, marks?: unknown, bytes: Buffer = PICTURE) => {
    const body = new FormData();
    if (marks) body.append('evidence', JSON.stringify([{ marks }]));
    body.append('file', new File([new Uint8Array(bytes)], name));
    const sent = await call(`/items/${item}/evidence`, { method: 'POST', body });
    expect(sent.status).toBe(201);
    return ((await sent.json()) as Entry[])[0] as Entry;
  };

  const mark = (evidence: number, marks: unknown, cookie = SESSION_COOKIE) =>
    call(
      `/items/${item}/evidence/${evidence}/marks`,
      {
        method: 'POST',
        body: JSON.stringify({ marks }),
        headers: { 'content-type': 'application/json' },
      },
      cookie,
    );

  const read = async (evidence: number) => {
    const page = (await (await call(`/items/${item}`)).json()) as { evidence: Entry[] };
    return page.evidence.find(({ id }) => id === evidence) as Entry;
  };

  const rows = (table: string) => project.db.prepare(`SELECT * FROM ${table}`).all();

  beforeEach(() => {
    project = projectOf(mkdtempSync(join(tmpdir(), 'otea-marks-stored-')), memoryContext());
    publishAs(project, creatures(), 'bcreatures');
    item = createItem(project, {
      collection: 'Criaturas',
      title: 'Owl',
      fields: { fdesc: 'an owl' },
      ...HUMAN_IN_UI,
    }).id;
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(project.root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('keeps them beside the file, whose row and the item history stay as they were', async () => {
    const { id } = await attach('shot.png');
    expect(await read(id)).toMatchObject({ markable: true });
    const before = [rows('evidence'), rows('events'), rows('review_marks')];

    expect((await mark(id, marked(ZONE))).status).toBe(200);

    expect([rows('evidence'), rows('events'), rows('review_marks')]).toEqual(before);
    const entry = await read(id);
    // Not drawn on the stored picture: said so, for who draws or reads them.
    expect(entry.marks).toEqual({ w: 320, h: 200, over: true, marks: [{ n: 1, ...ZONE }] });
    expect(entry.markable).toBe(true);
  });

  it('keeps every version, and takes them off with none', async () => {
    const { id } = await attach('shot.png');
    await mark(id, marked(ZONE));
    await mark(id, marked({ ...ZONE, text: 'other words' }));
    // The same again is no new version.
    await mark(id, marked({ ...ZONE, text: 'other words' }));
    expect((await read(id)).marks?.marks).toMatchObject([{ text: 'other words' }]);

    expect((await mark(id, null)).status).toBe(200);

    expect(await read(id)).not.toHaveProperty('marks');
    expect(rows('evidence_marks')).toHaveLength(3);
    expect(() => project.db.exec("UPDATE evidence_marks SET marks = 'x'")).toThrow(/append-only/);
  });

  it('takes none for a file of an agent, nor for one that came with marks drawn on it', async () => {
    const [agents] = attachFiles(
      project,
      { id: item, actor: { kind: 'agent', name: 'sol' }, channel: 'cli' },
      [{ filename: 'agent.png', bytes: PICTURE, module: 'eart' }],
    );
    const drawn = await attach('drawn.png', marked(ZONE));
    const text = await attach('notes.txt', undefined, Buffer.from('not a picture'));

    for (const id of [agents?.id as number, drawn.id, text.id]) {
      expect((await mark(id, marked(ZONE))).status).toBe(403);
      expect((await mark(id, null)).status).toBe(403);
      expect(await read(id)).not.toHaveProperty('markable');
    }
    expect(rows('evidence_marks')).toEqual([]);
  });

  it('refuses marks off the picture, a file of another item and a browser not signed in', async () => {
    const { id } = await attach('shot.png');
    expect((await mark(id, marked({ ...ZONE, x: 300 }))).status).toBe(422);
    expect((await mark(id, { w: 1, h: 1, marks: [ZONE] })).status).toBe(422);
    expect((await mark(id + 99, marked(ZONE))).status).toBe(404);
    expect((await mark(id, marked(ZONE), '')).status).toBe(401);
    expect(rows('evidence_marks')).toEqual([]);
  });

  // A phone's photo lies on its side and says so: it is marked as the person sees it.
  it('takes them on a turned photo in the size it is drawn at', async () => {
    const exif = Buffer.from(
      '4578696600004d4d002a00000008000101120003000000010006000000000000',
      'hex',
    );
    const length = Buffer.alloc(2);
    length.writeUInt16BE(exif.length + 2);
    const plain = jpegHeader(800, 600);
    const turned = Buffer.concat([
      plain.subarray(0, 2),
      Buffer.from([0xff, 0xe1]),
      length,
      exif,
      plain.subarray(2),
    ]);
    const { id } = await attach('photo.jpg', undefined, turned);

    const zone = { x: 500, y: 700, w: 50, h: 50, text: 'near the foot' };
    expect((await mark(id, { w: 600, h: 800, marks: [zone] })).status).toBe(200);
  });

  it('takes none once the item is closed', async () => {
    const { id } = await attach('shot.png');
    project.db.prepare("UPDATE items SET state = 'done' WHERE id = ?").run(item);

    expect(await read(id)).not.toHaveProperty('markable');
    const refused = await mark(id, marked(ZONE));
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(rows('evidence_marks')).toEqual([]);
  });
});
