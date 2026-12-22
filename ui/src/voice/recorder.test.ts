import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MUTE_LIMIT_MS, openMic } from './recorder.ts';

// The browser's microphone: a stream of one track that can end or be muted, and the audio graph.
function microphone(rate = 16000) {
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
  let stuck: 'addModule' | 'resume' | null = null;
  const never = new Promise<void>(() => undefined);
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
    },
  });
  const port: { onmessage?: (event: { data: Float32Array }) => void } = {};
  const node = { port, connect: () => ({ connect: () => undefined }) };
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = rate;
      state = stuck === 'resume' ? 'suspended' : 'running';
      destination = {};
      audioWorklet = {
        addModule: async () => {
          if (broken) throw new Error('no worklet');
          if (stuck === 'addModule') await never;
        },
      };
      constructor() {
        graphs++;
      }
      createMediaStreamSource = () => ({ connect: () => undefined });
      createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
      addEventListener = () => undefined;
      resume = async () => {
        if (stuck === 'resume') await never;
      };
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
    // A chunk from the worklet, at the device's rate.
    send: (samples: Float32Array) => port.onmessage?.({ data: samples }),
    graphs: () => graphs,
    fire: (name: string) => listeners.get(name)?.(),
    break: () => {
      broken = true;
    },
    stick: (where: 'addModule' | 'resume') => {
      stuck = where;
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
    const failing = await openMic(
      () => undefined,
      () => undefined,
    );
    await expect(failing.ready).rejects.toThrow('no worklet');
    expect(second.track.stopped).toBe(true);
  });

  // 2048 is no multiple of 3: a chunk resampled on its own leaves its last samples out.
  it.each([48000, 44100])(
    'loses and repeats no sample between the chunks of a %i Hz device',
    async (rate) => {
      const device = microphone(rate);
      const heard: number[] = [];
      const mic = await openMic(
        (samples) => heard.push(...samples),
        () => undefined,
      );
      await mic.ready;
      // A ramp: each sample says where it was.
      const total = 40 * 2048;
      for (let at = 0; at < total; at += 2048) {
        device.send(Float32Array.from({ length: 2048 }, (_, i) => at + i));
      }
      const ratio = rate / 16000;
      expect(heard).toHaveLength(Math.floor(total / ratio));
      // Each sample heard is the mean of the next run of the device's: none left out, none twice.
      expect(heard).toEqual(
        heard.map((_, k) => (Math.floor(k * ratio) + Math.floor((k + 1) * ratio) - 1) / 2),
      );
      mic.close();
    },
  );

  it.each(['addModule', 'resume'] as const)(
    'gives the way to close it as soon as it is open, though %s never ends',
    async (stuck) => {
      const device = microphone();
      device.stick(stuck);
      const mic = await openMic(
        () => undefined,
        () => undefined,
      );
      expect(device.track.stopped).toBe(false);
      mic.close();
      expect(device.track.stopped).toBe(true);
    },
  );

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
