import { readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Context } from 'hono';
import { RejectedRequest } from './errors.ts';

// A picture of the project that the assistant named in its answer. The path comes from an agent's
// words, so it is followed to what it really is and served only when that is a picture inside the
// project's folder.

const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

// An SVG is a document: nothing in it may run or load.
const SVG_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

// The picture's real path, or none when it is not one to serve.
export function pictureAt(root: string, path: string): { real: string; type: string } | undefined {
  // A network path is never touched: opening it would tell another computer who is asking.
  if (path === '' || /^[\\/]{2}/.test(path)) return undefined;
  try {
    const home = realpathSync.native(root);
    const real = realpathSync.native(resolve(root, path));
    const within = relative(home, real);
    if (within === '' || isAbsolute(within) || within.split(sep)[0] === '..') return undefined;
    const parts = within.toLowerCase().split(sep);
    // Otea's and git's own files are not the project's pictures; .otea/tmp is where agents draft.
    if (parts.includes('.git')) return undefined;
    if (parts.some((part, at) => part === '.otea' && !(at === 0 && parts[1] === 'tmp')))
      return undefined;
    const type = TYPES[extname(real).toLowerCase()];
    const stat = statSync(real);
    if (type === undefined || !stat.isFile() || stat.size > MAX_PICTURE_BYTES) return undefined;
    return { real, type };
  } catch {
    return undefined;
  }
}

export function servePicture(c: Context, root: string, path: string): Response {
  const picture = pictureAt(root, path);
  if (picture === undefined) throw new RejectedRequest(404, 'not_found', 'No such picture');
  return c.body(new Uint8Array(readFileSync(picture.real)), 200, {
    'content-type': picture.type,
    'content-disposition': 'inline',
    'x-content-type-options': 'nosniff',
    'content-security-policy': picture.type === 'image/svg+xml' ? SVG_POLICY : 'sandbox',
    'cache-control': 'private, no-cache',
  });
}
