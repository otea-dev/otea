// A fingerprint of the app's UI source (ui/src, tests left out), so the captured screens say which UI they
// were taken from. The scenes play those screens with the app's own code; when the app's markup or
// styles move on and the capture does not, the scene would show a desk the app no longer draws. The
// capture writes this into each frames/<lang>.json and `npm test` compares it (handoff-frames.test.mjs).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UI_SRC = fileURLToPath(new URL('../../ui/src/', import.meta.url));

const isTest = (name) => /\.test\.[cm]?[jt]sx?$/.test(name);

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile() && !isTest(entry.name)) files.push(path);
  }
  return files;
}

// Names with forward slashes and contents with LF endings, so a checkout with CRLF (autocrlf on
// Windows) gives the same hash as one with LF.
export function uiSourceHash(root = UI_SRC) {
  const hash = createHash('sha256');
  const files = walk(root)
    .map((path) => relative(root, path).split(sep).join('/'))
    .sort();
  for (const name of files) {
    hash.update(`${name}\0`);
    hash.update(readFileSync(join(root, name), 'utf8').replace(/\r\n/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

// What a test or the capture says when the screens are older than the source.
export const STALE_MESSAGE =
  'The captured screens were taken from an older ui/src. Run `npm --prefix site run capture:handoff` ' +
  '(it needs a built UI: `npm run build:ui` at the repo root) and commit site/src/scenes/handoff/frames/.';
