// The Spanish twins of the docs stay honest: what makes a twin fail (structure and anchors, always), what only
// warns (the English changed after the twin was made), and what the stamp does. Small fixtures, never the repo's docs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildPages, englishOnlySlugs, pageSlugs, sidebar, sidebarSlugs } from './docs-source.mjs';
import {
  checkAnchors,
  compareStructure,
  fingerprint,
  run,
  stampOf,
  stampText,
  twinsOf,
} from './translations.mjs';

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'otea-twins-'));
  dirs.push(root);
  mkdirSync(join(root, 'docs/images'), { recursive: true });
  const gif = Buffer.from('GIF89a\x02\0\x01\0', 'latin1');
  for (const name of ['x-light.gif', 'x-dark.gif'])
    writeFileSync(join(root, 'docs/images', name), gif);
  // every page the sidebar names has a file; the ones a test does not care about are one line
  for (const slug of pageSlugs) {
    if (!files[`${slug}.md`]) writeFileSync(join(root, 'docs', `${slug}.md`), `# ${slug}\n`);
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'docs', name), text);
  return root;
}
const quiet = () => {
  const lines = { log: [], error: [] };
  return {
    log: (s) => lines.log.push(s),
    error: (s) => lines.error.push(s),
    lines,
  };
};

const startEn =
  '# Getting started\n\nText.\n\n## Docs\n\n- [Boards](boards.md): templates.\n- [Development](development.md): tests.\n';
const startEs =
  '# Inicio rápido\n\nTexto.\n\n## Más información\n\n- [Tableros](boards.md): plantillas.\n- [Desarrollo](development.md): pruebas.\n';
const boardsEn = `# Boards

Intro with a [link](mcp.md) and [another](getting-started.md#docs).

## Templates

\`\`\`sh
# install it
otea init   # then this
otea board add "a # b"
\`\`\`

| Name | Kind |
| ---- | ---- |
| a | b |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/x-dark.gif">
  <img src="images/x-light.gif" alt="X">
</picture>

## Archive

Text [back](#templates).
`;
const boardsEs = `# Tableros

Intro con un [enlace](mcp.md) y [otro](getting-started.md#más-información).

## Plantillas

\`\`\`sh
# instálalo
otea init   # luego esto
otea board add "a # b"
\`\`\`

| Nombre | Tipo |
| ------ | ---- |
| a | b |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/x-dark.gif">
  <img src="images/x-light.gif" alt="X">
</picture>

## Archivar

Texto [volver](#plantillas).
`;

test('a faithful translation passes: other words, other comments, same headings, code, table, images and links', () => {
  assert.deepEqual(compareStructure(boardsEn, boardsEs), []);
});

test('a twin that loses something names it', () => {
  const broken = (from, to) => compareStructure(boardsEn, boardsEs.replace(from, to));
  assert.match(broken('## Archivar', '### Archivar').join(), /headings: .*from heading 3/);
  assert.match(
    broken('otea init', 'otea start').join(),
    /code block 1 \(sh\).*«otea init».*«otea start»/,
  );
  assert.match(broken('"a # b"', '"a"').join(), /code block 1/);
  assert.match(
    broken('| Nombre | Tipo |\n| ------ | ---- |', '| Nombre |\n| ------ |').join(),
    /tables/,
  );
  assert.match(
    broken('x-light.gif', 'y.gif').join(),
    /images: the twin lacks «images\/x-light.gif»/,
  );
  assert.match(broken('(mcp.md)', '(boards.md)').join(), /links: the twin lacks «mcp.md»/);
  assert.match(broken('(mcp.md)', '(mcp.es.md)').join(), /names a twin/);
});

test('the fingerprint says which sections changed, and a stamp makes the twin current', () => {
  const root = fixture({
    'getting-started.md': startEn,
    'getting-started.es.md': startEs,
    'boards.md': boardsEn,
    'boards.es.md': boardsEs,
    'development.md': '# Development\n\nText.\n',
  });
  assert.equal(twinsOf(root).find((t) => t.slug === 'boards').state, 'unstamped');
  assert.equal(run(['--stamp-all'], root, quiet()), 0);
  const twin = readFileSync(join(root, 'docs', 'boards.es.md'), 'utf8');
  assert.match(twin, /^<!-- otea-es source=[0-9a-f]{12} sections=[0-9a-f,]+ -->\n# Tableros/);
  assert.deepEqual(stampOf(twin), fingerprint(boardsEn));
  assert.ok(twinsOf(root).every((t) => t.state === 'ok'));

  // The English changes in one section: that heading is named, the other is not.
  writeFileSync(join(root, 'docs', 'boards.md'), boardsEn.replace('Text [back]', 'Changed [back]'));
  const [late] = twinsOf(root).filter((t) => t.state !== 'ok');
  assert.equal(late.slug, 'boards');
  assert.equal(late.state, 'stale');
  assert.deepEqual(late.changed, ['Archive']);

  // Stamping again, after the translation was updated, makes it current.
  writeFileSync(
    join(root, 'docs', 'boards.es.md'),
    twin.replace('Texto [volver]', 'Cambiado [volver]'),
  );
  assert.equal(run(['--stamp', 'boards'], root, quiet()), 0);
  assert.ok(twinsOf(root).every((t) => t.state === 'ok'));
});

test('stale warns and the strict run (the release) fails; a twin that claims to be current and is not fails always', () => {
  const root = fixture({
    'getting-started.md': startEn,
    'getting-started.es.md': startEs,
    'boards.md': boardsEn,
    'boards.es.md': boardsEs,
    'development.md': '# Development\n',
  });
  run(['--stamp-all'], root, quiet());
  writeFileSync(join(root, 'docs', 'boards.md'), boardsEn.replace('Text [back]', 'Changed [back]'));

  const plain = quiet();
  assert.equal(run([], root, plain), 0);
  assert.match(
    plain.lines.log.join('\n'),
    /stale: docs\/boards.es.md \(changed or new: «Archive»\)/,
  );

  const gh = quiet();
  assert.equal(run(['--github'], root, gh), 0);
  assert.match(
    gh.lines.log[0],
    /^::warning file=docs\/boards.md,title=.*docs\/boards.es.md: changed or new: «Archive»/,
  );
  assert.match(gh.lines.log[0], /--stamp boards/);

  const strict = quiet();
  assert.equal(run(['--strict', '--github'], root, strict), 1);
  assert.match(strict.lines.log[0], /^::error file=docs\/boards.md/);

  // A new heading and code block in the English: the twin is behind, and what it lacks is part of being behind. It
  // warns (and says what it lacks), and only the release run fails.
  const newer = `${boardsEn}\n## New\n\n\`\`\`sh\nls\n\`\`\`\n`;
  writeFileSync(join(root, 'docs', 'boards.md'), newer);
  const behind = quiet();
  assert.equal(run(['--github'], root, behind), 0);
  assert.match(behind.lines.log[0], /^::warning .*headings: the source has 4, the twin 3/);
  assert.equal(run(['--strict'], root, quiet()), 1);
  // and the stamp refuses to certify it
  const refused = quiet();
  assert.equal(run(['--stamp', 'boards'], root, refused), 1);
  assert.match(refused.lines.error.join('\n'), /not stamped/);

  // A twin whose fingerprint is current claims to follow its source: what it lacks fails, always.
  const twinPath = join(root, 'docs', 'boards.es.md');
  writeFileSync(twinPath, `${stampText(fingerprint(newer))}\n${boardsEs}`);
  const lying = quiet();
  assert.equal(run([], root, lying), 1);
  assert.match(lying.lines.error.join('\n'), /headings: the source has 4, the twin 3/);
});

test('a broken anchor fails only when the Spanish page broke it; an English rename never fails a Spanish page', () => {
  const files = {
    'getting-started.md': startEn,
    'getting-started.es.md': startEs,
    'boards.md': `${boardsEn}\nSee [dev](development.md#setup).\n`,
    'boards.es.md': `${boardsEs}\nVer [dev](development.md#setup).\n`,
    'development.md': '# Development\n\n## Setup\n',
  };
  const root = fixture(files);
  run(['--stamp-all'], root, quiet());
  assert.equal(run([], root, quiet()), 0);
  const twin = join(root, 'docs', 'boards.es.md');
  const stamped = readFileSync(twin, 'utf8');

  // current twin, its own link to a Spanish heading that is not there: fails
  writeFileSync(twin, stamped.replace('(#plantillas)', '(#nada)'));
  assert.equal(run([], root, quiet()), 1);

  // the English renames a heading of an English-only page and fixes its own link: the Spanish link into it has no
  // target now, but that is the English change's doing: the twin is behind, it warns, and only the release fails
  writeFileSync(twin, stamped);
  assert.equal(run([], root, quiet()), 0);
  writeFileSync(join(root, 'docs', 'development.md'), '# Development\n\n## Install\n');
  writeFileSync(
    join(root, 'docs', 'boards.md'),
    files['boards.md'].replace('development.md#setup', 'development.md#install'),
  );
  const out = quiet();
  assert.equal(run([], root, out), 0);
  assert.match(out.lines.log.join('\n'), /stale: docs\/boards.es.md .*#setup/);
  assert.equal(run(['--strict'], root, quiet()), 1);

  // the English page that renamed it and forgot its own link still fails: that is the English page's own break
  writeFileSync(join(root, 'docs', 'boards.md'), files['boards.md']);
  assert.equal(run([], root, quiet()), 1);
});

test('an anchor must exist in the same language: the twin names its own headings', () => {
  const root = fixture({
    'getting-started.md': startEn,
    'getting-started.es.md': startEs,
    'boards.md': boardsEn,
    'boards.es.md': boardsEs.replace('#más-información', '#docs'),
    'development.md': '# Development\n\n## Setup\n\n[x](boards.md#templates) [y](#nope)\n',
  });
  const problems = checkAnchors(root);
  // the Spanish twin links the English slug «docs»; the Spanish first page has «más-información»
  assert.deepEqual(
    problems.sort(),
    [
      'docs/boards.es.md: the link getting-started.md#docs has no #docs in docs/getting-started.es.md',
      // the English-only page is read in English for both languages, and boards.md#templates is Spanish «plantillas» in es
      'docs/development.md: the link #nope has no #nope in docs/development.md',
      'docs/development.md: the link boards.md#templates has no #templates in docs/boards.es.md',
    ].sort(),
  );
});

test('the Spanish page of any page is its twin: title, links, edit link, and no fingerprint in the text', () => {
  const root = fixture({
    'getting-started.md': startEn,
    'getting-started.es.md': startEs,
    'boards.md': boardsEn,
    'boards.es.md': boardsEs,
    'development.md': '# Development\n\nSee [boards](boards.md#archive).\n',
  });
  run(['--stamp-all'], root, quiet());
  const pages = buildPages(root);
  const es = pages.es.get('boards.md');
  assert.match(es, /^---\ntitle: "Tableros"/);
  assert.match(
    es,
    /editUrl: "https:\/\/github.com\/otea-dev\/otea\/edit\/main\/docs\/boards.es.md"/,
  );
  assert.doesNotMatch(es, /untranslated|otea-es/);
  assert.match(
    es,
    /\[enlace\]\(\/docs\/mcp\/\)|\[otro\]\(\/docs\/getting-started\/#más-información\)/,
  );
  assert.match(pages.en.get('boards.md'), /^---\ntitle: "Boards"/);
  // a page with no twin stays English, marked, and its links stay in the reader's language
  assert.match(pages.es.get('development.md'), /untranslated: true/);
  assert.match(pages.es.get('development.md'), /\]\(\/docs\/boards\/#archive\)/);
  assert.ok(englishOnlySlugs(root).includes('development'));
  assert.ok(!englishOnlySlugs(root).includes('boards'));
  // the Spanish list says so before the page is entered; the English list does not
  const index = pages.es.get('index.md');
  assert.match(
    index,
    /<a href="\/docs\/development\/" hreflang="en">Desarrollo<\/a> <span class="en-badge">en inglés<\/span>/,
  );
  assert.match(index, /\[Tableros\]\(\/docs\/boards\/\)/);
  assert.doesNotMatch(pages.en.get('index.md'), /en-badge|hreflang/);
});

test('a link to docs/otea-product-definition.md goes to GitHub, and the draft is no page of the site', () => {
  const root = fixture({
    'getting-started.md': `${startEn}- [Product definition](otea-product-definition.md): draft.\n`,
    'getting-started.es.md': `${startEs}- [Definición](otea-product-definition.md): borrador.\n`,
    'otea-product-definition.md': '# Product definition\n\nv1 draft.\n',
    'boards.md': '# Boards\n\nSee [the draft](otea-product-definition.md).\n',
    'development.md': '# Development\n',
  });
  assert.ok(!sidebarSlugs(sidebar(root)).includes('docs/otea-product-definition'));
  for (const lang of ['es', 'en']) {
    const pages = buildPages(root)[lang];
    assert.ok(!pages.has('otea-product-definition.md'));
    assert.doesNotMatch(pages.get('index.md'), /product-definition/);
  }
  assert.match(
    buildPages(root).en.get('boards.md'),
    /\]\(https:\/\/github.com\/otea-dev\/otea\/blob\/main\/docs\/otea-product-definition.md\)/,
  );
  // its old routes go to the docs' first page, in each language (public/_redirects)
  const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => l.trim().split(/\s+/))
    // (the site's other redirects, the old demos' addresses, are not about the docs)
    .filter(([from]) => from.includes('/docs/'));
  assert.deepEqual(redirects.map(([from]) => from).sort(), [
    '/docs/otea-product-definition',
    '/docs/otea-product-definition/',
    '/en/docs/otea-product-definition',
    '/en/docs/otea-product-definition/',
  ]);
  for (const [from, to, status] of redirects) {
    assert.equal(status, '301');
    assert.equal(to, `${from.startsWith('/en/') ? '/en' : ''}/docs/getting-started/`);
  }
});
