// The microphone as 16 kHz mono samples, in chunks, while it is open. The device's own rate is used
// (asking for 16 kHz drifts against the device clock on some phones) and brought down here. Nothing
// is kept: each chunk is handed on and forgotten.
import { RATE } from './live.ts';

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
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

// The mean of the input samples each output sample covers: a cheap low-pass.
function resample(input: Float32Array, from: number): Float32Array {
  if (from === RATE) return input;
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const lo = Math.floor(i * ratio);
    const hi = Math.max(lo + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = lo; j < hi; j++) sum += input[j] ?? 0;
    out[i] = sum / (hi - lo);
  }
  return out;
}

export interface Mic {
  // Stops the stream, at any time: also while it is still being set up.
  close(): void;
  // Settles once the audio reaches the chunks. A browser may never settle it.
  ready: Promise<void>;
}

// How long the microphone may stay muted (another app, a phone call) before it counts as lost.
export const MUTE_LIMIT_MS = 1500;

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
  const close = () => {
    closed = true;
    clearTimeout(muted);
    for (const track of stream.getTracks()) track.stop();
    void context?.close();
    context = null;
  };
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
    const rate = audio.sampleRate;
    const node = new AudioWorkletNode(audio, 'otea-tap');
    node.port.onmessage = (event: MessageEvent<Float32Array>) =>
      onChunk(resample(event.data, rate));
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
  return { close, ready };
}
