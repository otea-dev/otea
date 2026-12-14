// The landing page links to two headings of the docs (src/page.ts `links`). A heading's anchor is its text, so each
// language has its own: the link must land on the heading in the page of its own language, whether that page is a
// Spanish twin or the English file. Renaming a heading without the link fails here, before the built-site check.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { links } from '../src/page.ts';
import { repoRoot, sourceOf } from './docs-source.mjs';
import { anchorsOf } from './translations.mjs';

test('the landing links to headings that exist in the docs of their own language', () => {
  for (const lang of ['es', 'en']) {
    for (const make of [links.leaves, links.limits]) {
      const href = make(lang);
      const [, slug, frag] = /\/docs\/([^/]+)\/#(.+)$/.exec(href);
      const { file } = sourceOf(slug, lang);
      const anchors = anchorsOf(readFileSync(resolve(repoRoot, file), 'utf8'));
      assert.ok(anchors.has(decodeURIComponent(frag)), `${href} has no heading in ${file}`);
    }
  }
});
