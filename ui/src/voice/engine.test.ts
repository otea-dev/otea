import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOAD_LIMIT_MS, workerEngine } from './engine.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

class FakeWorker {
  sent: ToWorker[] = [];
  ended = false;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToWorker) {
    this.sent.push(message);
  }
  terminate() {
    this.ended = true;
  }
  say(message: FromWorker) {
    this.onmessage?.({ data: message } as MessageEvent<FromWorker>);
  }
}

describe('the model in its worker', () => {
  let made: FakeWorker[];
  const make = () => {
    const worker = new FakeWorker();
    made.push(worker);
    return worker;
  };
  beforeEach(() => {
    made = [];
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('is ended by itself when it does not answer, and the next call gets a fresh one', async () => {
    const engine = workerEngine(make);
    const load = engine.load('parakeet');
    const failed = expect(load).rejects.toMatchObject({ code: 'stuck' });
    await vi.advanceTimersByTimeAsync(LOAD_LIMIT_MS + 1);
    await failed;
    expect(made[0]?.ended).toBe(true);
    void engine.load('whisper').catch(() => undefined);
    expect(made).toHaveLength(2);
  });

  it('says a lack of memory as that, and drops the worker', async () => {
    const engine = workerEngine(make);
    const load = engine.load('parakeet');
    made[0]?.say({ type: 'error', id: 1, message: 'RangeError: Array buffer allocation failed' });
    await expect(load).rejects.toMatchObject({ code: 'memory' });
    expect(made[0]?.ended).toBe(true);
  });

  it('says a damaged model as that', async () => {
    const engine = workerEngine(make);
    const load = engine.load('parakeet');
    made[0]?.say({ type: 'error', id: 1, message: 'a part did not match', code: 'corrupt' });
    await expect(load).rejects.toMatchObject({ code: 'corrupt' });
  });

  it('loads once, transcribes, and frees its memory when released', async () => {
    const engine = workerEngine(make);
    const load = engine.load('whisper');
    const again = engine.load('whisper');
    made[0]?.say({ type: 'loaded', id: 1 });
    await load;
    await again;
    expect(made[0]?.sent).toHaveLength(1);
    const text = engine.transcribe(new Float32Array(16000), 'es');
    made[0]?.say({ type: 'text', id: 2, text: 'hola' });
    await expect(text).resolves.toBe('hola');
    engine.release();
    expect(made[0]?.ended).toBe(true);
  });
});
