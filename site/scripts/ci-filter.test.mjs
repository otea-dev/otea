// The CI's `site` job runs when a change touches what the site is made of. Some of that is the app's: this
// follows the relative paths the site's own files name, and theirs in turn, and asks that every file they
// reach outside site/ is one the job's filter covers.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SEAMS } from './diagram-seams.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const inRepo = (file) => relative(repo, file).replaceAll('\\', '/');

// Not read by the build or the CI: the tools a person runs to take captures, over a real desk.
const TOOLS = /^site\/scripts\/(capture-.*|throwaway-desk)\.mjs$/;
const CODE = /\.(astro|css|mjs|js|ts|tsx)$/;

function own(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return own(path);
    return CODE.test(entry.name) && !TOOLS.test(inRepo(path)) ? [path] : [];
  });
}

// The files a file names by a relative path; a type alone is not read by the build.
function named(file) {
  const text = readFileSync(file, 'utf8').replace(/^\s*(import|export) type [^;]*;/gm, '');
  return [...text.matchAll(/['"](\.\.?\/[^'"\n?]+)(?:\?[^'"\n]*)?['"]/g)]
    .map(([, path]) => resolve(dirname(file), path))
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
}

test('the CI runs the site job for every file of the app the site reads', () => {
  const ci = readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8');
  const filter = new RegExp(/grep -qE '(\^\(site\/[^']*)' changed\.txt/.exec(ci)[1]);

  const queue = [
    join(repo, 'site/astro.config.mjs'),
    ...['src', 'scripts', 'e2e'].flatMap((dir) => own(join(repo, 'site', dir))),
  ];
  const seen = new Set(queue);
  const outside = new Set();
  for (const file of queue) {
    for (const path of named(file)) {
      const name = inRepo(path);
      // the build puts the site's own module in the place of these (scripts/diagram-seams.mjs)
      if (seen.has(path) || name in SEAMS) continue;
      seen.add(path);
      if (!name.startsWith('site/')) outside.add(name);
      if (CODE.test(path)) queue.push(path);
    }
  }

  // it reads the app at all: the walk has not gone blind
  assert.ok(outside.has('ui/src/diagram-live/DiagramCanvas.tsx'));
  assert.deepEqual(
    [...outside].filter((name) => !filter.test(name)).sort(),
    [],
    'add them to the `site` filter in .github/workflows/ci.yml',
  );
});
