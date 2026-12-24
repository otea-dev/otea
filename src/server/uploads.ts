import { createHash, type Hash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DiskFile, dropStaging, stagingFolder, writeAll } from '../app/file-content.ts';
import { MAX_MESSAGE_FILES } from '../core/conversation.ts';
import { MAX_EVIDENCE_BYTES } from '../core/evidence.ts';
import { RejectedRequest } from './errors.ts';

// A multipart form that brings files, read as it arrives: each file is written to disk in parts,
// hashed as it goes and never held whole; the text parts stay in memory. It takes what browsers,
// Node's fetch and curl send.

export type UploadedFile = { name: string; size: number; content: DiskFile | Buffer };

export type ReceivedForm = {
  values(name: string): readonly (string | UploadedFile)[];
  // It could not be read as a form: the route says so in its own words.
  readonly invalid: boolean;
  // What the disk refused, if it did.
  readonly failed: unknown;
  // Takes out what was not moved into place.
  drop(): void;
};

// The files of a `file` part that are written: every route refuses a send of more, by their number.
const MAX_WRITTEN = MAX_MESSAGE_FILES;
const MAX_HEADERS = 16 * 1024;
// Far more than a send has (its words and its files), and than its words take: the texts are held
// in memory while their route reads them.
const MAX_PARTS = 100;
const MAX_TEXT_MB = 8;

const overTheForm = (words: string): never => {
  throw new RejectedRequest(413, 'form_too_large', `A form takes at most ${words}`);
};
const CRLF = Buffer.from('\r\n');
const HEADERS_END = Buffer.from('\r\n\r\n');

type Part = { data(bytes: Buffer): void; end(): void };

const unescaped = (value: string) =>
  value.replace(/%0A/gi, '\n').replace(/%0D/gi, '\r').replace(/%22/g, '"');

// One `; key=value` of a disposition, the value quoted or not.
const PARAMETER = /\s*;\s*([^\s;="]+)\s*=\s*(?:"([^"]*)"|([^\s;"][^;"]*)?)\s*/y;

// Its parameters, or nothing when what follows `form-data` is not all of them.
function parametersOf(disposition: string): Map<string, string> | undefined {
  const start = /^form-data\s*/i.exec(disposition);
  if (!start) return undefined;
  const found = new Map<string, string>();
  let at = start[0].length;
  while (at < disposition.length) {
    PARAMETER.lastIndex = at;
    const one = PARAMETER.exec(disposition);
    if (!one) return /^[\s;]*$/.test(disposition.slice(at)) ? found : undefined;
    const [, key = '', quoted, bare] = one;
    if (!found.has(key.toLowerCase()))
      found.set(key.toLowerCase(), quoted ?? bare?.trimEnd() ?? '');
    at = PARAMETER.lastIndex;
  }
  return found;
}

function headersOf(block: string): { name: string; filename?: string } | undefined {
  let disposition: string | undefined;
  for (const line of block.split('\r\n')) {
    const at = line.indexOf(':');
    if (at < 0) return undefined;
    const header = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    if (header === 'content-disposition') disposition = value;
    if (header === 'content-transfer-encoding' && value.toLowerCase() === 'base64')
      return undefined;
  }
  const said = disposition === undefined ? undefined : parametersOf(disposition);
  const name = said?.get('name');
  if (said === undefined || name === undefined) return undefined;
  const filename = said.get('filename');
  // A file whose name is not read is never taken for a text, or left out of the send in silence.
  if (filename === undefined && (name === 'file' || said.has('filename*'))) return undefined;
  return {
    name: unescaped(name),
    ...(filename === undefined ? {} : { filename: unescaped(filename) }),
  };
}

class Form implements ReceivedForm {
  invalid = false;
  failed: unknown;
  private readonly found = new Map<string, (string | UploadedFile)[]>();
  private readonly dataDir: string;
  private folder: string | undefined;
  private written = 0;
  private open: number | undefined;
  private parts = 0;
  private textBytes = 0;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  values(name: string): readonly (string | UploadedFile)[] {
    return this.found.get(name) ?? [];
  }

  private add(name: string, value: string | UploadedFile): void {
    const held = this.found.get(name);
    if (held) held.push(value);
    else this.found.set(name, [value]);
  }

  part({ name, filename }: { name: string; filename?: string }): Part {
    if (++this.parts > MAX_PARTS) overTheForm(`${MAX_PARTS} parts`);
    if (filename === undefined) return this.text(name);
    return this.file(name, filename);
  }

  private text(name: string): Part {
    const chunks: Buffer[] = [];
    return {
      data: (bytes) => {
        this.textBytes += bytes.length;
        if (this.textBytes > MAX_TEXT_MB * 1024 * 1024) overTheForm(`${MAX_TEXT_MB} MB of text`);
        chunks.push(Buffer.from(bytes));
      },
      end: () => this.add(name, new TextDecoder().decode(Buffer.concat(chunks))),
    };
  }

  private file(name: string, filename: string): Part {
    let size = 0;
    let path: string | undefined;
    let hash: Hash | undefined;
    const disk = (act: () => void) => {
      try {
        act();
      } catch (error) {
        this.failed ??= error;
        this.close();
      }
    };
    if (name === 'file' && this.written < MAX_WRITTEN && this.failed === undefined) {
      disk(() => {
        this.folder ??= stagingFolder(this.dataDir);
        const to = join(this.folder, String(this.written++));
        this.open = openSync(to, 'wx');
        path = to;
        hash = createHash('sha256');
      });
    }
    return {
      data: (bytes) => {
        // Over the limit it is refused by its size: what is past it is counted and not kept.
        const room = Math.max(0, MAX_EVIDENCE_BYTES - size);
        size += bytes.length;
        const kept = bytes.subarray(0, room);
        disk(() => {
          if (this.open === undefined) return;
          hash?.update(kept);
          writeAll(this.open, kept);
        });
      },
      end: () => {
        disk(() => this.close());
        this.add(name, {
          name: filename,
          size,
          content:
            path === undefined || hash === undefined
              ? Buffer.alloc(0)
              : new DiskFile(path, size, hash.digest('hex'), true),
        });
      },
    };
  }

  private close(): void {
    const fd = this.open;
    this.open = undefined;
    if (fd !== undefined) closeSync(fd);
  }

  drop(): void {
    try {
      this.close();
      if (this.folder !== undefined) dropStaging(this.folder);
    } catch {
      // Held: it goes at a later start (app/file-content.ts clearStaging).
    }
  }
}

// Splits what arrives at the boundary and hands each part its bytes.
function reader(boundary: string | undefined, form: Form) {
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  // With a line end before it, the first boundary reads as every other.
  let pending: Buffer = CRLF;
  let state: 'start' | 'after' | 'headers' | 'body' | 'done' = 'start';
  let part: Part | undefined;
  form.invalid = boundary === undefined;
  const take = (length: number) => {
    pending = pending.subarray(length);
  };
  const startsAt = (at: number) => pending.subarray(at, at + delimiter.length).equals(delimiter);

  // One step over what is pending; false when more must arrive first.
  const step = (): boolean => {
    if (state === 'start') {
      if (pending.length < delimiter.length + CRLF.length) return false;
      // Browsers send nothing before the first boundary; a line end is let through.
      const at = startsAt(0) ? 0 : CRLF.length;
      if (!startsAt(at)) form.invalid = true;
      else take(at + delimiter.length);
      state = 'after';
    } else if (state === 'after') {
      if (pending.length < 2) return false;
      const next = pending.toString('latin1', 0, 2);
      if (next === '--') state = 'done';
      else if (next === '\r\n') state = 'headers';
      else form.invalid = true;
      take(2);
    } else if (state === 'headers') {
      const at = pending.indexOf(HEADERS_END);
      if (at < 0) {
        if (pending.length > MAX_HEADERS) form.invalid = true;
        return false;
      }
      const headers = headersOf(pending.toString('utf8', 0, at));
      if (!headers) form.invalid = true;
      else part = form.part(headers);
      take(at + HEADERS_END.length);
      state = 'body';
    } else if (state === 'body') {
      const at = pending.indexOf(delimiter);
      // What could still be the start of the boundary waits for the next bytes.
      const sure = at < 0 ? Math.max(0, pending.length - delimiter.length + 1) : at;
      part?.data(pending.subarray(0, sure));
      take(sure);
      if (at < 0) return false;
      part?.end();
      part = undefined;
      take(delimiter.length);
      state = 'after';
    } else {
      take(pending.length);
      return false;
    }
    return true;
  };

  return {
    push(chunk: Buffer): void {
      if (form.invalid) return;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      while (!form.invalid && step());
    },
    end(): void {
      if (state !== 'done') form.invalid = true;
    },
  };
}

const boundaryOf = (contentType: string): string | undefined => {
  const found = /;\s*boundary=(?:"([^"]{1,200})"|([^\s;]{1,200}))/i.exec(contentType);
  return found?.[1] ?? found?.[2];
};

// Reads the whole of `body` as it arrives, within `max` bytes. What is thrown (a request that was
// cut, one over the limit) leaves nothing on disk.
export async function receiveForm(
  request: Request,
  body: ReadableStream<Uint8Array>,
  dataDir: string,
  max: number,
  tooLarge: () => never,
): Promise<ReceivedForm> {
  if (Number(request.headers.get('content-length')) > max) tooLarge();
  const form = new Form(dataDir);
  const parts = reader(boundaryOf(request.headers.get('content-type') ?? ''), form);
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.byteLength;
      if (size > max) tooLarge();
      parts.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    }
    parts.end();
  } catch (error) {
    form.drop();
    throw error;
  }
  return form;
}

const forms = new WeakMap<Request, ReceivedForm>();

// The same request with no body left to read.
export const bodiless = (request: Request): Request =>
  new Request(request.url, {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
  });

// The request its routes get once its form was read.
export function withForm(request: Request, form: ReceivedForm): Request {
  const read = bodiless(request);
  forms.set(read, form);
  return read;
}

export const formOf = (request: Request): ReceivedForm | undefined => forms.get(request);
