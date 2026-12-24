// The docs of the site are the repo's own files, converted. These tests keep what a reader would notice:
// every page is in the sidebar, the links go where they say, and the site never says Otea is sealed.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkSidebar, expectedSlugs } from './check-docs.mjs';
import {
  buildPages,
  convert,
  described,
  forbidden,
  groups,
  repoRoot,
  sidebar,
  sidebarSlugs,
} from './docs-source.mjs';

const dirs = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'otea-site-docs-'));
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
// The repo's docs, copied where a test may change them.
function fixtureRoot() {
  const root = tmp();
  cpSync(join(repoRoot, 'docs'), join(root, 'docs'), { recursive: true });
  return root;
}

test('every docs/*.md is in the sidebar, and a new one goes to the last group instead of failing', () => {
  const named = ['docs', ...groups.flatMap((g) => g.pages).map((s) => `docs/${s}`)];
  assert.deepEqual(sidebarSlugs(sidebar()).sort(), named.sort());
  const root = fixtureRoot();
  writeFileSync(join(root, 'docs', 'new-page.md'), '# A new page\n\nText.\n');
  assert.ok(sidebarSlugs(sidebar(root)).includes('docs/new-page'));
  const last = sidebar(root).at(-1);
  assert.equal(last.items.at(-1).label, 'A new page');
  for (const lang of ['es', 'en']) {
    const pages = buildPages(root)[lang];
    assert.ok(pages.has('new-page.md'));
    // (in Spanish a page with no twin is listed as «en inglés», with its link marked hreflang="en")
    assert.match(pages.get('index.md'), /href="\/docs\/new-page\/"|\]\(\/en\/docs\/new-page\/\)/);
  }
});

test('a built docs index whose sidebar leaves a page out fails the check', () => {
  const dist = tmp();
  const slugs = expectedSlugs();
  const nav = (left) =>
    `<nav class="sidebar" aria-label="Main">${slugs
      .filter((s) => s !== left)
      .map((s) => `<a href="@/${s}/">x</a>`)
      .join('')}</nav><a href="@/boards/">in the body, not the sidebar</a>`;
  for (const [base, left] of [
    ['/docs/', 'relations'],
    ['/en/docs/', null],
  ]) {
    mkdirSync(join(dist, base), { recursive: true });
    writeFileSync(join(dist, base, 'index.html'), nav(left).replaceAll('@/', base));
    for (const s of slugs) {
      mkdirSync(join(dist, base, s), { recursive: true });
      writeFileSync(join(dist, base, s, 'index.html'), '');
    }
  }
  assert.deepEqual(checkSidebar(dist), ['/docs/: the sidebar does not link /docs/relations/']);
});

test('relative links go to the site, or to GitHub when the site has no page for the file', () => {
  const md = [
    '[a](mcp.md#tools) [b](getting-started.md) [c](../SECURITY.md) [d](#here)',
    '[e](https://x.org/a.md) `[g](mcp.md)`',
    '```',
    '[h](mcp.md)',
    '```',
  ].join('\n');
  const lines = convert(md, 'docs/boards.md', 'en').body.split('\n');
  assert.equal(
    lines[0],
    '[a](/en/docs/mcp/#tools) [b](/en/docs/getting-started/) ' +
      '[c](https://github.com/otea-dev/otea/blob/main/SECURITY.md) [d](#here)',
  );
  assert.equal(lines[1], '[e](https://x.org/a.md) `[g](mcp.md)`');
  assert.equal(lines[3], '[h](mcp.md)');
  // An English doc shown in Spanish links to the Spanish routes, so the reader stays in Spanish.
  const copy = convert('[m](mcp.md) [r](getting-started.md)', 'docs/boards.md', 'es').body;
  assert.equal(copy.trim(), '[m](/docs/mcp/) [r](/docs/getting-started/)');
});

test("the first page is made from each language's own file, and the sidebar names every page in that language", () => {
  const pages = buildPages();
  assert.match(pages.es.get('getting-started.md'), /^---\ntitle: "Inicio rápido"/);
  assert.match(pages.en.get('getting-started.md'), /^---\ntitle: "Getting started"/);
  assert.doesNotMatch(pages.es.get('getting-started.md'), /untranslated/);
  assert.match(pages.es.get('getting-started.md'), /## Empieza en 2 minutos/);
  assert.match(pages.en.get('getting-started.md'), /## Start in 2 minutes/);
  // The Spanish sidebar says «Seguridad y datos» (the label the first page's list gives), over the English page.
  assert.equal(
    sidebar()
      .flatMap((g) => g.items ?? [])
      .find((i) => i.slug === 'docs/security').translations.es,
    'Seguridad y datos',
  );
  // `development` stays English (docs/development.es.md does not exist): the Spanish page is the English text, marked.
  assert.match(pages.es.get('development.md'), /untranslated: true/);
});

test('a line of the list becomes a description a search result shows whole', () => {
  assert.equal(described('tests, `npm test` and more.'), 'Tests, npm test and more.');
  assert.equal(described('`otea serve` and its page.'), 'otea serve and its page.');
  assert.equal(described(`${'a thing, '.repeat(30)}and the end.`).at(-1), '.');
  for (const long of ['a thing, '.repeat(30), 'word '.repeat(50), `one, ${'word '.repeat(50)}`]) {
    const { length } = described(long);
    assert.ok(length > 80 && length <= 160, `${length}: ${long}`);
  }
});

test('a <picture> becomes the image of each theme, from the repo, with its size and fetched when it is near', () => {
  const picture =
    '<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="images/phone-review-dark.png">\n' +
    '  <img src="images/phone-review-light.png" alt="A thing" width="300">\n</picture>';
  const said = (body) => [
    ...body.matchAll(/<img class="only-(\w+)" src="([^"]+)" alt="A thing"([^>]*)>/g),
  ];
  // the picture is 780 x 1688; one before the first part is seen as the page opens
  for (const [before, rest] of [
    ['', ' width="300" height="649"'],
    ['## A part\n\n', ' width="300" height="649" loading="lazy"'],
  ]) {
    const { body } = convert(before + picture, 'docs/boards.md', 'en');
    assert.deepEqual(
      said(body).map(([, theme, src, more]) => [theme, src, more]),
      [
        ['light', '/docs-images/phone-review-light.png', rest],
        ['dark', '/docs-images/phone-review-dark.png', rest],
      ],
    );
  }
});

test("the first heading is the page's title, and is not repeated in its body", () => {
  assert.deepEqual(convert('# Boards\n\n## A\n', 'docs/boards.md', 'en'), {
    title: 'Boards',
    body: '## A\n',
  });
});

test('the build stops on a claim that nothing leaves the computer, and not on an item that never leaves a review', () => {
  for (const [lang, s] of [
    ['en', 'Nothing ever leaves your machine.'],
    ['en', 'Your data never leaves your computer.'],
    ['es', 'Nada nunca sale de tu equipo.'],
    ['es', 'Tus datos nunca salen de tu computadora.'],
  ]) {
    assert.match(s, forbidden);
    assert.throws(() => convert(`Text. ${s} More text.`, 'docs/x.md', lang), /not true/);
  }
  assert.doesNotThrow(() =>
    convert('An item that waits for the person never leaves it by a relay.', 'docs/x.md', 'en'),
  );
});
