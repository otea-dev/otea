import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  type FactsKind,
  type FileFacts,
  FRAME_WIDTH,
  MAX_FRAMES,
  MAX_PAGES,
  PREVIEW_WIDTHS,
  type Previews,
  type ToolName,
  WEBP_LIMIT,
} from '../core/facts.ts';
import { type PictureFormat, pictureFormat } from '../core/facts-media.ts';
import { runTool, type Tools } from './facts-tools.ts';

// The pictures made of a file attached, in previews/<sha256>/ of the project's data folder: a few widths
// of a picture or a recording's poster, the frames of a GIF, the pages of a PDF. Made with the tools the
// computer has (app/facts-tools.ts), never by running anything the file holds: the tool is told what the
// bytes are (never what the name says) and may read nothing but the file.

export function previewDir(dataDir: string, sha256: string, kind: string): string {
  return join(dataDir, 'previews', sha256, kind);
}

// The container a recording's bytes are, for a tool told it by name (never left to guess from content):
// MP4 and QuickTime by their first box, WebM and Matroska by their header; undefined for anything else.
export function videoDemuxer(bytes: Buffer): 'mov' | 'matroska' | undefined {
  if (bytes.length < 12) return undefined;
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(bytes.toString('latin1', 4, 8))
    ? 'mov'
    : undefined;
}

export const pictureName = (width: number, type: string) => `w${width}.${type}`;
export const pageName = (page: number, width: number, type: string) =>
  `page-${page}-w${width}.${type}`;

let run = runTool;

// For tests: stands in for the processes of the tools, so a renderer the machine lacks can be played.
export function useRunner(fake: typeof runTool | undefined): void {
  run = fake ?? runTool;
}

const SHORT = 60_000;
const LONG = 5 * 60_000;

// What a picture's own demuxer is called to ffmpeg.
const DEMUXER: Record<PictureFormat, string> = {
  png: 'png_pipe',
  jpeg: 'jpeg_pipe',
  gif: 'gif',
  webp: 'webp_pipe',
};

export type Made = {
  previews?: Previews;
  // What the tools that were not there would have added.
  missing: ToolName[];
  // Said when something that was tried did not come out.
  why?: string;
  // Facts the tools gave that the bytes did not.
  facts?: FileFacts;
};

// The widths a picture is previewed at: the ones under its own width and short enough to be a WebP.
function widthsFor(width: number, height: number): number[] {
  return PREVIEW_WIDTHS.filter((each) => each < width && (height * each) / width <= WEBP_LIMIT);
}

async function still(
  tools: Tools,
  dir: string,
  input: { format: string; file: string; at?: number },
  width: number,
  name: string,
): Promise<string | undefined> {
  const ffmpeg = tools.ffmpeg as string;
  const partial = join(dir, `${name}.partial`);
  const ran = await run(
    ffmpeg,
    [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file',
      ...(input.at === undefined ? [] : ['-ss', String(input.at)]),
      '-f',
      input.format,
      '-i',
      input.file,
      '-vf',
      `scale=${width}:-1:flags=lanczos`,
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      '80',
      '-f',
      'webp',
      partial,
    ],
    SHORT,
  );
  if (!ran.ok) return ran.why;
  renameSync(partial, join(dir, name));
  return undefined;
}

// Pictures: the widths under the picture's own.
export async function previewPicture(
  tools: Tools,
  dir: string,
  file: string,
  bytes: Buffer,
  facts: FileFacts,
): Promise<Made> {
  const format = pictureFormat(bytes);
  const { width, height } = facts;
  if (!format || !width || !height) return { missing: [] };
  const widths = widthsFor(width, height);
  if (widths.length === 0) return { missing: [] };
  if (!tools.ffmpeg) return { missing: ['ffmpeg'] };
  mkdirSync(dir, { recursive: true });
  const made: number[] = [];
  let why: string | undefined;
  for (const each of widths) {
    const failed = await still(
      tools,
      dir,
      { format: DEMUXER[format], file },
      each,
      pictureName(each, 'webp'),
    );
    if (failed === undefined) made.push(each);
    else why ??= `ffmpeg could not make the ${each} px preview: ${failed}`;
  }
  return {
    missing: [],
    ...(made.length > 0 ? { previews: { widths: made, type: 'webp' as const } } : {}),
    ...(why === undefined ? {} : { why }),
  };
}

// A GIF: the picture's previews of its first frame, and its frames one by one.
export async function previewGif(
  tools: Tools,
  dir: string,
  file: string,
  bytes: Buffer,
  facts: FileFacts,
): Promise<Made> {
  const first = await previewPicture(tools, dir, file, bytes, facts);
  if (!tools.ffmpeg) return { ...first, missing: ['ffmpeg'] };
  const width = Math.min(FRAME_WIDTH, facts.width ?? FRAME_WIDTH);
  mkdirSync(dir, { recursive: true });
  const pattern = join(dir, 'frame-%04d.webp');
  const args = (rate: string[]) => [
    '-v',
    'error',
    '-nostdin',
    '-y',
    '-protocol_whitelist',
    'file',
    '-f',
    'gif',
    '-i',
    file,
    '-vf',
    `scale=${width}:-1:flags=lanczos`,
    '-frames:v',
    String(MAX_FRAMES),
    ...rate,
    '-c:v',
    'libwebp',
    '-quality',
    '70',
    '-f',
    'image2',
    pattern,
  ];
  let ran = await run(tools.ffmpeg, args(['-fps_mode', 'passthrough']), LONG);
  // ffmpeg before 5.1 names it -vsync.
  if (!ran.ok && /fps_mode/.test(ran.why))
    ran = await run(tools.ffmpeg, args(['-vsync', '0']), LONG);
  const made = readdirSync(dir).filter((name) => /^frame-\d{4}\.webp$/.test(name)).length;
  if (!ran.ok || made === 0) {
    return {
      ...first,
      why:
        first.why ?? `ffmpeg could not take the frames out: ${ran.ok ? 'none came out' : ran.why}`,
    };
  }
  return {
    ...first,
    previews: {
      widths: first.previews?.widths ?? [],
      type: 'webp',
      frames: { made, width },
    },
  };
}

// A recording's poster, a second in (or its middle, when it is shorter), at the widths under its own, and
// at its own when that is small.
export async function previewVideo(
  tools: Tools,
  dir: string,
  file: string,
  bytes: Buffer,
  facts: FileFacts,
): Promise<Made> {
  const { width, height } = facts;
  if (!width || !height) return { missing: [] };
  if (!tools.ffmpeg) return { missing: ['ffmpeg'] };
  const widths = widthsFor(width, height);
  if (width <= PREVIEW_WIDTHS[PREVIEW_WIDTHS.length - 1]!) widths.push(width);
  const seconds = facts.duration === undefined ? 0 : Math.min(1, facts.duration / 2);
  const format = videoDemuxer(bytes);
  if (!format) return { missing: [], why: 'its bytes are no MP4, QuickTime or WebM recording' };
  mkdirSync(dir, { recursive: true });
  const made: number[] = [];
  let why: string | undefined;
  for (const each of widths) {
    const failed = await still(
      tools,
      dir,
      { format, file, at: seconds },
      each,
      pictureName(each, 'webp'),
    );
    if (failed === undefined) made.push(each);
    else why ??= `ffmpeg could not take a poster: ${failed}`;
  }
  return {
    missing: [],
    ...(made.length > 0 ? { previews: { widths: made, type: 'webp' as const } } : {}),
    ...(why === undefined ? {} : { why }),
  };
}

type Probe = {
  streams?: {
    codec_type?: string;
    width?: number;
    height?: number;
    nb_frames?: string;
    avg_frame_rate?: string;
    duration?: string;
  }[];
  format?: { duration?: string };
};

// A recording ffprobe reads, when the bytes did not say (a WebM): size, length, frames, rate.
export async function probeVideo(
  tools: Tools,
  file: string,
  bytes: Buffer,
): Promise<FileFacts | undefined> {
  const format = videoDemuxer(bytes);
  if (!tools.ffprobe || !format) return undefined;
  const ran = await run(
    tools.ffprobe,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      format,
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      file,
    ],
    SHORT,
  );
  if (!ran.ok) return undefined;
  try {
    const probe = JSON.parse(ran.stdout.toString('utf8')) as Probe;
    const video = probe.streams?.find((stream) => stream.codec_type === 'video');
    const duration = Number(video?.duration ?? probe.format?.duration);
    if (!video || !Number.isFinite(duration)) return undefined;
    const [top = 0, bottom = 1] = (video.avg_frame_rate ?? '').split('/').map(Number);
    const fps = bottom > 0 && top > 0 ? Math.round((top / bottom) * 1000) / 1000 : undefined;
    const counted = Number(video.nb_frames);
    const frames =
      Number.isFinite(counted) && counted > 0
        ? counted
        : fps
          ? Math.round(fps * duration)
          : undefined;
    return {
      duration: Math.round(duration * 1000) / 1000,
      ...(video.width && video.height ? { width: video.width, height: video.height } : {}),
      ...(frames === undefined ? {} : { frames }),
      ...(fps === undefined ? {} : { fps }),
    };
  } catch {
    return undefined;
  }
}

// The pages of a PDF as pictures, with the renderer the computer has: pdftoppm, else mutool. Turned to
// WebP where ffmpeg is there; PNG as the renderer made them where it is not.
export async function previewPdf(
  tools: Tools,
  dir: string,
  file: string,
  facts: FileFacts,
): Promise<Made> {
  const render = tools.pdftoppm ?? tools.mutool;
  if (!render) return { missing: ['pdftoppm'] };
  mkdirSync(dir, { recursive: true });
  const last = Math.min(facts.pages ?? MAX_PAGES, MAX_PAGES);
  let count = 0;
  let type: 'webp' | 'png' = tools.ffmpeg ? 'webp' : 'png';
  let why: string | undefined;
  for (const width of PREVIEW_WIDTHS) {
    const scratch = join(dir, `render-${width}`);
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { recursive: true });
    const ran = tools.pdftoppm
      ? await run(
          tools.pdftoppm,
          [
            '-png',
            '-scale-to-x',
            String(width),
            '-scale-to-y',
            '-1',
            '-f',
            '1',
            '-l',
            String(last),
            file,
            join(scratch, 'p'),
          ],
          LONG,
        )
      : await run(
          render,
          ['draw', '-q', '-w', String(width), '-o', join(scratch, 'p-%d.png'), file, `1-${last}`],
          LONG,
        );
    if (!ran.ok) {
      why ??= `${tools.pdftoppm ? 'pdftoppm' : 'mutool'} could not render the pages: ${ran.why}`;
      rmSync(scratch, { recursive: true, force: true });
      continue;
    }
    const pages = readdirSync(scratch)
      .flatMap((name) => {
        const page = /-(\d+)\.png$/.exec(name)?.[1];
        return page === undefined ? [] : [{ name, page: Number(page) }];
      })
      .sort((a, b) => a.page - b.page);
    count = Math.max(count, pages.length);
    for (const { name, page } of pages) {
      const from = join(scratch, name);
      const png = join(dir, pageName(page, width, 'png'));
      if (tools.ffmpeg) {
        const webp = join(dir, pageName(page, width, 'webp'));
        const ran = await run(
          tools.ffmpeg,
          [
            '-v',
            'error',
            '-nostdin',
            '-y',
            '-protocol_whitelist',
            'file',
            '-f',
            'png_pipe',
            '-i',
            from,
            '-frames:v',
            '1',
            '-c:v',
            'libwebp',
            '-quality',
            '85',
            '-f',
            'webp',
            webp,
          ],
          SHORT,
        );
        if (ran.ok) continue;
        type = 'png';
      }
      renameSync(from, png);
    }
    rmSync(scratch, { recursive: true, force: true });
  }
  const pages = pagesMade(dir, count);
  if (pages === 0) return { missing: [], why: why ?? 'no page came out' };
  return {
    missing: tools.ffmpeg ? [] : ['ffmpeg'],
    previews: { widths: [], type, pages: { made: pages, widths: [...PREVIEW_WIDTHS] } },
    // The renderer counted what the file did not say.
    ...(facts.pages === undefined && pages < MAX_PAGES ? { facts: { pages } } : {}),
    ...(why === undefined ? {} : { why }),
  };
}

// The pages that came out at every width.
function pagesMade(dir: string, wanted: number): number {
  let made = 0;
  for (let page = 1; page <= wanted; page++) {
    const all = PREVIEW_WIDTHS.every((width) =>
      ['webp', 'png'].some((type) => {
        try {
          return statSync(join(dir, pageName(page, width, type))).isFile();
        } catch {
          return false;
        }
      }),
    );
    if (!all) break;
    made = page;
  }
  return made;
}
