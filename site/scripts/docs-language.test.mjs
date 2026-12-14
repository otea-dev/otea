// What a reader is told about language on a built site: the Spanish sidebar marks the pages with no twin, the English pages
// speak English in their code blocks, and an internal draft is no page.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkLanguage, expectedSlugs } from './check-docs.mjs';
import { englishOnlySlugs, pageSlugs } from './docs-source.mjs';
import { englishFrames, inEnglish } from './english-frames.mjs';

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const dist = () => {
  const d = mkdtempSync(join(tmpdir(), 'otea-lang-'));
  dirs.push(d);
  return d;
};
const put = (root, path, text) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
// A docs folder of one-line pages where only `boards` has a Spanish twin.
const repo = () => {
  const root = dist();
  for (const slug of pageSlugs) put(root, `docs/${slug}.md`, `# ${slug}\n`);
  put(root, 'docs/boards.es.md', '# Tableros\n');
  return root;
};
const sidebar = (root, marked) =>
  `<nav class="sidebar">${expectedSlugs(root)
    .map((s) => `<a href="/docs/${s}/"${marked.includes(s) ? ' hreflang="en"' : ''}>x</a>`)
    .join('')}</nav>`;

test('the Spanish sidebar must mark exactly the pages that have no twin', () => {
  const root = repo();
  const built = dist();
  const only = englishOnlySlugs(root);
  assert.ok(only.includes('development') && !only.includes('boards'));
  put(built, 'docs/index.html', sidebar(root, only));
  assert.deepEqual(checkLanguage(built, { root }), []);
  put(
    built,
    'docs/index.html',
    sidebar(
      root,
      only.filter((s) => s !== 'development'),
    ),
  );
  assert.deepEqual(checkLanguage(built, { root }), [
    '/docs/: the sidebar does not say development is in English',
  ]);
  put(built, 'docs/index.html', sidebar(root, [...only, 'boards']));
  assert.deepEqual(checkLanguage(built, { root }), [
    '/docs/: the sidebar says boards is in English, and it has a twin',
  ]);
});

test('an English page with the code blocks in Spanish fails, and the build step fixes it', () => {
  const root = dist();
  const page =
    '<button title="Copiar al portapapeles" data-copied="¡Copiado!"></button><span class="sr-only">Ventana de terminal</span>';
  put(root, 'en/docs/desk/index.html', page);
  put(root, 'docs/desk/index.html', page);
  assert.ok(checkLanguage(root).some((p) => /en[\\/]docs[\\/]desk.*in Spanish/.test(p)));
  assert.equal(englishFrames(root), 1);
  assert.deepEqual(
    checkLanguage(root).filter((p) => /in Spanish/.test(p)),
    [],
  );
  assert.equal(
    readFileSync(join(root, 'en/docs/desk/index.html'), 'utf8'),
    '<button title="Copy to clipboard" data-copied="Copied!"></button><span class="sr-only">Terminal window</span>',
  );
  // the Spanish page keeps its own words
  assert.match(readFileSync(join(root, 'docs/desk/index.html'), 'utf8'), /Copiar al portapapeles/);
  assert.equal(inEnglish('<p>Ventana</p>'), '<p>Ventana</p>');
});

test('a built draft page fails', () => {
  const root = dist();
  put(root, 'en/docs/otea-product-definition/index.html', '');
  assert.deepEqual(
    checkLanguage(root).filter((p) => /otea-product-definition/.test(p)),
    ['/en/docs/otea-product-definition/ is built, and it is no page of the site'],
  );
});
