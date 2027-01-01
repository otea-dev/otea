import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pairDevice } from '../app/devices.ts';
import { guideView } from '../app/guide-state.ts';
import { memoryMachine } from '../app/machine.ts';
import type { Project } from '../app/project.ts';
import { addRule } from '../app/rules.ts';
import { GUIDE_IDS } from '../core/guide.ts';
import { insertAccount } from '../store/machine.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

const DESK = '192.168.1.20';

type Body = {
  claimed?: boolean;
  why?: string;
  on?: boolean;
  updated?: boolean;
  ask?: boolean;
  ruled?: boolean;
  accounts?: boolean;
  ruleListed?: boolean;
  seen: { id: string; how: string }[];
};

type Reader = ReadableStreamDefaultReader<Uint8Array>;
async function readUntil(reader: Reader, text: string): Promise<void> {
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes(text)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`Stream ended before "${text}"`);
    received += decoder.decode(value, { stream: true });
  }
}

// What the person has seen of the on-screen guide is the person's: the signed-in desk and a paired
// phone read and write it, and nothing else does.
describe('the guide on the server', () => {
  let project: Project;
  let server: OteaServer;
  let machine: ReturnType<typeof memoryMachine>;

  const desk = async (path: string, body?: unknown) => {
    const response = await server.app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: LOCAL_HOST,
        cookie: SESSION_COOKIE,
        ...(body === undefined
          ? {}
          : { 'content-type': 'application/json', origin: `http://${LOCAL_HOST}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const phone = async (path: string, body?: unknown) => {
    const host = `${DESK}:4400`;
    const cookie = `otea_device_4400=${pairDevice(machine, 'Pixel · Chrome').token}`;
    const response = await server.app.request(
      path,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          host,
          cookie,
          ...(body === undefined
            ? {}
            : { 'content-type': 'application/json', origin: `http://${host}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { incoming: { socket: { remoteAddress: '192.168.1.50' } } },
    );
    return { status: response.status, body: (await response.json()) as Body };
  };

  beforeEach(() => {
    project = memoryProject();
    machine = memoryMachine();
    server = createServer(project, {
      token: TOKEN,
      machine,
      lan: { addresses: [DESK] },
      pollIntervalMs: 10,
    });
  });
  afterEach(() => {
    server.close();
    project.db.close();
    machine.close();
  });

  // «Mostrarme dónde» stays after it was told, so what there is to show is said then too.
  it('says there is a rule to show before and after the moment was seen', async () => {
    const say = async () => {
      const { body } = await desk(`/p/${project.identity.id}/api/guide`);
      return [body.ruled, body.ruleListed];
    };
    expect(await say()).toEqual([undefined, undefined]);
    addRule(project, machine, { list: 'project', text: 'Una regla.' });
    expect(await say()).toEqual([true, true]);
    await desk('/api/guide/seen', { id: 'rules' });
    expect(await say()).toEqual([true, true]);
  });

  it('says an account was added only once one is', async () => {
    const said = async () => (await desk(`/p/${project.identity.id}/api/guide`)).body.accounts;
    expect(await said()).toBeUndefined();
    insertAccount(machine, { id: 'a1', harness: 'claude', name: 'work', added_at: 't' });
    expect(await said()).toBe(true);
  });

  it('is told once whoever asks first: the desk and a phone at once, one shows it', async () => {
    const [a, b] = await Promise.all([
      desk('/api/guide/claim', { id: 'board' }),
      phone('/api/guide/claim', { id: 'board' }),
    ]);
    expect([a.body.claimed, b.body.claimed].sort()).toEqual([false, true]);
    // Held, not seen: the box has not been up yet.
    expect((await desk('/api/guide')).body.seen).toHaveLength(0);
    await desk('/api/guide/seen', { id: 'board' });
    expect((await desk('/api/guide')).body.seen).toHaveLength(1);
    expect((await phone('/api/guide')).body.seen).toHaveLength(1);
  });

  it('gives a moment back when its box went away unseen, so it comes again', async () => {
    expect((await desk('/api/guide/claim', { id: 'board' })).body.claimed).toBe(true);
    expect((await phone('/api/guide/claim', { id: 'board' })).body).toMatchObject({
      claimed: false,
      why: 'busy',
    });
    await desk('/api/guide/release', { id: 'board' });
    expect((await phone('/api/guide/claim', { id: 'board' })).body.claimed).toBe(true);
    expect((await desk('/api/guide')).body.seen).toEqual([]);
  });

  it('reads the history once on the first look and tells that the computer is in use', async () => {
    project.db
      .prepare(
        `INSERT INTO conversation_messages (author, author_name, text, at)
         VALUES ('person', 'tú', 'Hola', '2026-12-01T10:00:00Z')`,
      )
      .run();
    const first = (await desk('/api/guide')).body;
    expect(first.updated).toBe(true);
    expect(first.seen.map((s: { id: string; how: string }) => [s.id, s.how])).toContainEqual([
      'talk',
      'known',
    ]);
    expect((await desk('/api/guide')).body.seen).toEqual(first.seen);
  });

  it('is off for everyone when the person turns it off, on any page, and comes back with them', async () => {
    expect((await phone('/api/guide/on', { on: false })).body.on).toBe(false);
    const refused = await desk('/api/guide/claim', { id: 'start' });
    expect(refused.body).toMatchObject({ claimed: false, why: 'off' });
    expect((await desk('/api/guide/on', { on: true })).body.on).toBe(true);
    expect((await desk('/api/guide/rearm', {})).body.seen).toEqual([]);
  });

  // Someone who used Otea before it had guides (src/app/guide-ask.test.ts): the desk or the phone
  // puts the question up, one at a time, and their answer is every page's.
  const usedBefore = () =>
    project.db
      .prepare(
        `INSERT INTO conversation_messages (author, author_name, text, at)
         VALUES ('person', 'tú', 'Hola', '2026-12-01T10:00:00Z')`,
      )
      .run();

  it('asks who used Otea before the guide on one page, and the answer reaches the others', async () => {
    usedBefore();
    expect((await desk('/api/guide')).body.ask).toBe(true);
    expect((await desk('/api/guide/claim', { id: 'board' })).body).toMatchObject({
      claimed: false,
      why: 'ask',
    });
    expect((await phone('/api/guide/ask/claim', { page: 'phone' })).body.claimed).toBe(true);
    expect((await desk('/api/guide/ask/claim', { page: 'tab' })).body).toMatchObject({
      claimed: false,
      why: 'busy',
    });
    await phone('/api/guide/ask/release', { page: 'phone' });
    expect((await desk('/api/guide/ask/claim', { page: 'tab' })).body.claimed).toBe(true);
    const stream = await server.app.request('/p/memory-aaaaaa/api/stream', {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    const reader = stream.body?.getReader() as Reader;
    await readUntil(reader, 'event: ready');
    expect((await desk('/api/guide/ask/answer', { on: false })).body.on).toBe(false);
    await readUntil(reader, 'event: change');
    await reader.cancel();
    const after = (await phone('/api/guide')).body;
    expect(after.on).toBe(false);
    expect(after.ask).toBeUndefined();
  });

  it('does not ask who opened the guide page, and takes an answer with nothing as «closed»', async () => {
    usedBefore();
    expect((await desk('/api/guide')).body.ask).toBe(true);
    expect((await desk('/api/guide/opened', {})).body.ask).toBeUndefined();
    expect((await desk('/api/guide/ask/answer', {})).body.on).toBe(true);
    expect((await desk('/api/guide')).body.ask).toBeUndefined();
  });

  it('tells every open page the moment it is told, so none shows it twice', async () => {
    const stream = await server.app.request('/p/memory-aaaaaa/api/stream', {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    const reader = stream.body?.getReader() as Reader;
    await readUntil(reader, 'event: ready');
    await desk('/api/guide/seen', { id: 'start' });
    await readUntil(reader, 'event: change');
    await reader.cancel();
  });

  it('refuses what is not a moment of the list, and a body that is not one', async () => {
    expect((await desk('/api/guide/claim', { id: 'nope' })).status).toBe(400);
    expect((await desk('/api/guide/claim', { id: 'start', after: 'nope' })).status).toBe(400);
    expect((await desk('/api/guide/claim', {})).status).toBe(400);
    expect((await desk('/api/guide/on', { on: 'yes' })).status).toBe(400);
    expect((await desk('/api/guide/ask/claim', {})).status).toBe(400);
    expect((await desk('/api/guide/ask/claim', { page: 'x'.repeat(65) })).status).toBe(400);
    expect((await desk('/api/guide/ask/answer', { on: 'no' })).status).toBe(400);
    expect(guideView(machine).seen).toEqual([]);
  });

  // An agent is neither: it carries no browser session and no paired device, and a page of another
  // site cannot write as the person either.
  it('cannot be written or read by an agent, or by a page of another site', async () => {
    const asAgent = (path: string, body?: unknown) =>
      server.app.request(path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          host: LOCAL_HOST,
          ...(body === undefined
            ? {}
            : { 'content-type': 'application/json', origin: `http://${LOCAL_HOST}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    expect((await asAgent('/api/guide')).status).toBe(401);
    expect((await asAgent('/api/guide/claim', { id: 'start' })).status).toBe(401);
    expect((await asAgent('/api/guide/seen', { id: 'start' })).status).toBe(401);
    expect((await asAgent('/api/guide/release', { id: 'start' })).status).toBe(401);
    expect((await asAgent('/api/guide/on', { on: false })).status).toBe(401);
    expect((await asAgent('/api/guide/rearm', {})).status).toBe(401);
    expect((await asAgent('/api/guide/opened', {})).status).toBe(401);
    expect((await asAgent('/api/guide/ask/claim', { page: 'a' })).status).toBe(401);
    expect((await asAgent('/api/guide/ask/release', { page: 'a' })).status).toBe(401);
    expect((await asAgent('/api/guide/ask/answer', { on: false })).status).toBe(401);
    const foreign = await server.app.request('/api/guide/on', {
      method: 'POST',
      headers: {
        host: LOCAL_HOST,
        cookie: SESSION_COOKIE,
        'content-type': 'application/json',
        origin: 'http://evil.example',
      },
      body: JSON.stringify({ on: false }),
    });
    expect(foreign.status).toBe(403);
    expect(guideView(machine)).toMatchObject({ on: true, seen: [] });
  });

  // The commands and tools of an agent run in its own process: if none of them can even load what
  // writes the guide, there is no path from an agent to it but the server's routes, which refuse it.
  it('is nowhere in what an agent can run: no command and no tool reaches the guide store', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const touches: string[] = [];
    for (const folder of ['../cli', '../mcp']) {
      const dir = join(here, folder);
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
        const source = readFileSync(join(dir, name), 'utf8');
        if (
          /guide-state|guide-known|GuideRow|selectGuide|insertGuideSeen|core\/guide\.ts/.test(
            source,
          )
        )
          touches.push(`${folder}/${name}`);
      }
    }
    expect(touches).toEqual([]);
    expect(GUIDE_IDS.length).toBeGreaterThan(0);
  });
});
