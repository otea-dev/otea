import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Engine, workerEngine } from '../../ui/src/voice/engine.ts';
import { toPcm } from '../../ui/src/voice/wire.ts';
import { listDevices, pairDevice } from '../app/devices.ts';
import { openMachine } from '../app/machine.ts';
import { type ComputerVoice, computerVoice, type VoiceModels } from '../app/voice-computer.ts';
import { fakeEngine, fakeModels, fakeWorker, said, speech } from '../app/voice-testing.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

const DESK = '192.168.1.24';
const LAN_HOST = `${DESK}:4400`;
const PHONE = '192.168.1.50';
const RATE = 16000;

type From = 'desk' | 'phone' | 'other-phone' | 'nobody' | 'unpaired';

interface Served {
  server: OteaServer;
  voice: ComputerVoice;
  send(from: From, path: string, init?: Sent): Promise<Response>;
  close(): void;
}

interface Sent {
  method?: string;
  body?: unknown;
  audio?: Uint8Array;
  headers?: Record<string, string>;
}

function serve(
  options: {
    models?: VoiceModels;
    engine?: Engine;
    now?: () => number;
    env?: { OTEA_HOME: string };
  } = {},
): Served {
  const project = memoryProject();
  const voice = computerVoice({
    models: options.models ?? fakeModels(),
    engine: options.engine ?? fakeEngine(),
    ...(options.now ? { now: options.now } : {}),
  });
  const server = createServer(project, {
    token: TOKEN,
    voice,
    lan: { addresses: [DESK] },
    ...(options.env ? { env: options.env, machine: openMachine(options.env) } : {}),
  });
  const phone = pairDevice(server.machine, 'Pixel · Chrome').token;
  const second = pairDevice(server.machine, 'Tablet · Chrome').token;
  return {
    server,
    voice,
    send(from, path, { method = 'POST', body, audio, headers } = {}) {
      const local = from === 'desk' || from === 'nobody';
      const host = local ? LOCAL_HOST : LAN_HOST;
      const cookie =
        from === 'desk'
          ? SESSION_COOKIE
          : from === 'phone'
            ? `otea_device_4400=${phone}`
            : from === 'other-phone'
              ? `otea_device_4400=${second}`
              : '';
      return Promise.resolve(
        server.app.request(
          `/api/voice${path}`,
          {
            method,
            headers: {
              host,
              cookie,
              origin: `http://${host}`,
              'content-type': audio ? 'application/octet-stream' : 'application/json',
              ...headers,
            },
            ...(method === 'GET'
              ? {}
              : { body: audio ? new Uint8Array(audio) : JSON.stringify(body ?? {}) }),
          },
          { incoming: { socket: { remoteAddress: local ? '127.0.0.1' : PHONE } } },
        ),
      );
    },
    close() {
      server.close();
      project.db.close();
      // A machine store on disk is its opener's to close.
      if (options.env) server.machine.close();
    },
  };
}

const open = async (to: Served, from: From = 'phone') => {
  const response = await to.send(from, '/sessions', { body: { model: 'parakeet', lang: 'es' } });
  expect(response.status).toBe(201);
  return ((await response.json()) as { session: string }).session;
};

const code = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

// The audio in pieces of half a second, as the page sends it.
async function sendAll(to: Served, from: From, session: string, audio: Float32Array) {
  for (let at = 0; at < audio.length; at += RATE / 2) {
    const response = await to.send(from, `/sessions/${session}/audio?at=${at}`, {
      audio: toPcm(audio.subarray(at, at + RATE / 2)),
    });
    expect(response.status).toBe(200);
  }
  return to.send(from, `/sessions/${session}/end`, { body: { at: audio.length } });
}

describe('who may dictate to the computer', () => {
  let to: Served;
  beforeEach(() => {
    to = serve();
  });
  afterEach(() => to.close());

  it.each(['desk', 'phone'] as const)('the %s may, from its own page', async (from) => {
    const view = await to.send(from, '', { method: 'GET' });
    expect(view.status).toBe(200);
    expect(await view.json()).toMatchObject({ models: { parakeet: { complete: true } } });

    const session = await open(to, from);
    const ended = await sendAll(to, from, session, speech([11, 12]));
    expect(await ended.json()).toMatchObject({ text: said(11, 12) });
  });

  it.each([
    ['unpaired', '/sessions', 'POST'],
    ['unpaired', '', 'GET'],
    ['nobody', '/sessions', 'POST'],
    ['nobody', '', 'GET'],
    ['nobody', '/models/parakeet/download', 'POST'],
    ['unpaired', '/models/parakeet/delete', 'POST'],
  ] as const)('refuses %s on %s %s', async (from, path, method) => {
    const response = await to.send(from, path, { method, body: { model: 'parakeet', lang: 'es' } });

    expect(response.status).toBe(401);
  });

  it('refuses another site, with audio too', async () => {
    const session = await open(to);
    const headers = { origin: 'http://evil.example' };

    for (const [path, init] of [
      ['/sessions', { body: { model: 'parakeet', lang: 'es' } }],
      ['/models/parakeet/download', {}],
      [`/sessions/${session}/audio?at=0`, { audio: new Uint8Array(2) }],
    ] as const) {
      const response = await to.send('phone', path, { ...init, headers });
      expect(response.status).toBe(403);
    }
  });

  it("keeps each device's session its own", async () => {
    const session = await open(to, 'phone');

    for (const from of ['desk', 'other-phone'] as const) {
      const audio = await to.send(from, `/sessions/${session}/audio?at=0`, {
        audio: new Uint8Array(2),
      });
      expect(audio.status).toBe(404);
      expect((await to.send(from, `/sessions/${session}/end`, { body: { at: 0 } })).status).toBe(
        404,
      );
    }
  });
});

describe('the audio on its way', () => {
  let now = 1_000_000;
  let to: Served;
  beforeEach(() => {
    now = 1_000_000;
    to = serve({ now: () => now });
  });
  afterEach(() => to.close());

  const piece = (session: string, at: number, audio: Uint8Array, from: From = 'phone') =>
    to.send(from, `/sessions/${session}/audio?at=${at}`, { audio });

  it('takes a piece sent twice once, and says where a gap starts', async () => {
    const session = await open(to);
    const audio = speech([11, 12], [21]);
    const first = audio.subarray(0, RATE);

    expect(await (await piece(session, 0, toPcm(first))).json()).toMatchObject({ received: RATE });
    // The answer was lost, so it comes again.
    expect(await (await piece(session, 0, toPcm(first))).json()).toMatchObject({ received: RATE });
    const gap = await piece(session, RATE * 2, toPcm(audio.subarray(RATE * 2, RATE * 3)));
    expect(gap.status).toBe(409);
    expect(await gap.json()).toMatchObject({
      error: { code: 'voice_gap', details: { received: RATE } },
    });
    for (let at = RATE / 2; at < audio.length; at += RATE / 2)
      await piece(session, at, toPcm(audio.subarray(at, at + RATE / 2)));
    const ended = await to.send('phone', `/sessions/${session}/end`, {
      body: { at: audio.length },
    });

    expect(await ended.json()).toMatchObject({ text: said(11, 12, 21) });
    // Asked again (its answer was lost): the same words.
    const again = await to.send('phone', `/sessions/${session}/end`, {
      body: { at: audio.length },
    });
    expect(await again.json()).toMatchObject({ text: said(11, 12, 21) });
  });

  it('refuses a piece too large, of half a sample or of another kind', async () => {
    const session = await open(to);

    expect((await piece(session, 0, new Uint8Array(64_002))).status).toBe(413);
    expect((await piece(session, 0, new Uint8Array(3))).status).toBe(400);
    const typed = await to.send('phone', `/sessions/${session}/audio?at=0`, {
      audio: new Uint8Array(2),
      headers: { 'content-type': 'text/plain' },
    });
    expect(typed.status).toBe(415);
    expect((await piece(session, -1, new Uint8Array(2))).status).toBe(400);
  });

  it('stops taking audio that comes far faster than speech', async () => {
    const session = await open(to);
    const two = new Uint8Array(64_000);
    let refused: Response | undefined;
    for (let n = 0; n < 200 && !refused; n++) {
      const response = await piece(session, n * 32_000, two);
      if (response.status !== 200) refused = response;
    }

    expect(refused?.status).toBe(429);
    expect(await code(refused as Response)).toBe('voice_rate');
  });

  it('ends a dictation nothing arrives for', async () => {
    const session = await open(to);
    await piece(session, 0, new Uint8Array(32));
    now += 16_000;

    const response = await piece(session, 16, new Uint8Array(32));

    expect(response.status).toBe(404);
    expect(await code(response)).toBe('voice_no_session');
  });

  it('listens to two devices at most, one dictation each', async () => {
    const first = await open(to, 'phone');
    await open(to, 'desk');

    const third = await to.send('other-phone', '/sessions', {
      body: { model: 'parakeet', lang: 'es' },
    });
    expect(third.status).toBe(429);
    expect(await code(third)).toBe('voice_busy');
    // A new one from the same device takes the place of its own, and the old one is told so.
    await open(to, 'phone');
    const old = await piece(first, 0, new Uint8Array(2));
    expect(old.status).toBe(409);
    expect(await code(old)).toBe('voice_taken');
  });

  it('downloads a model only when asked, and says it has none before', async () => {
    to.close();
    to = serve({ models: fakeModels(false) });

    const refused = await to.send('phone', '/sessions', {
      body: { model: 'parakeet', lang: 'es' },
    });
    expect(refused.status).toBe(409);
    expect(await code(refused)).toBe('voice_model_missing');
    expect((await to.send('phone', '/models/parakeet/download')).status).toBe(202);
    await open(to, 'phone');
  });
});

describe('two devices and one model in memory', () => {
  let to: Served;
  let worker: ReturnType<typeof fakeWorker>;
  beforeEach(() => {
    worker = fakeWorker();
    to = serve({ engine: workerEngine(worker.make) });
  });
  afterEach(() => to.close());

  const send = (from: From, session: string, at: number, audio: Float32Array) =>
    to.send(from, `/sessions/${session}/audio?at=${at}`, { audio: toPcm(audio) });
  const end = async (from: From, session: string, at: number) =>
    (await to.send(from, `/sessions/${session}/end`, { body: { at } })).json();

  it('a second device that asks for another model dictates with the one in use', async () => {
    const first = speech([11, 12], [13]);
    const second = speech([21, 22]);
    const mine = await open(to, 'phone');
    await send('phone', mine, 0, first.subarray(0, RATE));

    const loaded = await to.send('desk', '/load', { body: { model: 'whisper' } });
    expect(await loaded.json()).toEqual({});
    const opened = await to.send('desk', '/sessions', { body: { model: 'whisper', lang: 'es' } });
    expect(opened.status).toBe(201);
    const theirs = ((await opened.json()) as { session: string }).session;
    // Deleting the other model leaves the one that is dictating where it is.
    expect((await to.send('desk', '/models/whisper/delete')).status).toBe(200);
    for (let at = 0; at < second.length; at += RATE)
      expect((await send('desk', theirs, at, second.subarray(at, at + RATE))).status).toBe(200);
    for (let at = RATE; at < first.length; at += RATE)
      await send('phone', mine, at, first.subarray(at, at + RATE));

    expect(await end('phone', mine, first.length)).toEqual({ text: said(11, 12, 13) });
    expect(await end('desk', theirs, second.length)).toEqual({ text: said(21, 22) });
    expect(worker.loads).toEqual(['parakeet']);
    expect(worker.ended).toBe(0);
  });

  it('never answers a dictation dropped while its last words are written as if it were whole', async () => {
    const audio = speech([11, 12, 13]);
    const session = await open(to, 'phone');
    const free = worker.hold();
    await send('phone', session, 0, audio.subarray(0, RATE));
    expect((await send('phone', session, RATE, audio.subarray(RATE))).status).toBe(200);

    const ending = to.send('phone', `/sessions/${session}/end`, { body: { at: audio.length } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    to.voice.close();
    free();
    const response = await ending;

    expect(response.status).toBe(404);
    expect(await code(response)).toBe('voice_no_session');
  });

  it('tells a window whose dictation another one took, and never lets it take it back', async () => {
    const start = (page: string, again = false) =>
      to.send('desk', '/sessions', { body: { model: 'parakeet', lang: 'es', page, again } });
    const id = async (response: Response) => {
      expect(response.status).toBe(201);
      return ((await response.json()) as { session: string }).session;
    };
    const first = await id(await start('one'));
    const second = await id(await start('two'));

    const taken = await send('desk', first, 0, new Float32Array(160));
    expect(taken.status).toBe(409);
    expect(await code(taken)).toBe('voice_taken');
    // As a page does when the computer lost its dictation: that is no reason to take another's.
    const back = await start('one', true);
    expect(back.status).toBe(409);
    expect(await code(back)).toBe('voice_taken');
    expect((await send('desk', second, 0, new Float32Array(160))).status).toBe(200);
    // The same page asking again for its own (an answer that was lost) is no other window.
    await id(await start('two', true));
  });

  it('gives the words with the piece that made them firm, not with the next', async () => {
    const audio = speech([11, 12]);
    const session = await open(to, 'phone');
    await send('phone', session, 0, audio.subarray(0, 1.5 * RATE));
    // The piece whose quiet ends the phrase.
    const closing = await send('phone', session, 1.5 * RATE, audio.subarray(1.5 * RATE));
    const answer = (await closing.json()) as { parts: { text: string; firm: boolean }[] };

    expect(answer.parts).toEqual([{ text: said(11, 12), firm: true }]);
  });
});

describe('what a paired phone may not do', () => {
  let to: Served;
  beforeEach(() => {
    to = serve();
  });
  afterEach(() => to.close());

  it("does not delete the computer's model, which it may ask to have downloaded", async () => {
    const view = async (from: From) =>
      ((await (await to.send(from, '', { method: 'GET' })).json()) as { deletable: boolean })
        .deletable;
    expect(await view('desk')).toBe(true);
    expect(await view('phone')).toBe(false);

    const refused = await to.send('phone', '/models/parakeet/delete');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { details: { kind: 'desk_only' } } });
    expect((await to.send('phone', '/models/parakeet/download')).status).toBe(202);
    expect((await to.send('desk', '/models/parakeet/delete')).status).toBe(200);
  });

  it('is cut off when it is revoked, and its audio dropped at once', async () => {
    const session = await open(to, 'phone');
    const device = listDevices(to.server.machine).find(({ name }) => name.startsWith('Pixel'));
    const send = async (path: string, init: Sent) =>
      (await to.send('phone', `/sessions/${session}${path}`, init)).status;
    expect(await send('/audio?at=0', { audio: toPcm(speech()) })).toBe(200);

    const revoked = await to.server.app.request(
      `/api/devices/${device?.id}/revoke`,
      {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          origin: `http://${LOCAL_HOST}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    expect(revoked.status).toBe(200);

    expect(await send('/audio?at=0', { audio: new Uint8Array(2) })).toBe(401);
    expect(await send('/end', { body: { at: 0 } })).toBe(401);
    expect(() => to.voice.hear(`device:${device?.id}`, session, 0, new Float32Array(0))).toThrow(
      'voice_no_session',
    );
  });
});

describe('the model in memory', () => {
  afterEach(() => vi.useRealTimers());

  it('is given back three minutes after the last dictation, not while one goes on', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const engine = fakeEngine();
    const voice = computerVoice({ models: fakeModels(), engine });
    const id = await voice.open('desk', 'parakeet', 'es');
    for (let second = 0; second < 240; second += 10) {
      voice.hear('desk', id, second * RATE, new Float32Array(10 * RATE));
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(engine.released).toBe(0);

    await voice.end('desk', id, 240 * RATE);
    await vi.advanceTimersByTimeAsync(181_000);

    expect(engine.released).toBe(1);
    voice.close();
  });
});

describe('what is kept of a dictation', () => {
  const every = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? every(path) : [path];
    });

  it('neither the audio nor the words are written anywhere or printed', async () => {
    const home = mkdtempSync(join(tmpdir(), 'otea-voice-private-'));
    const printed: string[] = [];
    const keep = (...said: unknown[]) => {
      printed.push(said.map(String).join(' '));
      return true;
    };
    const spies = [
      vi.spyOn(process.stdout, 'write').mockImplementation(keep),
      vi.spyOn(process.stderr, 'write').mockImplementation(keep),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(keep),
      ),
    ];
    const to = serve({ env: { OTEA_HOME: home } });
    try {
      const audio = speech([41, 42, 43], [51, 52]);
      const session = await open(to);
      const ended = await sendAll(to, 'phone', session, audio);
      expect(await ended.json()).toMatchObject({ text: said(41, 42, 43, 51, 52) });
      // A refused piece is not quoted back or logged either.
      await to.send('phone', `/sessions/nowhere/audio?at=0`, { audio: toPcm(audio.slice(0, 800)) });
      to.close();

      // A stretch from the middle of the first word, as it travels and as floats.
      const from = audio.findIndex((sample) => sample !== 0) + 100;
      const marks = [
        Buffer.from(toPcm(audio.subarray(from, from + 64))),
        Buffer.from(audio.slice(from, from + 64).buffer),
      ];
      const files = every(home);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const bytes = readFileSync(file);
        for (const mark of marks) expect(bytes.includes(mark), file).toBe(false);
        expect(bytes.includes('palabra4'), file).toBe(false);
      }
      expect(printed.join('\n')).not.toContain('palabra');
    } finally {
      for (const spy of spies) spy.mockRestore();
      rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
