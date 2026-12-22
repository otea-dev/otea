import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MUTE_LIMIT_MS, openMic } from './recorder.ts';

// The browser's microphone: a stream of one track that can end or be muted, and the audio graph.
function microphone() {
  const listeners = new Map<string, () => void>();
  const track = {
    stopped: false,
    muted: false,
    stop() {
      track.stopped = true;
    },
    addEventListener: (name: string, fn: () => void) => void listeners.set(name, fn),
  };
  let broken = false;
  let graphs = 0;
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
    },
  });
  const node = { port: {}, connect: () => ({ connect: () => undefined }) };
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = 16000;
      state = 'running';
      destination = {};
      audioWorklet = {
        addModule: async () => {
          if (broken) throw new Error('no worklet');
        },
      };
      constructor() {
        graphs++;
      }
      createMediaStreamSource = () => ({ connect: () => undefined });
      createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
      addEventListener = () => undefined;
      resume = async () => undefined;
      close = async () => undefined;
    },
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = node.port;
      connect = node.connect;
    },
  );
  return {
    track,
    graphs: () => graphs,
    fire: (name: string) => listeners.get(name)?.(),
    break: () => {
      broken = true;
    },
  };
}

describe('the microphone', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is let go when closed, and when it could not be set up', async () => {
    const first = microphone();
    const mic = await openMic(
      () => undefined,
      () => undefined,
    );
    expect(first.track.stopped).toBe(false);
    mic.close();
    expect(first.track.stopped).toBe(true);
    const second = microphone();
    second.break();
    await expect(
      openMic(
        () => undefined,
        () => undefined,
      ),
    ).rejects.toThrow('no worklet');
    expect(second.track.stopped).toBe(true);
  });

  it('is stopped at once when it arrives for a tap that is over', async () => {
    const late = microphone();
    await expect(
      openMic(
        () => undefined,
        () => undefined,
        () => false,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(late.track.stopped).toBe(true);
    expect(late.graphs()).toBe(0);
  });

  it('says once that it was unplugged or taken away, and not after it was closed', async () => {
    const device = microphone();
    const lost = vi.fn();
    const mic = await openMic(() => undefined, lost);
    device.fire('ended');
    device.fire('ended');
    expect(lost).toHaveBeenCalledTimes(1);
    mic.close();
    const other = microphone();
    const never = vi.fn();
    (await openMic(() => undefined, never)).close();
    other.fire('ended');
    expect(never).not.toHaveBeenCalled();
  });

  it('says it was interrupted when it stays muted, not for a passing blink', async () => {
    const device = microphone();
    const lost = vi.fn();
    await openMic(() => undefined, lost);
    device.fire('mute');
    await vi.advanceTimersByTimeAsync(MUTE_LIMIT_MS - 1);
    device.fire('unmute');
    await vi.advanceTimersByTimeAsync(MUTE_LIMIT_MS);
    expect(lost).not.toHaveBeenCalled();
    device.fire('mute');
    await vi.advanceTimersByTimeAsync(MUTE_LIMIT_MS + 1);
    expect(lost).toHaveBeenCalledTimes(1);
  });
});
