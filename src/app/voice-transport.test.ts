// The page's side of dictation on the computer against the computer's own routes, over a connection
// that fails the ways a phone's does.
import { afterEach, describe, expect, it } from 'vitest';
import { remoteDictation } from '../../ui/src/voice/computer.ts';
import type { Part } from '../../ui/src/voice/live.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { computerVoice } from './voice-computer.ts';
import { fakeEngine, fakeModels, said, speech } from './voice-testing.ts';

const made: { close(): void }[] = [];
afterEach(() => {
  for (const each of made.splice(0)) each.close();
});

// One run of `otea serve`.
function computer() {
  const project = memoryProject();
  const voice = computerVoice({ models: fakeModels(), engine: fakeEngine() });
  const server = createServer(project, { token: TOKEN, voice });
  made.push({
    close() {
      server.close();
      project.db.close();
    },
  });
  return server;
}

function phone() {
  const net = {
    server: computer(),
    down: false,
    // How many answers to a piece of audio are lost on the way back, having arrived.
    lose: 0,
    calls: [] as string[],
  };
  const dictation = remoteDictation({
    retryMs: 5,
    pieceMs: 5,
    lostMs: 250,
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
    const { net, dictation } = phone();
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
    const { net, dictation } = phone();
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

  it('says so when the computer cannot be asked at all', async () => {
    const { net, dictation } = phone();
    net.down = true;

    await expect(dictation.held('parakeet')).rejects.toMatchObject({ code: 'unreachable' });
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
