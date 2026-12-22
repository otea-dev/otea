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
  close(): void;
}

export async function openMic(onChunk: (samples: Float32Array) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  let context: AudioContext | null = null;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void context?.close();
    context = null;
  };
  try {
    context = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const rate = context.sampleRate;
    const node = new AudioWorkletNode(context, 'otea-tap');
    node.port.onmessage = (event: MessageEvent<Float32Array>) =>
      onChunk(resample(event.data, rate));
    context.createMediaStreamSource(stream).connect(node);
    // Some browsers pull the worklet only along a path to the destination.
    const mute = context.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(context.destination);
    if (context.state === 'suspended') await context.resume();
    return { close };
  } catch (error) {
    close();
    throw error;
  }
}
