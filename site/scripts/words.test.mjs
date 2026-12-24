// The words of the site's own pages, one file per language (src/words/): both say the same things. A key
// one has and the other lacks would show on one language's page only, or fail its build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const words = (lang) =>
  JSON.parse(readFileSync(new URL(`../src/words/${lang}.json`, import.meta.url), 'utf8'));
// every place a word stands, as a path
const places = (value, at = '') =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) => places(v, `${at}.${k}`))
    : [at];

test('the two languages have the same words, and none is empty', () => {
  const [es, en] = [words('es'), words('en')];
  assert.deepEqual(places(es).sort(), places(en).sort());
  const empty = (value) =>
    typeof value === 'object' ? Object.values(value).some(empty) : !String(value).trim();
  assert.ok(!empty(es) && !empty(en));
});
