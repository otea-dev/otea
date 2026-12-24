import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type DiskFile, wholeOf } from '../app/file-content.ts';
import { MAX_EVIDENCE_BYTES } from '../core/evidence.ts';
import { receiveForm, type UploadedFile } from './uploads.ts';

// The reader of forms says what the platform's own says (Request.formData), however the bytes are
// cut into pieces.

const dataDir = mkdtempSync(join(tmpdir(), 'otea-form-'));
afterAll(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 10 }));

const tooLarge = (): never => {
  throw new Error('too large');
};

async function read(bytes: Uint8Array, type: string, piece: number) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += piece) {
        controller.enqueue(bytes.slice(at, at + piece));
      }
      controller.close();
    },
  });
  const request = new Request('http://localhost/', { headers: { 'content-type': type } });
  return receiveForm(request, body, dataDir, 1 << 27, tooLarge);
}

const NAMES = ['text', 'file'];

describe('a form that arrives in pieces', () => {
  const boundary = 'XoteaX';
  const type = `multipart/form-data; boundary=${boundary}`;
  const file = (name: string, content: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${content}\r\n`;
  const text = (value: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="text"\r\n\r\n${value}\r\n`;
  const form = [
    text('{"a":"ñandú\r\ntwo lines"}'),
    file('café %22quoted%22.log', 'one'),
    file('empty.log', ''),
    // What looks like the start of the boundary, and is not it.
    file('near.log', `a\r\n--Xote\r\n-\r\n--XoteaY\r\n`),
    file('', 'nameless'),
    `--${boundary}--\r\n`,
  ].join('');
  const bytes = new TextEncoder().encode(form);

  it.each([1, 2, 3, 7, 31, 4096])('reads the same in pieces of %i bytes', async (piece) => {
    const platform = await new Response(bytes, { headers: { 'content-type': type } }).formData();
    const expected = await Promise.all(
      NAMES.flatMap((name) => platform.getAll(name)).map(async (value) =>
        typeof value === 'string' ? value : [value.name, value.size, await value.text()],
      ),
    );

    const got = await read(bytes, type, piece);

    expect(got.invalid).toBe(false);
    expect(
      NAMES.flatMap((name) => got.values(name)).map((value) =>
        typeof value === 'string'
          ? value
          : [value.name, value.size, wholeOf(value.content).toString('utf8')],
      ),
    ).toEqual(expected);
    got.drop();
  });

  it.each([
    ['cut before its last boundary', bytes.slice(0, bytes.length - 12), type],
    ['with another boundary', bytes, 'multipart/form-data; boundary=other'],
    ['with no boundary named', bytes, 'multipart/form-data'],
    ['that is no form', new TextEncoder().encode('just some words'), type],
  ])('%s is no form', async (_, given, contentType) => {
    await expect(
      new Response(given, { headers: { 'content-type': contentType } }).formData(),
    ).rejects.toThrow();

    const got = await read(given, contentType, 7);

    expect(got.invalid).toBe(true);
    got.drop();
  });
});

describe('what a form writes to disk', () => {
  const type = 'multipart/form-data; boundary=X';
  const head = (filename: string) =>
    `--X\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n\r\n`;
  const onDisk = () =>
    readdirSync(join(dataDir, 'incoming'), { recursive: true, withFileTypes: true }).filter(
      (each) => each.isFile(),
    );

  it('of a file over the limit stops at the limit', async () => {
    const size = MAX_EVIDENCE_BYTES + 2 * 1024 * 1024;
    const bytes = Buffer.concat([
      Buffer.from(head('huge.log')),
      Buffer.alloc(size, 97),
      Buffer.from('\r\n--X--\r\n'),
    ]);

    const got = await read(bytes, type, 1 << 20);
    const [file] = got.values('file') as [UploadedFile];

    expect(file.size).toBe(size);
    expect(statSync((file.content as DiskFile).path).size).toBe(MAX_EVIDENCE_BYTES);
    got.drop();
  });

  it('holds no more files than a send takes', async () => {
    const files = Array.from({ length: 12 }, (_, at) => `${head(`f${at}.log`)}ran\r\n`);

    const got = await read(new TextEncoder().encode(`${files.join('')}--X--\r\n`), type, 4096);

    expect(got.values('file')).toHaveLength(12);
    expect(onDisk()).toHaveLength(10);
    got.drop();
  });
});
