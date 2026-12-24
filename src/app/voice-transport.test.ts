// The page's side of dictation on the computer against the computer's own routes, over a connection
// that fails the ways a phone's does.
import { afterEach, describe, expect, it } from 'vitest';
import { remoteDictation } from '../../ui/src/voice/computer.ts';
import { type Engine, workerEngine } from '../../ui/src/voice/engine.ts';
import { LiveSession, type Part } from '../../ui/src/voice/live.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { computerVoice } from './voice-computer.ts';
import { fakeEngine, fakeModels, fakeWorker, said, speech, wordsHeard } from './voice-testing.ts';

const made: { close(): void }[] = [];
afterEach(() => {
  for (const each of made.splice(0)) each.close();
});

// One run of `otea serve`.
function computer(engine: Engine = fakeEngine()) {
  const project = memoryProject();
  const voice = computerVoice({ models: fakeModels(), engine });
  const server = createServer(project, { token: TOKEN, voice });
  made.push({
    close() {
      server.close();
      project.db.close();
    },
  });
  return Object.assign(server, { voice });
}

// Longer than any machine takes: for the tests where the computer comes back, so that how long it
// was away never decides them.
const PATIENT_MS = 60_000;

// `lostMs`: how long the computer may be away; short for the tests of giving up.
function phone({
  engine,
  keep,
  lostMs = 250,
}: {
  engine?: Engine;
  keep?: number;
  lostMs?: number;
} = {}) {
  const net = {
    server: computer(engine),
    down: false,
    // How many answers to a piece of audio are lost on the way back, having arrived.
    lose: 0,
    calls: [] as string[],
  };
  const dictation = remoteDictation({
    retryMs: 5,
    pieceMs: 5,
    lostMs,
    ...(keep === undefined ? {} : { keep }),
    request: async (path, init) => {
      if (net.down) throw new TypeError('fetch failed');
      net.calls.push(path);
      const headers = {
        ...(init.headers as Record<string, string>),
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        cookie: SESSION_COOKIE,
      };
      const response = await net.server.app.request(path, { ...init, headers });
      if (net.lose > 0 && path.includes('/audio')) {
        net.lose--;
        throw new TypeError('fetch failed');
      }
      return response;
    },
  });
  return { net, dictation };
}

const tick = (ms = 2) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: () => boolean): Promise<void> {
  const limit = Date.now() + 3_000;
  while (Date.now() < limit && !what()) await tick();
  expect(what()).toBe(true);
}

function listening(dictation: ReturnType<typeof phone>['dictation']) {
  const heard = { parts: [] as Part[], errors: [] as unknown[] };
  const session = dictation.engine.listen?.('parakeet', 'es', {
    onText: (parts) => {
      heard.parts = parts;
    },
    onError: (error) => heard.errors.push(error),
  });
  if (!session) throw new Error('the computer takes the audio as it comes');
  // As the microphone gives it: small chunks, not all at once.
  const speak = async (audio: Float32Array) => {
    for (let at = 0; at < audio.length; at += 2048) {
      session.feed(audio.slice(at, at + 2048));
      if (at % 16384 === 0) await tick(1);
    }
  };
  const text = (firm?: boolean) =>
    heard.parts
      .filter((part) => firm === undefined || part.firm === firm)
      .map((part) => part.text)
      .join(' ');
  return { session, heard, speak, text };
}

describe('the last words of a phrase', () => {
  // The computer starts writing a phrase out while its pause is still short, so that the words are
  // there when the pause says the phrase ended.
  const heard = async (eager: boolean) => {
    const calls: { fed: number; words: string }[] = [];
    let fed = 0;
    let parts: Part[] = [];
    const live = new LiveSession({
      eager,
      transcribe: async (clip) => {
        const words = wordsHeard(clip);
        calls.push({ fed, words });
        return words;
      },
      onText: (now) => {
        parts = now;
      },
    });
    const give = async (audio: Float32Array) => {
      for (let at = 0; at < audio.length; at += 320) {
        const chunk = audio.subarray(at, at + 320);
        fed += chunk.length;
        live.feed(chunk);
        await tick(0);
      }
    };
    return { live, calls, give, parts: () => parts, fed: () => fed };
  };
  const RATE = 16000;
  const words = speech([11, 12]).subarray(0, 1.2 * RATE);

  it('are asked for after a third of a second of quiet, and once', async () => {
    const session = await heard(true);
    await session.give(words);
    const spoken = session.fed();
    await session.give(new Float32Array(0.45 * RATE));

    // Asked and shown before the pause is long enough to end the phrase.
    const whole = session.calls.filter((call) => call.fed > spoken);
    expect(whole).toHaveLength(1);
    expect((whole[0]?.fed ?? 0) - spoken).toBeLessThanOrEqual(0.35 * RATE);
    expect(session.parts()).toEqual([{ text: said(11, 12), firm: false }]);
    await session.give(new Float32Array(0.4 * RATE));
    expect(session.parts()).toEqual([{ text: said(11, 12), firm: true }]);
    expect(session.calls.filter((call) => call.fed > spoken)).toHaveLength(1);
    expect(await session.live.stop()).toBe(said(11, 12));
  });

  it('are asked again when the speaking goes on after the short pause', async () => {
    const session = await heard(true);
    await session.give(words);
    await session.give(new Float32Array(0.4 * RATE));
    await session.give(speech([13]).subarray(0.5 * RATE, 0.8 * RATE));
    await session.give(new Float32Array(RATE));

    expect(session.parts()).toEqual([{ text: said(11, 12, 13), firm: true }]);
  });

  it('wait for the whole pause where the device runs the model', async () => {
    const session = await heard(false);
    await session.give(words);
    const spoken = session.fed();
    await session.give(new Float32Array(0.45 * RATE));

    expect(session.parts().every((part) => !part.firm)).toBe(true);
    expect(session.calls.filter((call) => call.fed > spoken + 0.2 * RATE)).toHaveLength(0);
  });
});

describe('the audio from the page to the computer', () => {
  it('gives the words back while they are said, provisional and then firm', async () => {
    const { dictation } = phone();
    const { session, speak, text } = listening(dictation);
    const audio = speech([11, 12, 13, 14]);
    const talking = audio.subarray(0, audio.length - 16000);

    await speak(talking);
    await until(() => text(false).includes('palabra12'));
    await speak(audio.subarray(talking.length));
    await until(() => text(true) === said(11, 12, 13, 14));

    expect(await session.stop()).toBe(said(11, 12, 13, 14));
  });

  it('neither loses nor repeats words when answers and requests are lost', async () => {
    const { net, dictation } = phone({ lostMs: PATIENT_MS });
    const { session, speak } = listening(dictation);

    net.lose = 2;
    await speak(speech([11, 12, 13]));
    net.down = true;
    await speak(speech([21, 22]));
    await tick(40);
    net.down = false;
    await speak(speech([31, 32]));

    expect(await session.stop()).toBe(said(11, 12, 13, 21, 22, 31, 32));
  });

  it('goes on when the computer lost the dictation half way', async () => {
    const { net, dictation } = phone({ lostMs: PATIENT_MS });
    const { session, speak, text } = listening(dictation);

    await speak(speech([11, 12, 13]));
    await until(() => text(true) === said(11, 12, 13));
    net.down = true;
    // Said while the computer was away; it starts again knowing nothing of this dictation.
    await speak(speech([21, 22]));
    net.server = computer();
    net.down = false;
    await speak(speech([31]));

    expect(await session.stop()).toBe(said(11, 12, 13, 21, 22, 31));
  });

  it('says the computer is out of reach and keeps what had been heard', async () => {
    const { net, dictation } = phone();
    const { session, heard, speak, text } = listening(dictation);
    const audio = speech([11, 12, 13]);

    await speak(audio);
    await until(() => text(true) === said(11, 12, 13));
    net.down = true;
    await speak(speech([21]));
    await until(() => heard.errors.length === 1);

    expect(heard.errors[0]).toMatchObject({ code: 'unreachable' });
    expect(session.firm()).toContain(said(11, 12, 13));
    await expect(session.stop()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('keeps what the computer never wrote, and gives it again when asked', async () => {
    const { net, dictation } = phone();
    const { session, heard, speak, text } = listening(dictation);

    await speak(speech([11, 12, 13]));
    await until(() => text(true) === said(11, 12, 13));
    net.down = true;
    await speak(speech([21, 22]));
    await until(() => heard.errors.length === 1);
    expect(session.unheard?.()).toBe('all');

    // Still away: it stays kept.
    await expect(session.again?.()).rejects.toMatchObject({ code: 'unreachable' });
    expect(session.unheard?.()).toBe('all');

    net.server = computer();
    net.down = false;
    expect(await session.again?.()).toBe(said(11, 12, 13, 21, 22));
  });

  it('says when only the last of a long absence could be kept', async () => {
    // Room for the last two phrases.
    const { net, dictation } = phone({ keep: speech([31], [41]).length });
    const { session, heard, speak, text } = listening(dictation);

    await speak(speech([11, 12]));
    await until(() => text(true) === said(11, 12));
    net.down = true;
    await speak(speech([21]));
    await speak(speech([31]));
    await speak(speech([41]));
    await until(() => heard.errors.length === 1);
    expect(session.unheard?.()).toBe('cut');

    net.down = false;
    const words = await session.again?.();
    expect(words).toContain(said(11, 12));
    expect(words).toContain(said(41));
    expect(words).not.toContain(said(21));
  });

  it('says its processor cannot run the model before anything is downloaded', async () => {
    const project = memoryProject();
    const voice = computerVoice({ models: fakeModels(), engine: fakeEngine(), simd: () => false });
    const server = createServer(project, { token: TOKEN, voice });
    made.push({
      close() {
        server.close();
        project.db.close();
      },
    });
    const { net, dictation } = phone();
    net.server = Object.assign(server, { voice });

    await expect(dictation.held('parakeet')).rejects.toMatchObject({ code: 'cpu' });
  });

  it('says so when the computer cannot be asked at all', async () => {
    const { net, dictation } = phone();
    net.down = true;

    await expect(dictation.held('parakeet')).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('sends the last words again when the computer dropped the dictation while writing them', async () => {
    const worker = fakeWorker();
    const { net, dictation } = phone({ engine: workerEngine(worker.make) });
    const { session, speak, text } = listening(dictation);

    await speak(speech([11, 12, 13]));
    await until(() => text(true) === said(11, 12, 13));
    const free = worker.hold();
    await speak(speech([21, 22]));
    const words = session.stop();
    await until(() => net.calls.some((path) => path.endsWith('/end')));
    const dropping = net.server.voice;
    net.server = computer();
    dropping.close();
    free();

    expect(await words).toBe(said(11, 12, 13, 21, 22));
  });

  it('ends for the window another one took over, with its words, and takes nothing back', async () => {
    const { net, dictation } = phone();
    const first = listening(dictation);
    await first.speak(speech([11, 12]));
    await until(() => first.text(true) === said(11, 12));

    const second = listening(dictation);
    await second.speak(speech([21]));
    await first.speak(speech([13]));
    await until(() => first.heard.errors.length === 1);
    await second.speak(speech([22]));

    expect(first.heard.errors[0]).toMatchObject({ code: 'taken' });
    expect(first.session.firm()).toContain(said(11, 12));
    expect(await second.session.stop()).toBe(said(21, 22));
    expect(net.calls.filter((path) => path === '/api/voice/sessions').length).toBe(2);
  });

  it('tells the computer to drop a cancelled dictation', async () => {
    const { net, dictation } = phone();
    const { session, speak } = listening(dictation);
    await speak(speech([11]));
    await until(() => net.calls.some((path) => path.includes('/audio')));

    session.cancel();

    await until(() => net.calls.some((path) => path.endsWith('/cancel')));
    const after = net.calls.length;
    await speak(speech([12]));
    await tick(30);
    expect(net.calls.length).toBe(after);
  });
});
