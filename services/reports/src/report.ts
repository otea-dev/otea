// What a client may send. Anything else is refused.

import { Refusal } from './answer.ts';

export const KINDS = ['bug', 'suggestion', 'question', 'comment'] as const;
export type Kind = (typeof KINDS)[number];

// Where it was sent from.
export const PLACES = ['app', 'browser', 'phone'] as const;
export type Place = (typeof PLACES)[number];

// The system it was sent from: its name alone.
export const PLATFORMS = ['windows', 'mac', 'linux', 'android', 'ios'] as const;
export type Platform = (typeof PLATFORMS)[number];

// The pictures are what costs CPU, several milliseconds a MiB where a request of the free plan
// has 10 (README, «Cost and limits»): the client sends them small.
export const LIMITS = {
  body: 1024 * 1024,
  text: 8000,
  pictures: 3,
  // Of all of them together: one picture may take it all.
  allPicturesBytes: 512 * 1024,
  errors: 10,
  errorText: 500,
  marks: 20,
  markText: 500,
} as const;

export interface InternalData {
  version?: string;
  system?: string;
  window?: string;
  page?: string;
  errors?: string[];
}

// The note of one mark drawn on a picture, as the number drawn there.
export interface Mark {
  number: number;
  text: string;
}

export interface Picture {
  base64: string;
  extension: 'png' | 'jpg' | 'webp';
  marks: Mark[];
}

export interface Report {
  kind: Kind;
  text: string;
  // Older versions of Otea say nothing of it.
  from: Place | undefined;
  platform: Platform | undefined;
  pictures: Picture[];
  data: InternalData | undefined;
}

const bad = (code = 'bad_request') => new Refusal(400, code);

// Reads the body and stops as soon as it is over the limit, whatever its headers say.
export async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) {
    throw new Refusal(413, 'too_large');
  }
  if (!request.body) return new Uint8Array();
  const reader = (request.body as ReadableStream<Uint8Array>).getReader();
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Refusal(413, 'too_large');
    }
    pieces.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    body.set(piece, at);
    at += piece.byteLength;
  }
  return body;
}

// What shows nothing on a screen and can still say something to an agent that reads the bytes:
// the format characters (zero width, direction marks, tags) and every other ignorable one,
// variation selectors among them. A real emoji is matched first, and keeps its joiners and
// selectors; its tags go all the same.
const EMOJI_OR_UNSEEN = /(\p{RGI_Emoji})|[\p{Cf}\p{Default_Ignorable_Code_Point}]/gv;
const TAGS = /[\u{e0000}-\u{e007f}]/gu;

// Line ends are one kind, and control characters and what cannot be seen are dropped: what the
// owner sees is all there is.
export function cleanText(text: string): string {
  return (
    text
      .toWellFormed()
      .replace(/\r\n?|[\u2028\u2029]/g, '\n')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
      .replace(EMOJI_OR_UNSEEN, (_, emoji?: string) => emoji?.replace(TAGS, '') ?? '')
  );
}

function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw bad();
  if (Object.keys(value).some((key) => !keys.includes(key))) throw bad('unknown_field');
  return value as Record<string, unknown>;
}

function short(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw bad();
  return cleanText(value);
}

function internalData(value: unknown): InternalData {
  const given = record(value, ['version', 'system', 'window', 'page', 'errors']);
  const data: InternalData = {};
  if (given.version !== undefined) {
    const version = short(given.version, 40);
    if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/.test(version)) throw bad();
    data.version = version;
  }
  for (const [key, max] of [
    ['system', 80],
    ['window', 40],
    ['page', 120],
  ] as const) {
    if (given[key] !== undefined) data[key] = short(given[key], max).replace(/\s+/g, ' ').trim();
  }
  if (given.errors !== undefined) {
    if (!Array.isArray(given.errors) || given.errors.length > LIMITS.errors) throw bad();
    data.errors = given.errors.map((each) => short(each, LIMITS.errorText));
  }
  return data;
}

function mark(given: unknown): Mark {
  const { number, text } = record(given, ['number', 'text']);
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 99) {
    throw bad();
  }
  // One line each, so a note cannot pass for the note of another number.
  const note = short(text, LIMITS.markText).replace(/\s+/g, ' ').trim();
  if (!note) throw bad();
  return { number, text: note };
}

// The bytes say what a picture is; no declared type is asked for.
function picture(given: unknown): Picture & { bytes: number } {
  const { data: value, marks = [] } = record(given, ['data', 'marks']);
  if (!Array.isArray(marks) || marks.length > LIMITS.marks) throw bad();
  const notes = marks.map(mark);
  if (typeof value !== 'string') throw bad('bad_picture');
  if (value.length > Math.ceil(LIMITS.allPicturesBytes / 3) * 4) {
    throw new Refusal(413, 'too_large');
  }
  if (value.length % 4 !== 0) throw bad('bad_picture');
  const bytes = (value.length / 4) * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
  if (bytes > LIMITS.allPicturesBytes) throw new Refusal(413, 'too_large');
  // Decoding is how the characters are checked: a regular expression over megabytes costs more CPU
  // than a request has. It passes over spaces, which then do not add up to the length.
  let head: string;
  try {
    head = atob(value);
  } catch {
    throw bad('bad_picture');
  }
  if (head.length !== bytes) throw bad('bad_picture');
  const extension = head.startsWith('\x89PNG\r\n\x1a\n')
    ? 'png'
    : head.startsWith('\xff\xd8\xff')
      ? 'jpg'
      : head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'
        ? 'webp'
        : undefined;
  if (!extension) throw bad('bad_picture');
  return { base64: value, extension, marks: notes, bytes };
}

export function parseReport(body: string): Report {
  let given: unknown;
  try {
    given = JSON.parse(body);
  } catch {
    throw bad();
  }
  const fields = record(given, ['kind', 'text', 'from', 'platform', 'pictures', 'data']);
  const kind = KINDS.find((each) => each === fields.kind);
  if (!kind) throw bad();
  const from = PLACES.find((each) => each === fields.from);
  if (fields.from !== undefined && !from) throw bad();
  const platform = PLATFORMS.find((each) => each === fields.platform);
  if (fields.platform !== undefined && !platform) throw bad();
  const text = short(fields.text, LIMITS.text).trim();
  if (!text) throw bad();
  const list = fields.pictures ?? [];
  if (!Array.isArray(list)) throw bad();
  if (list.length > LIMITS.pictures) throw new Refusal(413, 'too_large');
  const pictures = list.map(picture);
  if (pictures.reduce((sum, each) => sum + each.bytes, 0) > LIMITS.allPicturesBytes) {
    throw new Refusal(413, 'too_large');
  }
  // Internal data goes with an error only.
  if (fields.data !== undefined && kind !== 'bug') throw bad('unknown_field');
  const data = fields.data === undefined ? undefined : internalData(fields.data);
  return {
    kind,
    text,
    from,
    platform,
    pictures: pictures.map(({ bytes, ...kept }) => kept),
    data,
  };
}
