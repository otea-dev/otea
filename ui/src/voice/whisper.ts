// Whisper over ONNX Runtime: the log-mel spectrogram the model was trained on, its encoder, greedy
// decoding with the merged decoder, and its byte-level vocabulary. Only what one short phrase
// needs: no timestamps, no beam search, at most 30 seconds.
import type { InferenceSession, Tensor } from 'onnxruntime-web';

const RATE = 16000;
const N_FFT = 400;
const HOP = 160;
const BINS = N_FFT / 2 + 1;
const MELS = 80;
const FRAMES = 3000; // 30 s

const COS = Float64Array.from({ length: N_FFT }, (_, i) => Math.cos((2 * Math.PI * i) / N_FFT));
const SIN = Float64Array.from({ length: N_FFT }, (_, i) => -Math.sin((2 * Math.PI * i) / N_FFT));
const HANN = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * (COS[i] ?? 0));

// Slaney's mel scale: linear below 1 kHz, logarithmic above, each triangle of the same area.
const toMel = (hz: number) =>
  hz < 1000 ? (3 * hz) / 200 : 15 + (Math.log(hz / 1000) * 27) / Math.log(6.4);
const toHz = (mel: number) =>
  mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp(((mel - 15) * Math.log(6.4)) / 27);

function filters(): Float64Array[] {
  const top = toMel(RATE / 2);
  const points = Array.from({ length: MELS + 2 }, (_, i) => toHz((top * i) / (MELS + 1)));
  return Array.from({ length: MELS }, (_, m) => {
    const [lower = 0, centre = 0, upper = 0] = points.slice(m, m + 3);
    return Float64Array.from({ length: BINS }, (_, k) => {
      const hz = (k * RATE) / N_FFT;
      const weight = Math.min((hz - lower) / (centre - lower), (upper - hz) / (upper - centre));
      return (Math.max(0, weight) * 2) / (upper - lower);
    });
  });
}

// A transform of `n` real samples (every `stride`-th from `at`) into re/im from `out`. Halves while
// the length is even, then the plain sum (400 is 16 times 25).
function transform(
  x: Float64Array,
  at: number,
  stride: number,
  n: number,
  re: Float64Array,
  im: Float64Array,
  out: number,
): void {
  const turn = N_FFT / n;
  if (n % 2 !== 0) {
    for (let k = 0; k < n; k++) {
      let a = 0;
      let b = 0;
      for (let j = 0; j < n; j++) {
        const w = ((k * j) % n) * turn;
        const v = x[at + j * stride] ?? 0;
        a += v * (COS[w] ?? 0);
        b += v * (SIN[w] ?? 0);
      }
      re[out + k] = a;
      im[out + k] = b;
    }
    return;
  }
  const half = n / 2;
  transform(x, at, stride * 2, half, re, im, out);
  transform(x, at + stride, stride * 2, half, re, im, out + half);
  for (let k = 0; k < half; k++) {
    const c = COS[k * turn] ?? 0;
    const s = SIN[k * turn] ?? 0;
    const er = re[out + k] ?? 0;
    const ei = im[out + k] ?? 0;
    const or = re[out + half + k] ?? 0;
    const oi = im[out + half + k] ?? 0;
    const tr = or * c - oi * s;
    const ti = or * s + oi * c;
    re[out + k] = er + tr;
    im[out + k] = ei + ti;
    re[out + half + k] = er - tr;
    im[out + half + k] = ei - ti;
  }
}

let bank: Float64Array[] | undefined;

// [80 x 3000], the audio padded with silence to 30 s.
export function logMel(audio: Float32Array): Float32Array {
  bank ??= filters();
  const length = FRAMES * HOP;
  const heard = audio.subarray(0, length);
  // Frames centred on each hop, the ends mirrored.
  const sample = (i: number) => {
    const at = i < 0 ? -i : i >= length ? 2 * length - 2 - i : i;
    return heard[at] ?? 0;
  };
  // Past the audio every frame is silence: they are filled, not computed.
  const spoken = Math.min(FRAMES, Math.ceil((heard.length + N_FFT / 2) / HOP) + 1);
  const out = new Float32Array(MELS * FRAMES).fill(-10);
  const windowed = new Float64Array(N_FFT);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  let loudest = -10;
  for (let t = 0; t < spoken; t++) {
    const start = t * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) windowed[i] = sample(start + i) * (HANN[i] ?? 0);
    transform(windowed, 0, 1, N_FFT, re, im, 0);
    for (let k = 0; k < BINS; k++) power[k] = (re[k] ?? 0) ** 2 + (im[k] ?? 0) ** 2;
    for (let m = 0; m < MELS; m++) {
      const filter = bank[m] as Float64Array;
      let sum = 0;
      for (let k = 0; k < BINS; k++) sum += (filter[k] ?? 0) * (power[k] ?? 0);
      const value = Math.log10(Math.max(sum, 1e-10));
      out[m * FRAMES + t] = value;
      if (value > loudest) loudest = value;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i] ?? 0, loudest - 8) + 4) / 4;
  return out;
}

export interface GenerationConfig {
  lang_to_id: Record<string, number>;
  task_to_id: Record<string, number>;
  decoder_start_token_id: number;
  no_timestamps_token_id: number;
  eos_token_id: number;
  suppress_tokens: number[];
  begin_suppress_tokens: number[];
}

// The GPT-2 way of writing bytes as characters, the other way round.
function byteOf(): Map<string, number> {
  const kept: number[] = [];
  const span = (from: number, to: number) => {
    for (let b = from; b <= to; b++) kept.push(b);
  };
  span(33, 126);
  span(161, 172);
  span(174, 255);
  const map = new Map(kept.map((b) => [String.fromCharCode(b), b]));
  let extra = 0;
  for (let b = 0; b < 256; b++) {
    if (!kept.includes(b)) map.set(String.fromCharCode(256 + extra++), b);
  }
  return map;
}

export function decodeTokens(tokens: readonly number[], words: readonly string[]): string {
  const bytes = byteOf();
  const out: number[] = [];
  for (const id of tokens) {
    for (const char of words[id] ?? '') out.push(bytes.get(char) ?? 32);
  }
  return new TextDecoder().decode(new Uint8Array(out)).trim();
}

type Session = Pick<InferenceSession, 'run' | 'inputNames' | 'outputNames'>;
type TensorMaker = new (
  type: 'float32' | 'int64' | 'bool',
  data: Float32Array | BigInt64Array | Uint8Array,
  dims: readonly number[],
) => Tensor;

export interface Whisper {
  Tensor: TensorMaker;
  encoder: Session;
  decoder: Session;
  config: GenerationConfig;
  words: readonly string[];
}

const HEADS = 8;
const HEAD_SIZE = 64;

export async function transcribe(
  model: Whisper,
  audio: Float32Array,
  lang: 'es' | 'en',
): Promise<string> {
  const { Tensor, encoder, decoder, config } = model;
  const features = new Tensor('float32', logMel(audio), [1, MELS, FRAMES]);
  const encoded = await encoder.run({ input_features: features });
  const hidden = encoded.last_hidden_state as Tensor;

  const past: Record<string, Tensor> = {};
  for (const name of decoder.inputNames) {
    if (name.startsWith('past_key_values.')) {
      past[name] = new Tensor('float32', new Float32Array(0), [1, HEADS, 0, HEAD_SIZE]);
    }
  }
  const silenced = new Set(config.suppress_tokens);
  const atFirst = new Set(config.begin_suppress_tokens);
  const eot = config.eos_token_id;
  let input = [
    config.decoder_start_token_id,
    config.lang_to_id[`<|${lang}|>`] as number,
    config.task_to_id.transcribe as number,
    config.no_timestamps_token_id,
  ];
  const said: number[] = [];
  // More tokens than speech could hold is a model going round: stop there.
  const limit = Math.min(440, Math.ceil((audio.length / RATE) * 10) + 16);
  for (let step = 0; step < limit; step++) {
    const out = await decoder.run({
      input_ids: new Tensor('int64', BigInt64Array.from(input, BigInt), [1, input.length]),
      encoder_hidden_states: hidden,
      use_cache_branch: new Tensor('bool', Uint8Array.of(step === 0 ? 0 : 1), [1]),
      ...past,
    });
    const logits = out.logits as Tensor;
    const vocabulary = logits.dims[2] as number;
    const scores = logits.data as Float32Array;
    const from = scores.length - vocabulary;
    let best = eot;
    let top = Number.NEGATIVE_INFINITY;
    // Words and the end only: the ids past it are marks (languages, times).
    for (let id = 0; id <= eot; id++) {
      if (silenced.has(id) || (step === 0 && atFirst.has(id))) continue;
      const score = scores[from + id] as number;
      if (score > top) {
        top = score;
        best = id;
      }
    }
    logits.dispose?.();
    // The first pass holds what was heard for every later one; only the text's side grows.
    for (const name of Object.keys(past)) {
      const present = out[name.replace('past_key_values', 'present')] as Tensor;
      if (step === 0 || name.includes('.decoder.')) {
        past[name]?.dispose?.();
        past[name] = present;
      } else {
        present.dispose?.();
      }
    }
    if (best === eot) break;
    said.push(best);
    input = [best];
  }
  for (const tensor of Object.values(past)) tensor.dispose?.();
  hidden.dispose?.();
  features.dispose?.();
  return decodeTokens(said, model.words);
}
