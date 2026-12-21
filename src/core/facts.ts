import { parseDiagram } from './diagram.ts';
import { decodeText, parseDiff } from './diff.ts';
import { diffTotals } from './diff-index.ts';
import type { EvidenceKind } from './evidence.ts';
import { type JsonFacts, jsonFacts, type TableFacts, tableFacts } from './facts-data.ts';
import {
  type Density,
  gifAnimation,
  movieFacts,
  pdfFacts,
  pictureFacts,
  pictureFormat,
} from './facts-media.ts';
import type { Attributes } from './gitattributes.ts';

// What Otea knows of a file once it is attached (app/facts.ts makes it, the hand-in carries it per
// file): the size of a picture, the length of a recording, the pages of a PDF, the shape of a table, and
// which previews were made. Facts depend on the bytes alone, so the same file attached twice is read once.

// The widths a preview is made at, never above the picture's own.
export const PREVIEW_WIDTHS = [320, 640, 1280] as const;
// The most frames of a GIF and pages of a PDF that are made into pictures.
export const MAX_FRAMES = 240;
export const MAX_PAGES = 40;
// The width a GIF's frames are made at.
export const FRAME_WIDTH = 480;
// The tallest a WebP can be.
export const WEBP_LIMIT = 16383;

export type ToolName = 'ffmpeg' | 'ffprobe' | 'pdftoppm' | 'mutool';

// pending: still to do (or being done); ready: everything that can be made is made; failed: it could not
// be read or made, and `why` says so.
export type FactsState = 'pending' | 'ready' | 'failed';

export type Previews = {
  // The picture of the file itself (a poster, for a recording), at these widths; none when the picture is
  // small enough to be its own preview.
  widths: number[];
  // GIF: the frames made, at one width (a GIF with more than MAX_FRAMES is made up to it).
  frames?: { made: number; width: number };
  // PDF: the pages made, at these widths.
  pages?: { made: number; widths: number[] };
  // What the files are: WebP, or PNG where no converter was there.
  type: 'webp' | 'png';
};

export type FileFacts = {
  width?: number;
  height?: number;
  density?: Density;
  // Frames of a GIF or a recording; its rate; its length in seconds.
  frames?: number;
  fps?: number;
  duration?: number;
  loops?: number;
  pages?: number;
  pageSize?: { width: number; height: number };
  table?: TableFacts;
  json?: JsonFacts;
  diff?: { files: number; additions: number; deletions: number; generated: number };
  diagram?:
    | { source: 'mermaid'; parses: true; nodes: number; edges: number; direction: string }
    | { source: 'mermaid'; parses: false; line: number; why: string };
  previews?: Previews;
  // What the tools that were not there would have added, said once and plainly by the page.
  missing?: ToolName[];
};

export type FactsView = FileFacts & { state: FactsState; why?: string };

// What kind of reading a file gets: its kind, and for a kind of 'file' its extension.
export type FactsKind =
  | 'image'
  | 'gif'
  | 'video'
  | 'pdf'
  | 'csv'
  | 'json'
  | 'diff'
  | 'diagram'
  | 'other';

export function factsKindOf(kind: EvidenceKind, filename: string): FactsKind {
  const extension = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
  if (kind === 'image') return extension === 'gif' ? 'gif' : 'image';
  if (kind === 'video') return 'video';
  if (kind === 'diff') return 'diff';
  if (kind === 'diagram') return 'diagram';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'csv' || extension === 'tsv') return 'csv';
  if (extension === 'json') return 'json';
  return 'other';
}

// Read quickly, when the attach is made: a file over this is read in the background instead.
export const QUICK_BYTES = 1024 * 1024;

export type Read = { facts: FileFacts; why?: string };

// The facts the bytes themselves give. `why` says it is no file of its kind. Nothing is run.
export function factsOfBytes(kind: FactsKind, bytes: Buffer, attributes?: Attributes): Read {
  if (kind === 'image' || kind === 'gif') {
    const format = pictureFormat(bytes);
    const picture = pictureFacts(bytes);
    if (!picture) {
      return {
        facts: {},
        why: 'its bytes are no PNG, JPEG, GIF or WebP picture, so it has no size to read',
      };
    }
    if (kind === 'gif' && format === 'gif') {
      const animation = gifAnimation(bytes);
      if (animation) {
        const { loops, ...rest } = animation;
        return { facts: { ...rest, ...(loops === undefined ? {} : { loops }) } };
      }
    }
    return { facts: picture };
  }
  if (kind === 'video') return { facts: movieFacts(bytes) ?? {} };
  if (kind === 'pdf') {
    const pdf = pdfFacts(bytes);
    if (pdf) return { facts: pdf };
    // A PDF that keeps its objects packed has no count in its text: a renderer, when there is one, counts.
    return bytes.subarray(0, 5).toString('latin1') === '%PDF-'
      ? { facts: {} }
      : { facts: {}, why: 'its bytes are no PDF' };
  }
  if (kind === 'csv') {
    const table = tableFacts(decodeText(bytes));
    return table ? { facts: { table } } : { facts: {}, why: 'it has no rows' };
  }
  if (kind === 'json') {
    const json = jsonFacts(decodeText(bytes));
    return json ? { facts: { json } } : { facts: {}, why: 'it is no JSON' };
  }
  if (kind === 'diff') {
    const totals = diffTotals({ files: parseDiff(decodeText(bytes)) }, attributes);
    return { facts: { diff: totals } };
  }
  if (kind === 'diagram') {
    const parsed = parseDiagram(decodeText(bytes));
    return {
      facts: {
        diagram: parsed.ok
          ? {
              source: 'mermaid',
              parses: true,
              nodes: parsed.diagram.nodes.length,
              edges: parsed.diagram.edges.length,
              direction: parsed.diagram.direction,
            }
          : { source: 'mermaid', parses: false, line: parsed.line, why: parsed.message },
      },
    };
  }
  return { facts: {} };
}
