// The Cloudflare Web Analytics beacon (src/analytics.ts): the pages people read carry it once, the demo frames the landing
// embeds do not (a visit would count twice), and the CSP of public/_headers lets it load and report. Reads the build, so it
// runs after `npm run build` (CI does); without a build it says so and skips.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const built = existsSync(join(dist, 'index.html'));
const skip = built ? false : 'no build in dist/: run `npm run build` first';
const walk = (dir) =>
  readdirSync(dir).flatMap((n) =>
    statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)],
  );
const beacons = (file) =>
  readFileSync(file, 'utf8').match(
    /<script\b[^>]*static\.cloudflareinsights\.com\/beacon\.min\.js[^>]*>/g,
  ) ?? [];

test('every page people read carries the beacon once, and no demo frame does', { skip }, () => {
  const pages = walk(dist).filter((f) => f.endsWith('.html'));
  const frames = pages.filter((f) => /[\\/]scene[\\/]/.test(f));
  const read = pages.filter((f) => !frames.includes(f));
  assert.ok(frames.length > 0 && read.length > 0);
  for (const file of read)
    assert.equal(beacons(file).length, 1, `${file.slice(dist.length)}: beacons`);
  for (const file of frames)
    assert.equal(beacons(file).length, 0, `${file.slice(dist.length)} is a demo frame`);
});

test('the CSP lets the beacon load and report, and nothing else out', { skip }, () => {
  const csp = readFileSync(join(dist, '_headers'), 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith('Content-Security-Policy:'));
  const directive = (name) =>
    csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith(`${name} `))
      .split(/\s+/)
      .slice(1);
  assert.deepEqual(
    directive('script-src').filter((s) => s.startsWith('https:')),
    ['https://static.cloudflareinsights.com'],
  );
  assert.deepEqual(
    directive('connect-src').filter((s) => s.startsWith('https:')),
    ['https://cloudflareinsights.com'],
  );
});
