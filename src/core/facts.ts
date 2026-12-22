import { parseDiagram, readDiagramJson } from './diagram.ts';
import { decodeText, parseDiff } from './diff.ts';
import { diffTotals } from './diff-index.ts';
import type { EvidenceKind } from './evidence.ts';
import {
  type JsonFacts,
  jsonFacts,
  type TableFacts,
  TEXT_LIMIT,
  tableFacts,
  yieldLoop,
} from './facts-data.ts';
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

// `git` reads a diff's .gitattributes from its commit; it is never a reason to say a preview is missing.
export type ToolName = 'ffmpeg' | 'ffprobe' | 'pdftoppm' | 'mutool' | 'git';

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
  // `source`: the commit whose .gitattributes decided `generated`, or `none`.
  diff?: {
    files: number;
    additions: number;
    deletions: number;
    generated: number;
    source?: string;
  };
  diagram?:
    | { source: 'mermaid'; parses: true; nodes: number; edges: number; direction: string }
    | { source: 'mermaid'; parses: false; line: number; why: string }
    // A .diagram.json: one that does not read is never attached.
    | { source: 'json'; parses: true; nodes: number; edges: number; zones: number };
  previews?: Previews;
  // Only the first part of a long text was read (a diff over 8 MB): the counts are of that part.
  partial?: true;
  // A picture too large for a tool to be handed (over MAX_PIXELS), said in words.
  skipped?: string;
  // What the tools that were not there would have added, said once and plainly by the page.
  missing?: ToolName[];
};

export type FactsView = FileFacts & { state: FactsState; why?: string };

// What kind of reading a file gets: its kind, and for a kind of 'file' its extension.
export type FactsKind =
  'image' | 'gif' | 'video' | 'pdf' | 'csv' | 'json' | 'diff' | 'diagram' | 'other';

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

export type Read = { facts: FileFacts; why?: string };

// The most that is read of a text: a diff to 8 MB, a diagram to 256 KB (past it, the part read is said).
export const DIFF_LIMIT = 8 * 1024 * 1024;
export const DIAGRAM_LIMIT = 256 * 1024;
// A picture larger than this many pixels is never handed to a tool.
export const MAX_PIXELS = 64_000_000;

// The facts the bytes themselves give. `why` says it is no file of its kind. Nothing is run, and a long
// walk gives the event loop back (core/facts-data.ts).
export async function factsOfBytes(
  kind: FactsKind,
  bytes: Buffer,
  // Where the repository's .gitattributes for a diff's files come from (app/facts.ts), and which commit.
  attributesFor?: (paths: string[]) => Promise<{ attributes: Attributes; source: string }>,
): Promise<Read> {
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
    const table = await tableFacts(decodeText(bytes.subarray(0, TEXT_LIMIT)));
    if (table && bytes.length > TEXT_LIMIT) table.partial = true;
    return table ? { facts: { table } } : { facts: {}, why: 'it has no rows' };
  }
  if (kind === 'json') {
    const json = await jsonFacts(decodeText(bytes.subarray(0, TEXT_LIMIT)));
    if (json && bytes.length > TEXT_LIMIT) json.partial = true;
    return json ? { facts: { json } } : { facts: {}, why: 'it is no JSON' };
  }
  if (kind === 'diff') {
    const partial = bytes.length > DIFF_LIMIT;
    const head = partial ? bytes.subarray(0, bytes.lastIndexOf(0x0a, DIFF_LIMIT) + 1) : bytes;
    await yieldLoop();
    const files = parseDiff(decodeText(head));
    const found = await attributesFor?.(files.map((file) => file.path));
    const totals = diffTotals({ files }, found?.attributes);
    return {
      facts: {
        diff: { ...totals, ...(found ? { source: found.source } : {}) },
        // Only part of the diff was read, or the time ran out deciding which files are generated.
        ...(partial || found?.attributes.exhausted() ? { partial: true as const } : {}),
      },
    };
  }
  if (kind === 'diagram') {
    if (bytes.length > DIAGRAM_LIMIT) {
      return {
        facts: {
          diagram: {
            source: 'mermaid',
            parses: false,
            line: 0,
            why: 'the file is too large for Otea to draw',
          },
        },
      };
    }
    const text = decodeText(bytes);
    const json = text.trimStart().startsWith('{') ? readDiagramJson(text) : undefined;
    if (json?.ok) {
      const { nodes, edges, zones } = json.doc;
      const counts = { nodes: nodes.length, edges: edges.length, zones: zones.length };
      return { facts: { diagram: { source: 'json', parses: true, ...counts } } };
    }
    const parsed = parseDiagram(text);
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
