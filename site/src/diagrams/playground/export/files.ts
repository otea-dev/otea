// Every file the page gives away: PNG and SVG with the diagram inside, the route as GIF and video.

import type { Picture } from '../app/view.ts';
import { writeDiagram } from '../format/diagram.ts';
import { embedInPng, svgMetadata } from '../format/embed.ts';
import { type OnRoute, planOf } from '../play/on-route.ts';
import { frameAt, type Plan, type Timing, timingOf } from '../play/timeline.ts';
import { say } from '../seams/lang.ts';
import { type Face, facesFor, rangesOf, type Written } from './faces.ts';
import { gifWriter, paletteOf } from './gif.ts';
import { FAMILY, fontsReady, measureBoxes, measureForm } from './measure.tsx';
import { mp4, type Sample } from './mp4.ts';
import { type Op, paintOps, svgOps } from './ops.ts';
import { type Theme, withPaint } from './palette.ts';
import { boundsOf, type Scene, sceneOf } from './scene.ts';

export type Look = { theme: Theme; background: boolean };

async function measured(picture: Picture) {
  // a canvas draws with what is loaded and waits for nothing: the diagram's own characters are asked for
  await fontsReady(JSON.stringify(picture.doc));
  return { inside: measureBoxes(picture), form: measureForm(picture) };
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, scale: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -scene.x * scale, -scene.y * scale);
  paintOps(ctx, scene.ops);
}

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};
const contextOf = (canvas: HTMLCanvasElement, often = false) =>
  canvas.getContext('2d', { willReadFrequently: often }) as CanvasRenderingContext2D;

const blobOf = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) =>
      b
        ? resolve(b)
        : reject(
            new Error(say('El navegador no pudo dibujarlo.', 'The browser could not draw it.')),
          ),
    ),
  );

// Browsers refuse a canvas past about these.
const MOST_SIDE = 16000;
const MOST_AREA = 120e6;
export const fitScale = (w: number, h: number, scale: number): number =>
  Math.min(scale, MOST_SIDE / Math.max(w, h), Math.sqrt(MOST_AREA / (w * h)));

export async function pngOf(picture: Picture, look: Look, scale: number) {
  const { inside, form } = await measured(picture);
  const scene = withPaint(look.theme, (paint) =>
    sceneOf(picture, inside, paint, { ...look, form }),
  );
  const by = fitScale(scene.w, scene.h, scale);
  const canvas = canvasOf(Math.round(scene.w * by), Math.round(scene.h * by));
  drawScene(contextOf(canvas), scene, by);
  const bytes = new Uint8Array(await (await blobOf(canvas)).arrayBuffer());
  return {
    blob: new Blob([embedInPng(bytes, writeDiagram(picture.doc, 0))], { type: 'image/png' }),
    width: canvas.width,
    height: canvas.height,
  };
}

const written = (ops: readonly Op[]): Written[] =>
  ops.flatMap((op) => {
    if (op.k === 'group') return written(op.ops);
    if (op.k !== 'text') return [];
    const { family, italic, weight } = op.font;
    const name = FAMILY[family].split("'")[1] as string;
    return [{ family: name, italic: !!italic, weight, text: op.text }];
  });

// The faces the page's stylesheet declares, each with the address of its first file (the woff2).
function pageFaces(): (Face & { url: string; unicode: string })[] {
  const found: (Face & { url: string; unicode: string })[] = [];
  for (const sheet of document.styleSheets)
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const said = (name: string) => rule.style.getPropertyValue(name);
      const url = /url\(\s*["']?([^"')]+)/.exec(said('src'))?.[1];
      if (!url) continue;
      const [low = 400, high = low] = said('font-weight').split(' ').map(Number).filter(Boolean);
      found.push({
        family: said('font-family').replace(/['"]/g, ''),
        italic: said('font-style') === 'italic',
        weight: [low, high],
        ranges: rangesOf(said('unicode-range')),
        unicode: said('unicode-range'),
        url: new URL(url, sheet.href ?? document.baseURI).href,
      });
    }
  return found;
}

async function base64Of(url: string): Promise<string> {
  const got = await fetch(url);
  if (!got.ok) throw new Error(say('No se pudo leer una fuente.', 'A font could not be read.'));
  const bytes = new Uint8Array(await got.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// The SVG's own faces: the files its words are set in, whole, inside it.
async function fontsOf(ops: readonly Op[]): Promise<string> {
  const rules = facesFor(pageFaces(), written(ops)).map(
    async (f) =>
      `@font-face{font-family:'${f.family}';font-style:${f.italic ? 'italic' : 'normal'};` +
      `font-weight:${f.weight.join(' ')};` +
      `src:url(data:font/woff2;base64,${await base64Of(f.url)}) format('woff2')` +
      `${f.unicode ? `;unicode-range:${f.unicode}` : ''}}`,
  );
  return (await Promise.all(rules)).join('');
}

export async function svgOf(picture: Picture, look: Look) {
  const { inside, form } = await measured(picture);
  const scene = withPaint(look.theme, (paint) =>
    sceneOf(picture, inside, paint, { ...look, form }),
  );
  const body = svgOps(scene.ops);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.w}" height="${scene.h}" viewBox="${scene.x} ${scene.y} ${scene.w} ${scene.h}">` +
    `${svgMetadata(writeDiagram(picture.doc, 0))}<style>${await fontsOf(scene.ops)}</style>${body}</svg>`;
  return {
    blob: new Blob([svg], { type: 'image/svg+xml' }),
    width: scene.w,
    height: scene.h,
  };
}

// ---- the route, moving ----

export type Movie = {
  width: number;
  height: number;
  seconds: number;
  fps: number;
};

type Ready = Movie & {
  plan: Plan;
  timing: Timing;
  scale: number;
  frames: number;
  scene: (time: number) => Scene;
  // Two moments with one key look the same: the second is not drawn again.
  key: (time: number) => string;
};

export type MovieOptions = Look & { speed: number; wide: number };

// What a GIF or a video of a route would be: its size on screen, how long it lasts, and each moment.
export async function movieOf(
  picture: Picture,
  on: OnRoute,
  { theme, speed, wide }: MovieOptions,
  fps: number,
): Promise<Ready> {
  const { inside, form } = await measured(picture);
  const plan = planOf(on, speed, false);
  const timing = timingOf(plan);
  const bounds = boundsOf(
    picture,
    on.route.steps.some((s) => s.text),
  );
  // Never past twice the drawing's own size; both sides even, as video wants them.
  const scale = Math.min(2, wide / bounds.w, wide / bounds.h);
  const even = (v: number) => Math.round((v * scale) / 2) * 2;
  const frames = Math.round(timing.total * fps);
  return {
    width: even(bounds.w),
    height: even(bounds.h),
    seconds: frames / fps,
    fps,
    plan,
    timing,
    scale,
    frames,
    scene: (time) =>
      withPaint(theme, (paint) =>
        sceneOf(picture, inside, paint, {
          background: true,
          form,
          moment: { on, frame: frameAt(plan, time, timing) },
        }),
      ),
    key: (time) => JSON.stringify(frameAt(plan, time, timing)),
  };
}

export type Progress = (done: number, total: number) => void;

export class Cancelled extends Error {}

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

const stop = (signal: AbortSignal | undefined) => {
  if (signal?.aborted) throw new Cancelled('cancelado');
};

export const GIF_FPS = 25;

function pixelsOf(movie: Ready, ctx: CanvasRenderingContext2D, time: number): Uint32Array {
  drawScene(ctx, movie.scene(time), movie.scale);
  return new Uint32Array(ctx.getImageData(0, 0, movie.width, movie.height).data.buffer);
}

// One palette for all of it, from moments that between them show every colour it will have.
function paletteFor(movie: Ready, ctx: CanvasRenderingContext2D) {
  const { timing } = movie;
  const times = [0, timing.end];
  for (const [i, at] of timing.arrive.entries()) {
    times.push(at + 0.4 / movie.plan.speed);
    const left = timing.leave[i] as number;
    const next = timing.arrive[i + 1];
    if (next !== undefined) times.push((left + next) / 2);
    if (times.length > 12) break;
  }
  return paletteOf(times.map((t) => pixelsOf(movie, ctx, t)));
}

export async function gifOf(
  movie: Ready,
  progress?: Progress,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const ctx = contextOf(canvasOf(movie.width, movie.height), true);
  const writer = gifWriter(movie.width, movie.height, paletteFor(movie, ctx));
  let drawn = '';
  for (let i = 0; i < movie.frames; i++) {
    stop(signal);
    const time = i / movie.fps;
    const key = movie.key(time);
    if (key === drawn) writer.hold(1000 / movie.fps);
    else writer.add(pixelsOf(movie, ctx, time), 1000 / movie.fps);
    drawn = key;
    progress?.(i + 1, movie.frames);
    if (i % 3 === 0) await breathe();
  }
  return writer.done();
}

// How big the GIF will be, from a few of its frames: the whole first one, and what one frame of
// travel and one of lighting change.
export async function gifEstimate(movie: Ready): Promise<number> {
  const ctx = contextOf(canvasOf(movie.width, movie.height), true);
  await breathe();
  const palette = paletteFor(movie, ctx);
  const { timing, plan, fps } = movie;
  const sizeAfter = async (times: number[]) => {
    await breathe();
    const writer = gifWriter(movie.width, movie.height, palette);
    for (const t of times) writer.add(pixelsOf(movie, ctx, t), 40);
    return writer.done().length;
  };
  const first = await sizeAfter([0]);
  const one = 1 / fps;
  let moving = 0;
  if (plan.legs.length) {
    const mid = ((timing.leave[0] as number) + (timing.arrive[1] as number)) / 2;
    moving = ((await sizeAfter([mid, mid + one, mid + 2 * one])) - (await sizeAfter([mid]))) / 2;
  }
  const lit = (timing.arrive[0] as number) + 0.1 / plan.speed;
  const fading = (await sizeAfter([lit, lit + one])) - (await sizeAfter([lit]));
  const travelling = timing.leave.reduce(
    (sum, leave, i) =>
      sum + (timing.arrive[i + 1] === undefined ? 0 : (timing.arrive[i + 1] as number) - leave),
    0,
  );
  const changes = ((plan.steps.length * 0.6 + 0.9) / plan.speed) * fps;
  return Math.round(first + travelling * fps * moving + changes * fading);
}

const VIDEO_FPS = 30;

export { VIDEO_FPS };

// How coarse a frame may be, 0 finest to 51: with this the letters stay sharp.
const QUANTIZER = 22;

// H.264, the first profile the browser's encoder takes at this size. A fixed quality first, so
// that a sample says what the whole film will weigh; else a fixed rate.
async function h264(width: number, height: number): Promise<VideoEncoderConfig | undefined> {
  if (typeof VideoEncoder === 'undefined') return undefined;
  const base = { width, height, framerate: VIDEO_FPS, avc: { format: 'avc' as const } };
  const rates: Partial<VideoEncoderConfig>[] = [
    { bitrateMode: 'quantizer' },
    { bitrate: Math.round(width * height * VIDEO_FPS * 0.09) },
  ];
  for (const rate of rates)
    for (const codec of ['avc1.640028', 'avc1.640033', 'avc1.4d0028', 'avc1.42001f']) {
      const config: VideoEncoderConfig = { ...base, ...rate, codec };
      const got = await VideoEncoder.isConfigSupported(config).catch(() => undefined);
      if (got?.supported) return config;
    }
  return undefined;
}

const RECORDED = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'];

export type VideoKind = { ext: 'mp4' | 'webm'; how: 'encoder' | 'recorder' };

export async function videoKind(movie: Movie): Promise<VideoKind | undefined> {
  if (await h264(movie.width, movie.height)) return { ext: 'mp4', how: 'encoder' };
  if (typeof MediaRecorder === 'undefined') return undefined;
  const type = RECORDED.find((t) => MediaRecorder.isTypeSupported(t));
  return type ? { ext: type.includes('mp4') ? 'mp4' : 'webm', how: 'recorder' } : undefined;
}

async function encoded(
  movie: Ready,
  config: VideoEncoderConfig,
  frames: number,
  progress?: Progress,
  signal?: AbortSignal,
  // The frame of the film the first one drawn is.
  from = 0,
): Promise<{ samples: Sample[]; avcc: Uint8Array }> {
  const canvas = canvasOf(movie.width, movie.height);
  const ctx = contextOf(canvas);
  const samples: Sample[] = [];
  let avcc: Uint8Array | undefined;
  let failed: Error | undefined;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const description = meta?.decoderConfig?.description;
      if (description)
        avcc = ArrayBuffer.isView(description)
          ? new Uint8Array(
              description.buffer,
              description.byteOffset,
              description.byteLength,
            ).slice()
          : new Uint8Array(description).slice();
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
    },
    error: (e) => {
      failed = e;
    },
  });
  try {
    encoder.configure(config);
    let drawn = '';
    for (let i = 0; i < frames; i++) {
      stop(signal);
      if (failed) throw failed;
      const time = (from + i) / movie.fps;
      const key = movie.key(time);
      if (key !== drawn) drawScene(ctx, movie.scene(time), movie.scale);
      drawn = key;
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / movie.fps),
        duration: Math.round(1e6 / movie.fps),
      });
      encoder.encode(frame, {
        keyFrame: i % (movie.fps * 2) === 0,
        ...(config.bitrateMode === 'quantizer' ? { avc: { quantizer: QUANTIZER } } : {}),
      });
      frame.close();
      progress?.(i + 1, frames);
      while (encoder.encodeQueueSize > 8) await breathe();
      if (i % 3 === 0) await breathe();
    }
    await encoder.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failed) throw failed;
  if (!avcc)
    throw new Error(
      say('El navegador no dio los datos del video.', 'The browser did not give the video’s data.'),
    );
  return { samples, avcc };
}

// Recording plays it in real time.
async function recorded(
  movie: Ready,
  type: string,
  progress?: Progress,
  signal?: AbortSignal,
): Promise<Blob> {
  const canvas = canvasOf(movie.width, movie.height);
  const ctx = contextOf(canvas);
  drawScene(ctx, movie.scene(0), movie.scale);
  const stream = canvas.captureStream(movie.fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: type,
    videoBitsPerSecond: Math.round(movie.width * movie.height * movie.fps * 0.09),
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const over = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start();
  try {
    const begun = performance.now();
    for (let t = 0; t < movie.seconds; t = (performance.now() - begun) / 1000) {
      stop(signal);
      drawScene(ctx, movie.scene(t), movie.scale);
      progress?.(Math.round(t * movie.fps), movie.frames);
      await new Promise((r) => requestAnimationFrame(r));
    }
  } finally {
    recorder.stop();
    await over;
    for (const track of stream.getTracks()) track.stop();
  }
  return new Blob(chunks, { type: type.split(';')[0] as string });
}

export async function videoOf(
  movie: Ready,
  progress?: Progress,
  signal?: AbortSignal,
): Promise<{ blob: Blob; ext: 'mp4' | 'webm' }> {
  const config = await h264(movie.width, movie.height);
  if (config) {
    const { samples, avcc } = await encoded(movie, config, movie.frames, progress, signal);
    const file = mp4({ width: movie.width, height: movie.height, fps: movie.fps, avcc, samples });
    return { blob: new Blob([file], { type: 'video/mp4' }), ext: 'mp4' };
  }
  const type = RECORDED.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type)
    throw new Error(
      say('Este navegador no puede grabar video.', 'This browser cannot record video.'),
    );
  const blob = await recorded(movie, type, progress, signal);
  return { blob, ext: type.includes('mp4') ? 'mp4' : 'webm' };
}

// From three seconds around the first way travelled, encoded for real: its key frame, taken once
// for each the whole film will have, and its other frames, once for each other.
export async function videoEstimate(movie: Ready): Promise<number> {
  const config = await h264(movie.width, movie.height);
  if (!config)
    return Math.round((movie.width * movie.height * movie.fps * 0.09 * movie.seconds) / 8 / 4);
  const frames = Math.min(movie.frames, movie.fps * 2);
  const leaves = Math.round(((movie.timing.leave[0] ?? 0) - 0.3) * movie.fps);
  const from = Math.max(0, Math.min(movie.frames - frames, leaves));
  const { samples } = await encoded(movie, config, frames, undefined, undefined, from);
  const [key, ...others] = samples.map((s) => s.data.length);
  const delta = others.reduce((n, b) => n + b, 0) / Math.max(1, others.length);
  const keys = Math.ceil(movie.frames / (movie.fps * 2));
  return Math.round((key ?? 0) * keys + delta * (movie.frames - keys));
}

export type { Ready };
