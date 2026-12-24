import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCollection } from '../app/collections.ts';
import type { Project } from '../app/project.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { MAX_MARK_CHARS, MAX_MARKS } from '../core/marks.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// The person's marks on a picture over the API: kept with the file from the conversation, a note,
// a new item; their words left as they typed them; and refused, with nothing kept, when they are
// too many, too long or not on the picture.

const PICTURE = pngBytes(320, 200);
const ZONE = { x: 10, y: 20, w: 100, h: 50, text: '  keep this --as typed ' };
const POINT = { x: 320, y: 200, w: 0, h: 0, text: 'the corner' };
const marked = (...marks: unknown[]) => ({ w: 320, h: 200, marks });

type Marks = { w: number; h: number; marks: { n: number; text: string }[] };

describe('marks over the API', () => {
  let root: string;
  let project: Project;
  let server: OteaServer;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-marks-'));
    project = { ...memoryProject(), dataDir: join(root, '.otea') };
    // A registered project's data folder is there before anything is sent to it.
    mkdirSync(project.dataDir);
    addCollection(project, { name: 'tasks' });
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const call = (path: string, body?: FormData) =>
    Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: body ? 'POST' : 'GET',
          headers: { host: LOCAL_HOST, origin: `http://${LOCAL_HOST}`, cookie: SESSION_COOKIE },
          ...(body ? { body } : {}),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );

  const form = (part: string, value: unknown, pictures = 1, bytes: Buffer = PICTURE) => {
    const body = new FormData();
    body.append(part, JSON.stringify(value));
    for (let n = 0; n < pictures; n++) {
      body.append('file', new File([new Uint8Array(bytes)], `shot-${n + 1}.png`));
    }
    return body;
  };

  const kept = () =>
    ['conversation_attachments', 'bandeja_attachments', 'evidence'].map(
      (table) => project.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,
    );

  it('keeps them with the message, numbered across its pictures, the words as typed', async () => {
    const sent = await call(
      '/conversation/messages',
      form('message', { text: 'look', marks: [marked(ZONE), marked(POINT)] }, 2),
    );
    expect(sent.status).toBe(201);

    const read = (await (await call('/conversation')).json()) as {
      messages: { text: string; attachments: { marks?: Marks }[] }[];
    };
    const [message] = read.messages;
    expect(message?.text).toBe('look');
    expect(message?.attachments.map((file) => file.marks)).toEqual([
      { w: 320, h: 200, marks: [{ n: 1, ...ZONE }] },
      { w: 320, h: 200, marks: [{ n: 2, ...POINT }] },
    ]);
  });

  it('keeps them with a note, a file without marks left without', async () => {
    const sent = await call(
      '/bandeja',
      form('message', { text: 'later', marks: [null, marked(ZONE)] }, 2),
    );
    expect(sent.status).toBe(201);

    const read = (await (await call('/bandeja')).json()) as {
      entries: { text: string; attachments: { marks?: Marks }[] }[];
    };
    expect(read.entries[0]?.text).toBe('later');
    expect(read.entries[0]?.attachments.map((file) => file.marks?.marks[0]?.text)).toEqual([
      undefined,
      ZONE.text,
    ]);
  });

  it('keeps them with the picture of a new item', async () => {
    const made = await call(
      '/items',
      form('item', {
        collection: 'tasks',
        fields: { title: 'Owl', description: 'd' },
        evidence: [{ marks: marked(ZONE) }],
      }),
    );
    expect(made.status).toBe(201);

    const { id } = (await made.json()) as { id: string };
    const item = (await (await call(`/items/${id}`)).json()) as {
      fields: Record<string, unknown>;
      evidence: { marks?: Marks }[];
    };
    expect(item.fields.description).toBe('d');
    expect(item.evidence[0]?.marks).toEqual({ w: 320, h: 200, marks: [{ n: 1, ...ZONE }] });
  });

  it('keeps them with a file added to an item, and refuses there what it refuses elsewhere', async () => {
    const made = await call(
      '/items',
      form('item', { collection: 'tasks', fields: { title: 'Owl', description: 'd' } }, 0),
    );
    const { id } = (await made.json()) as { id: string };

    const bad = await call(
      `/items/${id}/evidence`,
      form('evidence', [{ marks: marked({ ...ZONE, x: 221 }) }]),
    );
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Not sent: mark 1 is outside shot-1.png');
    expect(kept()).toEqual([0, 0, 0]);

    const sent = await call(
      `/items/${id}/evidence`,
      form('evidence', [{}, { marks: marked(ZONE) }], 2),
    );
    expect(sent.status).toBe(201);
    const item = (await (await call(`/items/${id}`)).json()) as {
      evidence: { marks?: Marks }[];
    };
    expect(item.evidence.map((file) => file.marks)).toEqual([
      undefined,
      { w: 320, h: 200, marks: [{ n: 1, ...ZONE }] },
    ]);
  });

  it.each([
    [
      'too many in one send',
      marked(...Array.from({ length: MAX_MARKS + 1 }, () => POINT)),
      `one send takes at most ${MAX_MARKS} marks`,
    ],
    [
      'a note too long',
      marked({ ...ZONE, text: 'a'.repeat(MAX_MARK_CHARS + 1) }),
      `the note of mark 1 takes at most ${MAX_MARK_CHARS} characters`,
    ],
    [
      'too much in all',
      marked(...Array.from({ length: 40 }, () => ({ ...ZONE, text: 'a'.repeat(1900) }))),
      'take at most 64 KB in one send',
    ],
    ['a zone past the edge', marked({ ...ZONE, x: 221 }), 'mark 1 is outside shot-1.png'],
    ['a negative place', marked({ ...ZONE, x: -1 }), 'not in the shape Otea reads'],
    ['a note with no words', marked({ ...ZONE, text: '  ' }), 'mark 1 has no note'],
    [
      'another size',
      { w: 640, h: 400, marks: [ZONE] },
      'are for a picture of 640 × 400 px, and it is 320 × 200 px',
    ],
  ])('refuses %s with a plain sentence and keeps nothing', async (_name, marks, why) => {
    for (const [path, part, value] of [
      ['/conversation/messages', 'message', { text: 'x', marks: [marks] }],
      ['/bandeja', 'message', { text: 'x', marks: [marks] }],
      [
        '/items',
        'item',
        { collection: 'tasks', fields: { title: 'x', description: 'd' }, evidence: [{ marks }] },
      ],
    ] as const) {
      const refused = await call(path, form(part, value));
      expect(refused.status, path).toBe(422);
      const { error } = (await refused.json()) as { error: { message: string } };
      expect(error.message).toMatch(/^Not sent: /);
      expect(error.message).toContain(why);
    }
    expect(kept()).toEqual([0, 0, 0]);
    expect(project.db.prepare('SELECT count(*) AS n FROM items').get()?.n).toBe(0);
  });

  it('refuses marks on a file that is no picture, and marks with no file', async () => {
    const text = form('message', { text: 'x', marks: [marked(ZONE)] }, 1, Buffer.from('boot\n'));
    expect((await call('/conversation/messages', text)).status).toBe(422);

    const alone = form('message', { text: 'x', marks: [marked(ZONE)] }, 0);
    expect((await call('/conversation/messages', alone)).status).toBe(400);
    expect(kept()).toEqual([0, 0, 0]);
  });
});
