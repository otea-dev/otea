// The microphone as 16 kHz mono samples, in chunks, while it is open. The device's own rate is used
// (asking for 16 kHz drifts against the device clock on some phones) and brought down here. Nothing
// is kept: each chunk is handed on and forgotten.
import { RATE } from './live.ts';

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(2048);
    this.n = 0;
    this.over = false;
    // Asked as it stops: what does not fill a block goes too, and then it says that was all.
    this.port.onmessage = () => {
      this.over = true;
      if (this.n) this.port.postMessage(this.buf.slice(0, this.n));
      this.port.postMessage('all');
    };
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && !this.over) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('otea-tap', Tap);
`;

// Each output sample is the mean of the input samples it covers: a cheap low-pass. They are counted
// over the whole stream, and what a chunk does not fill waits for the next: a chunk on its own would
// leave its last samples out, which is heard as other words.
function resampler(from: number): (chunk: Float32Array) => Float32Array {
  if (from === RATE) return (chunk) => chunk;
  const ratio = from / RATE;
  let held = new Float32Array(0);
  // The place in the stream of the first sample held, and the output samples made.
  let base = 0;
  let made = 0;
  return (chunk) => {
    const input = new Float32Array(held.length + chunk.length);
    input.set(held);
    input.set(chunk, held.length);
    const out = new Float32Array(Math.floor((base + input.length) / ratio) - made);
    for (let i = 0; i < out.length; i++, made++) {
      const lo = Math.floor(made * ratio) - base;
      const hi = Math.max(lo + 1, Math.floor((made + 1) * ratio) - base);
      let sum = 0;
      for (let j = lo; j < hi; j++) sum += input[j] ?? 0;
      out[i] = sum / (hi - lo);
    }
    const used = Math.min(input.length, Math.floor(made * ratio) - base);
    held = input.slice(used);
    base += used;
    return out;
  };
}

export interface Mic {
  // Stops the stream, at any time: also while it is still being set up.
  close(): void;
  // Stops the stream and hands on the samples still held, then settles: soon, also with an audio
  // that does not answer. close() is still to be called.
  flush?(): Promise<void>;
  // Settles once the audio reaches the chunks. A browser may never settle it.
  ready: Promise<void>;
}

// How long the microphone may stay muted (another app, a phone call) before it counts as lost.
export const MUTE_LIMIT_MS = 1500;
// The longest the last samples are waited for.
const FLUSH_LIMIT_MS = 200;

// The open stream is handed back at once, with the way to close it: what is left to set up (the
// worklet, a context the browser holds back) is in `ready`, so a stuck one never keeps the
// microphone open. `onLost`: the microphone went away while open (unplugged, permission taken back,
// or taken by something else). Said once, and never after close(). `wanted`: asked after each wait;
// a stream that arrives when nobody wants it any more is stopped at once.
export async function openMic(
  onChunk: (samples: Float32Array) => void,
  onLost: () => void,
  wanted: () => boolean = () => true,
): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  let context: AudioContext | null = null;
  let closed = false;
  let muted: ReturnType<typeof setTimeout> | undefined;
  let tap: MessagePort | null = null;
  let flushed = () => {};
  // Nothing more is heard from the device, or said to be lost.
  const hangUp = () => {
    closed = true;
    clearTimeout(muted);
    for (const track of stream.getTracks()) track.stop();
  };
  const close = () => {
    hangUp();
    if (tap) tap.onmessage = null;
    tap = null;
    flushed();
    void context?.close();
    context = null;
  };
  const flush = () =>
    new Promise<void>((resolve) => {
      hangUp();
      if (!tap) return resolve();
      const limit = setTimeout(resolve, FLUSH_LIMIT_MS);
      flushed = () => {
        clearTimeout(limit);
        resolve();
      };
      tap.postMessage('end');
    });
  const lost = () => {
    if (closed) return;
    closed = true;
    onLost();
  };
  const stillWanted = () => {
    if (wanted()) return;
    close();
    throw new DOMException('the tap that asked for the microphone is over', 'AbortError');
  };
  stillWanted();
  // Gone quiet: lost unless it comes back within the limit.
  const hush = () => {
    clearTimeout(muted);
    muted = setTimeout(lost, MUTE_LIMIT_MS);
  };
  const back = () => clearTimeout(muted);
  for (const track of stream.getAudioTracks()) {
    track.addEventListener('ended', lost);
    track.addEventListener('mute', hush);
    track.addEventListener('unmute', back);
  }
  // Closed meanwhile: nothing more is built on it.
  const stillOpen = () => {
    stillWanted();
    if (closed) throw new DOMException('the microphone was closed', 'AbortError');
  };
  const setUp = async () => {
    const audio = new AudioContext();
    context = audio;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await audio.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    stillOpen();
    const resample = resampler(audio.sampleRate);
    const node = new AudioWorkletNode(audio, 'otea-tap');
    tap = node.port;
    node.port.onmessage = (event: MessageEvent<Float32Array | 'all'>) => {
      if (event.data === 'all') flushed();
      else onChunk(resample(event.data));
    };
    audio.createMediaStreamSource(stream).connect(node);
    // Some browsers pull the worklet only along a path to the destination.
    const mute = audio.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(audio.destination);
    if (audio.state === 'suspended') await audio.resume();
    stillOpen();
    // A call or the system can stop the audio itself ('interrupted', 'suspended').
    audio.addEventListener('statechange', () => {
      if (closed) return;
      if (audio.state === 'running') return back();
      hush();
      void audio.resume().catch(() => undefined);
    });
  };
  const ready = setUp().catch((error: unknown) => {
    close();
    throw error;
  });
  // Nobody may be waiting for it when it fails: it was closed first.
  ready.catch(() => undefined);
  return { close, flush, ready };
}
