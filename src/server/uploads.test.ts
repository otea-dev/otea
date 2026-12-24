import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import { addCollection } from '../app/collections.ts';
import { attachEvidence } from '../app/evidence.ts';
import { listItems, showItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf } from '../app/testing.ts';
import { MAX_EVIDENCE_BYTES } from '../core/evidence.ts';
import { evidencePreset } from '../core/testing.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';
import { HUMAN_IN_UI } from './writes.ts';

// The files a request brings wait on disk, in the project, while they arrive; whatever becomes of
// the request, nothing of it stays there.

const ORIGIN = `http://${LOCAL_HOST}`;

let project: Project;
let server: OteaServer;

beforeEach(() => {
  project = projectOf(mkdtempSync(join(tmpdir(), 'otea-uploads-')), memoryContext(evidencePreset));
  addCollection(project, { name: 'proof', preset: 'proof' });
  server = createServer(project, { token: TOKEN });
});

afterEach(() => {
  server.close();
  project.db.close();
  rmSync(project.root, { recursive: true, force: true, maxRetries: 10 });
});

const under = (name: string): string[] => {
  const folder = join(project.dataDir, name);
  return existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((each) => each.isFile())
        .map((each) => join(each.parentPath, each.name))
    : [];
};
const waiting = () =>
  existsSync(join(project.dataDir, 'incoming'))
    ? readdirSync(join(project.dataDir, 'incoming'))
    : [];

async function formOf(files: { name: string; content: string | Uint8Array<ArrayBuffer> }[]) {
  const form = new FormData();
  form.append(
    'item',
    JSON.stringify({ collection: 'proof', type: 'bug', fields: { title: 'Ledge grab' } }),
  );
  for (const { name, content } of files) form.append('file', new File([content], name));
  const sent = new Response(form);
  return {
    type: sent.headers.get('content-type') ?? '',
    bytes: new Uint8Array(await sent.arrayBuffer()),
  };
}

const post = (
  body: RequestInit['body'],
  type: string,
  path = '/items',
  headers: Record<string, string> = {},
) =>
  Promise.resolve(
    server.app.request(`/p/memory-aaaaaa/api${path}`, {
      method: 'POST',
      body,
      headers: {
        host: LOCAL_HOST,
        origin: ORIGIN,
        cookie: SESSION_COOKIE,
        'content-type': type,
        ...headers,
      },
      duplex: 'half',
    } as RequestInit),
  );

// A body in two parts: `between` runs once the server asks for the second, the first being read.
function stepped(bytes: Uint8Array, at: number, between: () => void) {
  let sent = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent++ === 0) return controller.enqueue(bytes.slice(0, at));
        between();
        controller.enqueue(bytes.slice(at));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}

// A form written part by part, for what a browser never sends.
const FORM = 'multipart/form-data; boundary=X';
const written = (...parts: string[]) =>
  new TextEncoder().encode(`${parts.map((part) => `--X\r\n${part}\r\n`).join('')}--X--\r\n`);
const textPart = (name: string, value: string) =>
  `Content-Disposition: form-data; name="${name}"\r\n\r\n${value}`;
const filePart = (naming: string) =>
  `Content-Disposition: form-data; name="file"${naming}\r\n\r\nran`;
const ITEM = textPart(
  'item',
  JSON.stringify({ collection: 'proof', type: 'bug', fields: { title: 'Ledge grab' } }),
);

// A body that arrives in two halves: the second only once the test says.
function halved(bytes: Uint8Array) {
  const half = Math.floor(bytes.length / 2);
  let go: (how: 'rest' | 'cut') => void = () => {};
  const told = new Promise<'rest' | 'cut'>((done) => {
    go = done;
  });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, half));
      void told.then((how) => {
        if (how === 'cut') return controller.error(new Error('the connection was cut'));
        controller.enqueue(bytes.slice(half));
        controller.close();
      });
    },
  });
  return { body, rest: () => go('rest'), cut: () => go('cut') };
}

const until = async (holds: () => boolean) => {
  const end = Date.now() + 5_000;
  while (!holds()) {
    if (Date.now() > end) throw new Error('Timed out waiting for the condition');
    await new Promise((done) => setTimeout(done, 10));
  }
};

const big = () => new Uint8Array(2 * 1024 * 1024).fill(97);

describe('the files of a request', () => {
  it('are on disk, in the project, while the request is still arriving', async () => {
    const { type, bytes } = await formOf([{ name: 'boot.log', content: big() }]);
    const arriving = halved(bytes);
    const answer = post(arriving.body, type);
    try {
      await until(() => under('incoming').some((path) => readFileSync(path).length > 0));
      expect(listItems(project)).toEqual([]);
    } finally {
      arriving.rest();
    }

    expect((await answer).status).toBe(201);
    expect(showItem(project, 'PROOF-1', HUMAN_IN_UI).evidence).toMatchObject([
      { filename: 'boot.log', size: 2 * 1024 * 1024 },
    ]);
    expect(waiting()).toEqual([]);
    expect(under('evidence').map((path) => readFileSync(path).equals(big()))).toEqual([true]);
  });

  it('leave nothing when the request is cut half way', async () => {
    const { type, bytes } = await formOf([{ name: 'boot.log', content: big() }]);
    const arriving = halved(bytes);
    const answer = post(arriving.body, type);
    arriving.cut();

    expect((await answer).status).toBe(500);
    expect(listItems(project)).toEqual([]);
    expect(existsSync(join(project.dataDir, 'incoming'))).toBe(false);
    expect(under('evidence')).toEqual([]);
  });

  it('leave nothing when one of them is refused', async () => {
    const { type, bytes } = await formOf([
      { name: 'boot.log', content: 'log' },
      { name: 'notes.docx', content: 'doc' },
    ]);

    expect((await post(bytes, type)).status).toBe(422);
    expect(existsSync(join(project.dataDir, 'incoming'))).toBe(false);
    expect(under('evidence')).toEqual([]);
  });

  it.each<[string, Record<string, string>, number]>([
    ['from another origin', { origin: 'http://other.example' }, 403],
    ['made for another project', { 'x-otea-project': 'other-bbbbbb' }, 409],
    ['that is not signed in', { cookie: '' }, 401],
  ])('are never written for a request %s', async (_, headers, status) => {
    const { type, bytes } = await formOf([{ name: 'boot.log', content: big() }]);
    let writing = false;
    const body = stepped(bytes, bytes.length / 2, () => {
      writing = existsSync(join(project.dataDir, 'incoming'));
    });

    const response = await post(body, type, '/items', headers);

    expect(response.status).toBe(status);
    expect(writing).toBe(false);
    expect(existsSync(join(project.dataDir, 'incoming'))).toBe(false);
    expect(listItems(project)).toEqual([]);
  });

  it('never make again the folder of a project deleted while they arrive', async () => {
    const { type, bytes } = await formOf([{ name: 'boot.log', content: 'ran' }]);
    // The first part of the body holds the item's words and no file yet.
    const at = Buffer.from(bytes).indexOf('name="file"');

    const response = await post(
      stepped(bytes, at, () => rmSync(project.dataDir, { recursive: true, force: true })),
      type,
    );

    expect(response.status).toBe(404);
    expect(existsSync(project.dataDir)).toBe(false);
  });

  it('are read when a file name comes without quotes', async () => {
    const response = await post(written(ITEM, filePart('; filename=run.log')), FORM);

    expect(response.status).toBe(201);
    expect(showItem(project, 'PROOF-1', HUMAN_IN_UI).evidence).toMatchObject([
      { filename: 'run.log', size: 3 },
    ]);
  });

  it.each([
    ['that is named in a way Otea does not read', "; filename*=UTF-8''run.log"],
    ['with no name', ''],
    ['whose name is cut in two', '; filename="a\\"b.log"'],
  ])('are refused with a file %s, never dropped from the send', async (_, naming) => {
    const response = await post(written(ITEM, filePart(naming)), FORM);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_body' } });
    expect(listItems(project)).toEqual([]);
  });

  it.each([
    [
      'more parts than a send has',
      [ITEM, ...Array.from({ length: 100 }, () => textPart('x', '1'))],
      'A form takes at most 100 parts',
    ],
    [
      'more text than a send has',
      [ITEM, textPart('x', 'a'.repeat(8 * 1024 * 1024))],
      'A form takes at most 8 MB of text',
    ],
  ])('are refused in a form with %s', async (_, parts, words) => {
    const response = await post(written(...parts, filePart('; filename="run.log"')), FORM);

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: { code: 'form_too_large', message: words },
    });
    expect(listItems(project)).toEqual([]);
    expect(existsSync(join(project.dataDir, 'incoming'))).toBe(false);
  });

  it('are refused over the limit with the same words, and leave nothing', async () => {
    const over = new Uint8Array(MAX_EVIDENCE_BYTES + 1);
    const { type, bytes } = await formOf([{ name: 'huge.log', content: over }]);

    const response = await post(bytes, type);

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: { code: 'evidence_too_large', message: 'huge.log is over the 50 MB evidence limit' },
    });
    expect(waiting()).toEqual([]);
  });

  it('are stored once when two requests bring the same ones at once', async () => {
    const { type, bytes } = await formOf([{ name: 'boot.log', content: big() }]);

    const both = await Promise.all([post(bytes.slice(), type), post(bytes.slice(), type)]);

    expect(both.map((each) => each.status)).toEqual([201, 201]);
    expect(under('evidence')).toHaveLength(1);
    expect(waiting()).toEqual([]);
  });

  it('that a server which died left are taken out at the next start', () => {
    const dead = join(project.dataDir, 'incoming', `${madeUpPid(1)}-left`);
    const running = join(project.dataDir, 'incoming', `${process.pid}-now`);
    for (const folder of [dead, running]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, '0'), 'bytes');
    }

    server.close();
    server = createServer(project, { token: TOKEN });

    expect(waiting()).toEqual([`${process.pid}-now`]);
  });
});

describe('a file an agent attaches', () => {
  it('leaves nothing waiting, stored or refused', async () => {
    const { type, bytes } = await formOf([]);
    expect((await post(bytes, type)).status).toBe(201);
    const path = join(project.root, 'run.log');
    writeFileSync(path, 'ran');
    const as = { id: 'PROOF-1', path, actor: HUMAN_IN_UI.actor, channel: 'cli' as const };

    attachEvidence(project, as);
    attachEvidence(project, as);
    expect(() => attachEvidence(project, { ...as, id: 'PROOF-9' })).toThrow();

    expect(waiting()).toEqual([]);
    expect(under('evidence').map((each) => readFileSync(each, 'utf8'))).toEqual(['ran']);
    expect(readFileSync(path, 'utf8')).toBe('ran');
  });
});
