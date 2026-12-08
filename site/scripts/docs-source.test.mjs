import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSidebar, expectedSlugs } from './check-docs.mjs';
import {
  buildPages,
  convert,
  forbidden,
  groups,
  pageSlugs,
  repoRoot,
  sidebar,
  sidebarSlugs,
} from './docs-source.mjs';

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'otea-site-docs-'));
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// --- every page of docs/ is in the sidebar ---------------------------------------------------

test('every docs/*.md and the README are in a sidebar group, once', () => {
  assert.deepEqual([...pageSlugs].sort(), [...expectedSlugs()].sort());
  assert.equal(new Set(pageSlugs).size, pageSlugs.length);
});

test("the sidebar config names a page's slug for each group page, and the docs index", () => {
  const slugs = sidebarSlugs(sidebar());
  assert.deepEqual(
    slugs.sort(),
    ['docs', ...groups.flatMap((g) => g.pages).map((s) => `docs/${s}`)].sort(),
  );
});

test('a docs/*.md that no group names stops the sync, naming the file', () => {
  const root = tmp();
  cpSync(join(repoRoot, 'docs'), join(root, 'docs'), { recursive: true });
  for (const f of ['README.md', 'README.es.md']) cpSync(join(repoRoot, f), join(root, f));
  writeFileSync(join(root, 'docs', 'new-page.md'), '# New page\n\nText.\n');
  assert.throws(() => buildPages(root), /docs\/new-page\.md is in no sidebar group/);
  rmSync(join(root, 'docs', 'new-page.md'));
  assert.doesNotThrow(() => buildPages(root));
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

// --- the conversion ----------------------------------------------------------------------------

test('relative links go to the site, or to GitHub when the site has no page for the file', () => {
  const md = [
    '[a](mcp.md#tools) [b](../README.md#install) [c](../SECURITY.md) [d](#here)',
    '[e](https://x.org/a.md) [f](../schemas/board.schema.json) `[g](mcp.md)`',
    '```',
    '[h](mcp.md)',
    '```',
  ].join('\n');
  const { body } = convert(md, 'docs/boards.md', 'en');
  const lines = body.split('\n');
  assert.equal(
    lines[0],
    '[a](/en/docs/mcp/#tools) [b](/en/docs/getting-started/#install) ' +
      '[c](https://github.com/otea-dev/otea/blob/main/SECURITY.md) [d](#here)',
  );
  assert.equal(
    lines[1],
    '[e](https://x.org/a.md) [f](https://github.com/otea-dev/otea/blob/main/schemas/board.schema.json) `[g](mcp.md)`',
  );
  assert.equal(lines[3], '[h](mcp.md)');
  // The Spanish README names the Spanish routes, and the English README is the English page.
  const es = convert('[x](docs/boards.md) [y](README.md)', 'README.es.md', 'es').body;
  assert.equal(es.trim(), '[x](/docs/boards/) [y](/en/docs/getting-started/)');
  // An English doc shown in Spanish links to the Spanish routes, so the reader stays in Spanish.
  const copy = convert('[m](mcp.md) [r](../README.md#install)', 'docs/boards.md', 'es', 'en').body;
  assert.equal(copy.trim(), '[m](/docs/mcp/) [r](/docs/getting-started/#instalar)');
});

test("a link to a page's first heading, which is its title, goes to the top of the page", () => {
  const { body } = convert('[m](mcp.md#working-from-an-mcp-client)', 'docs/projects.md', 'en');
  assert.equal(body.trim(), '[m](/en/docs/mcp/)');
});

test('a <picture> becomes the image of each theme, from the repo, with its alt', () => {
  const picture =
    '<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="images/a-dark.gif">\n' +
    '  <img src="images/a-light.gif" alt="A thing" width="300">\n</picture>';
  const { body } = convert(picture, 'docs/boards.md', 'en');
  assert.match(
    body,
    /class="only-light" src="\/docs-images\/a-light\.gif" alt="A thing" width="300"/,
  );
  assert.match(
    body,
    /class="only-dark" src="\/docs-images\/a-dark\.gif" alt="A thing" width="300"/,
  );
  assert.throws(
    () =>
      convert(
        '<picture><source srcset="x/y.png"><img src="x/y.png" alt=""></picture>',
        'docs/a.md',
        'en',
      ),
    /outside docs\/images/,
  );
});

test("the first heading is the page's title and the README's logo block goes", () => {
  assert.deepEqual(convert('# Boards\n\n## A\n', 'docs/boards.md', 'en'), {
    title: 'Boards',
    body: '## A\n',
  });
  const readme = '<h1 align="center">\n<a href="x"><img src="y"></a>\n</h1>\n\n**Text.**\n';
  assert.deepEqual(convert(readme, 'README.md', 'en'), { title: null, body: '**Text.**\n' });
});

// --- what the site says must be true -------------------------------------------------------------

// A claim that the computer is sealed, in wordings the replacement table does not know: the build
// stops on each, in either language.
const sealed = {
  en: [
    'Nothing leaves your computer.',
    'Nothing ever leaves your machine.',
    'nothing leaves the computer on its own.',
    'None of your data leaves your laptop.',
    'Your data never leaves your computer.',
    'It never leaves this machine.',
    'All data never leaves the device.',
  ],
  es: [
    'Nada sale de tu computadora.',
    'Nada nunca sale de tu equipo.',
    'Nada sale de tu ordenador.',
    'Nada sale de tu máquina.',
    'Tus datos nunca salen de tu computadora.',
    'Nada abandona tu equipo.',
    'Nada se va de tu computadora.',
    'Jamás sale de tu equipo.',
  ],
};
for (const [lang, sentences] of Object.entries(sealed)) {
  test(`the build stops on a claim that nothing leaves the computer, in ${lang}: every wording`, () => {
    for (const s of sentences) {
      assert.match(s, forbidden, `the guard misses «${s}»`);
      assert.throws(
        () => convert(`Text. ${s} More text.`, 'docs/x.md', lang),
        /not true/,
        `convert let «${s}» through`,
      );
    }
  });
}

test('the guard does not stop a source that says an item never leaves a review', () => {
  const ok = 'An item that waits for the person never leaves it by a relay.';
  assert.doesNotMatch(ok, forbidden);
  assert.doesNotThrow(() => convert(ok, 'docs/x.md', 'en'));
});

test('the sentences the table replaces say what is true: updates, Tailscale, push, model providers', () => {
  const readmeEn = convert(
    'You only review and decide, on the desk or on your phone, and nothing leaves your computer.',
    'README.md',
    'en',
  ).body;
  for (const word of [/no cloud and no accounts/, /npm registry/, /GitHub Releases/])
    assert.match(readmeEn, word);
  assert.match(readmeEn, /Tailscale and phone notifications/);
  assert.match(readmeEn, /model providers/);
  assert.match(readmeEn, /\(\/en\/docs\/security\/#what-leaves-the-machine\)/);

  const readmeEs = convert(
    'Tú solo revisas y decides, en el escritorio o en el teléfono, y nada sale de tu computadora.',
    'README.es.md',
    'es',
  ).body;
  for (const word of [/no tiene nube ni cuentas/, /registro de npm/, /versiones en GitHub/])
    assert.match(readmeEs, word);
  assert.match(readmeEs, /Tailscale y los avisos al teléfono/);
  assert.match(readmeEs, /proveedores de modelos/);
  assert.match(readmeEs, /\(\/docs\/security\/#what-leaves-the-machine\)/);

  // security.md: its list has two checks that run by default, so it is not «tied to something you did».
  const intro = convert(
    'Nothing leaves the computer on its own, with these exceptions, each tied to something you did:',
    'docs/security.md',
    'en',
  ).body;
  assert.match(intro, /update check and the `otea` command's version check run by default/);
  assert.doesNotMatch(intro, /each tied to something you did/);
  // security.md «In short» says the CLI talks to no server, and its own list has the registry check.
  const short = convert(
    '- Otea runs on your computer. The CLI and the MCP server read and write local files and talk to no server. `otea serve` runs one.',
    'docs/security.md',
    'en',
  ).body;
  assert.match(short, /talk to no server of Otea's/);
  assert.match(short, /version check is one, by default/);
  assert.match(short, /\(#what-leaves-the-machine\)/);
});

// --- the README anchors the docs link to ---------------------------------------------------------

// A root with the repo's real README and docs, to change one file of it.
function fixtureRoot() {
  const root = tmp();
  cpSync(join(repoRoot, 'docs'), join(root, 'docs'), { recursive: true });
  for (const f of ['README.md', 'README.es.md']) cpSync(join(repoRoot, f), join(root, f));
  return root;
}
const swapSections = (text, a, b) => {
  const parts = text.split(/\n(?=## )/);
  const at = (h) => parts.findIndex((p) => p.startsWith(`## ${h}\n`));
  const [i, j] = [at(a), at(b)];
  assert.ok(i > 0 && j > 0, 'the fixture has both sections');
  [parts[i], parts[j]] = [parts[j], parts[i]];
  return parts.join('\n');
};

test('Spanish anchors of the README are paired by shape: a reordered section fails the build', () => {
  // The same two READMEs, untouched, pair; with two sections swapped they do not.
  assert.doesNotThrow(() => buildPages(fixtureRoot()));
  const root = fixtureRoot();
  const es = join(root, 'README.es.md');
  writeFileSync(es, swapSections(readFileSync(es, 'utf8'), 'Estado', 'Ayuda'));
  assert.throws(() => buildPages(root), /do not have the same shape/);
});

test('Spanish anchors of the README: a section only one README has fails the build', () => {
  const root = fixtureRoot();
  const es = join(root, 'README.es.md');
  writeFileSync(es, `${readFileSync(es, 'utf8')}\n## Una sección más\n\nTexto.\n`);
  assert.throws(() => buildPages(root), /sections and README\.es\.md/);
});

test('titles and anchors are read from the root being built, not from the repo', () => {
  const root = fixtureRoot();
  // The repo's docs/mcp.md is titled «Working from an MCP client»; this root's is not.
  const mcp = join(root, 'docs', 'mcp.md');
  writeFileSync(mcp, readFileSync(mcp, 'utf8').replace(/^# .+$/m, '# Another title'));
  const projects = join(root, 'docs', 'projects.md');
  writeFileSync(projects, `${readFileSync(projects, 'utf8')}\n[a](mcp.md#another-title)\n`);
  const page = buildPages(root).en.get('projects.md');
  assert.match(page, /\[a\]\(\/en\/docs\/mcp\/\)/);
});

// --- the built site -------------------------------------------------------------------------------

test('the built site reaches every page from the sidebar, falls back under the notice, and says nothing false', () => {
  // Astro moves files into the build folder, which cannot cross drives: build inside the site.
  const dist = mkdtempSync(join(siteRoot, '.test-build-'));
  dirs.push(dist);
  const build = spawnSync(
    process.execPath,
    [join(siteRoot, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', dist],
    { cwd: siteRoot, encoding: 'utf8', timeout: 240_000 },
  );
  assert.equal(build.status, 0, build.stdout + build.stderr);

  assert.deepEqual(checkSidebar(dist), []);

  const html = (path) => readFileSync(join(dist, path, 'index.html'), 'utf8');
  const notice = /Esta página aún no está disponible en tu idioma/;
  // English only: Spanish shows it under Starlight's notice, English has none.
  assert.match(html('docs/boards'), notice);
  assert.doesNotMatch(html('en/docs/boards'), notice);
  // The README has both languages, so neither shows the notice.
  assert.doesNotMatch(html('docs/getting-started'), notice);
  assert.match(html('docs/getting-started'), /Empieza en 2 minutos/);
  assert.match(html('en/docs/getting-started'), /Start in 2 minutes/);
  // Search is built.
  assert.ok(statSync(join(dist, 'pagefind', 'pagefind-entry.json')).isFile());
  // The true sentences are on the pages, in the language of each (the replacement ran).
  const text = (path) =>
    html(path)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
  assert.match(text('en/docs/getting-started'), /asks the npm registry at most once a day/);
  assert.match(text('docs/getting-started'), /consulta el registro de npm/);
  assert.match(text('en/docs/security'), /talk to no server of Otea/);
  assert.match(text('en/docs/security'), /run by default/);
});
