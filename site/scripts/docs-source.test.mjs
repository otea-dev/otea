// The docs of the site are the repo's own files, converted. These tests keep what a reader would notice:
// every page is in the sidebar, the links go where they say, and the site never says Otea is sealed.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkSidebar, expectedSlugs } from './check-docs.mjs';
import {
  buildPages,
  convert,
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
// The repo's docs and READMEs, copied where a test may change them.
function fixtureRoot() {
  const root = tmp();
  cpSync(join(repoRoot, 'docs'), join(root, 'docs'), { recursive: true });
  for (const f of ['README.md', 'README.es.md']) cpSync(join(repoRoot, f), join(root, f));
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
    assert.match(pages.get('index.md'), /\[A new page\]\(.*\/docs\/new-page\/\)/);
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
    ['/docs/', 'topics'],
    ['/en/docs/', null],
  ]) {
    mkdirSync(join(dist, base), { recursive: true });
    writeFileSync(join(dist, base, 'index.html'), nav(left).replaceAll('@/', base));
    for (const s of slugs) {
      mkdirSync(join(dist, base, s), { recursive: true });
      writeFileSync(join(dist, base, s, 'index.html'), '');
    }
  }
  assert.deepEqual(checkSidebar(dist), ['/docs/: the sidebar does not link /docs/topics/']);
});

test('relative links go to the site, or to GitHub when the site has no page for the file', () => {
  const md = [
    '[a](mcp.md#tools) [b](../README.md#install) [c](../SECURITY.md) [d](#here)',
    '[e](https://x.org/a.md) `[g](mcp.md)`',
    '```',
    '[h](mcp.md)',
    '```',
  ].join('\n');
  const lines = convert(md, 'docs/boards.md', 'en').body.split('\n');
  assert.equal(
    lines[0],
    '[a](/en/docs/mcp/#tools) [b](/en/docs/getting-started/#install) ' +
      '[c](https://github.com/otea-dev/otea/blob/main/SECURITY.md) [d](#here)',
  );
  assert.equal(lines[1], '[e](https://x.org/a.md) `[g](mcp.md)`');
  assert.equal(lines[3], '[h](mcp.md)');
  // An English doc shown in Spanish links to the Spanish routes, so the reader stays in Spanish.
  const copy = convert('[m](mcp.md) [r](../README.md#install)', 'docs/boards.md', 'es', 'en').body;
  assert.equal(copy.trim(), '[m](/docs/mcp/) [r](/docs/getting-started/#instalar)');
});

test('a link to a section the two READMEs do not pair goes to the top of the page, and the build goes on', () => {
  const root = fixtureRoot();
  const es = join(root, 'README.es.md');
  writeFileSync(es, `${readFileSync(es, 'utf8')}\n## Una sección más\n\nTexto.\n`);
  const { body } = convert('[r](../README.md#install)', 'docs/boards.md', 'es', 'en', root);
  assert.equal(body.trim(), '[r](/docs/getting-started/)');
  assert.doesNotThrow(() => buildPages(root));
});

test('a <picture> becomes the image of each theme, from the repo', () => {
  const picture =
    '<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="images/a-dark.gif">\n' +
    '  <img src="images/a-light.gif" alt="A thing" width="300">\n</picture>';
  const { body } = convert(picture, 'docs/boards.md', 'en');
  assert.match(body, /class="only-light" src="\/docs-images\/a-light\.gif" alt="A thing"/);
  assert.match(body, /class="only-dark" src="\/docs-images\/a-dark\.gif" alt="A thing"/);
});

test("the first heading is the page's title and the README's logo block goes", () => {
  assert.deepEqual(convert('# Boards\n\n## A\n', 'docs/boards.md', 'en'), {
    title: 'Boards',
    body: '## A\n',
  });
  const readme = '<h1 align="center">\n<a href="x"><img src="y"></a>\n</h1>\n\n**Text.**\n';
  assert.deepEqual(convert(readme, 'README.md', 'en'), { title: null, body: '**Text.**\n' });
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
