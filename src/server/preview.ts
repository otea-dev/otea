import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { Context } from 'hono';
import { evidenceToServe } from '../app/evidence.ts';
import { previewFor, remakePreviews, storedAttributes } from '../app/facts.ts';
import type { Project } from '../app/project.ts';
import { decodeText } from '../core/diff.ts';
import { type Parsed, pageOfDiff, parsedDiff } from '../core/diff-index.ts';
import { OteaError } from '../core/errors.ts';
import { factsKindOf, MAX_PAGES } from '../core/facts.ts';
import { InvalidQuery } from './errors.ts';

// What the desk and the phone draw small: a file's preview, and a diff in the parsed form. Both are made
// from the stored bytes, so both are cached by the browser under an etag that names the project and the
// bytes (the evidence route's rule: the URL names a number another project may reuse).

const TYPES = { webp: 'image/webp', png: 'image/png' } as const;

function matches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header.split(',').some((tag) => {
    const trimmed = tag.trim();
    return trimmed === '*' || trimmed.replace(/^W\//, '') === etag;
  });
}

// A whole number the query holds, from `least` up, or undefined when it says nothing.
function numberOf(
  name: string,
  value: string | undefined,
  least: number,
  most: number,
): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || parsed < least || parsed > most) {
    throw new InvalidQuery(`${name} must be a whole number from ${least} to ${most}`);
  }
  return parsed;
}

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': 'sandbox',
  'cache-control': 'private, no-cache',
};

// GET /evidence/:id/preview?w=&frame=&page=: the picture made of a file at attach: the smallest width made
// that is at least `w`, a frame of a GIF, a page of a PDF. 404 when none was made (a file of no picture,
// a computer without the tool, a facts row still to make): the page shows the file itself.
export function servePreview(c: Context, project: Project, id: string): Response {
  const { evidence } = evidenceToServe(project, id);
  const query = c.req.query();
  const width = numberOf('w', query.w, 1, 100_000);
  const frame = numberOf('frame', query.frame, 1, 100_000);
  const page = numberOf('page', query.page, 1, MAX_PAGES);
  if (frame !== undefined && page !== undefined) {
    throw new InvalidQuery('ask for a frame or a page, not both');
  }
  // Cleared to save space: asked for again, they are made again (the page shows the file meanwhile).
  remakePreviews(project, evidence);
  const found = previewFor(
    project,
    evidence.sha256,
    factsKindOf(evidence.kind, evidence.filename),
    {
      ...(width === undefined ? {} : { width }),
      ...(frame === undefined ? {} : { frame }),
      ...(page === undefined ? {} : { page }),
    },
  );
  if (!found) throw new OteaError('not_found', `No preview of evidence "${id}" was made`);
  // The file made, by its name, size and time: one made again later is another picture to a browser.
  const made = statSync(found.path);
  const name = found.path.split(/[\\/]/).at(-1);
  const etag = `"${project.identity.id}:${evidence.sha256}:${name}:${made.size}-${Math.round(made.mtimeMs)}"`;
  const headers = { ...HEADERS, 'content-type': TYPES[found.type], etag };
  if (matches(c.req.header('if-none-match'), etag)) return c.body(null, 304, headers);
  const body = Readable.toWeb(createReadStream(found.path)) as ReadableStream<Uint8Array>;
  return c.body(body, 200, headers);
}

// A diff, parsed once and kept for the next page of it: the last few. The key says whose attributes
// decided of its files, so the next page is not decided again, nor with another's.
const KEPT = 3;
const parsedCache = new Map<string, Parsed>();

function parsedOf(key: string, read: () => string): Parsed {
  const kept = parsedCache.get(key);
  if (kept) {
    parsedCache.delete(key);
    parsedCache.set(key, kept);
    return kept;
  }
  const parsed = parsedDiff(read());
  parsedCache.set(key, parsed);
  for (const oldest of parsedCache.keys()) {
    if (parsedCache.size <= KEPT) break;
    parsedCache.delete(oldest);
  }
  return parsed;
}

const PAGE = 20;
const INDEX = 500;

// GET /evidence/:id/file?format=json&from=&limit=&hunks=: a diff in the parsed form, a page of its files
// (each with its hunks, or `hunks=0` for the index of the whole diff), with `generated` decided by the
// repository's .gitattributes and then by the name.
export function serveDiffJson(c: Context, project: Project, id: string): Response {
  const { evidence, path } = evidenceToServe(project, id);
  if (evidence.kind !== 'diff') {
    throw new InvalidQuery(`Evidence "${id}" is not a diff, so it has no parsed form`);
  }
  const query = c.req.query();
  const hunks = query.hunks !== '0';
  const from = numberOf('from', query.from, 0, 10_000_000) ?? 0;
  const limit = numberOf('limit', query.limit, 1, hunks ? 200 : 5000) ?? (hunks ? PAGE : INDEX);
  const attributes = storedAttributes(project, evidence.sha256);
  const parsed = parsedOf(
    `${project.identity.id}:${evidence.sha256}:${attributes ? 'attributes' : 'names'}`,
    () => decodeText(readFileSync(path)),
  );
  const body = pageOfDiff(parsed, attributes, { from, limit, hunks });
  const json = JSON.stringify(body);
  const etag = `"${project.identity.id}:${evidence.sha256}:json:${createHash('sha1').update(json).digest('hex').slice(0, 16)}"`;
  const headers = { ...HEADERS, 'content-type': 'application/json; charset=utf-8', etag };
  if (matches(c.req.header('if-none-match'), etag)) return c.body(null, 304, headers);
  return c.body(json, 200, headers);
}
