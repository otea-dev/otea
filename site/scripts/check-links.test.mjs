import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLinks } from './check-links.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-links.mjs');

const dirs = [];
function site(files) {
  const root = mkdtempSync(join(tmpdir(), 'otea-site-links-'));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, body);
  }
  return root;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('a link that lands on a page, an asset and an id passes', () => {
  const root = site({
    'index.html':
      '<a href="/docs/">d</a><a href="/docs/#top">t</a><link href="/a.css"><img src="/en/x.png">',
    'docs/index.html': '<h1 id="top">d</h1><a href="../">home</a>',
    'a.css': '',
    'en/x.png': '',
  });
  assert.deepEqual(checkLinks(root).problems, []);
});

test('a link to a page, an asset or an id that is not in the build is reported', () => {
  const root = site({
    'index.html':
      '<a href="/gone/">a</a><img src="/missing.png"><a href="/docs/#nope">c</a><a href="https://otea.lartweib.com/en/">d</a>',
    'docs/index.html': '<h1 id="top">d</h1>',
  });
  const { problems } = checkLinks(root);
  assert.equal(problems.length, 4);
  assert.match(problems.join('\n'), /\/gone\//);
  assert.match(problems.join('\n'), /missing\.png/);
  assert.match(problems.join('\n'), /#nope/);
  assert.match(problems.join('\n'), /\/en\//);
});

test('a link to an id alone is read in its own page, wherever the page is served', () => {
  const root = site({
    'index.html': '<h1 id="top">x</h1>',
    '404.html': '<a href="#here">ok</a><a href="#gone">bad</a><i id="here"></i>',
  });
  assert.deepEqual(checkLinks(root).problems, ['404.html: #gone -> no #gone in 404.html']);
});

test('a required route that is not built is reported; external links are not followed', () => {
  const root = site({ 'index.html': '<a href="https://example.com/x">x</a>' });
  const { problems } = checkLinks(root, { routes: ['/', '/en/docs/'] });
  assert.deepEqual(problems, ['missing route /en/docs/']);
});

test('links and ids written without quotes are read like the quoted ones', () => {
  const root = site({
    'index.html': '<a href=/docs/#top>ok</a><a href=/gone/>bad</a><img src=/x.png srcset=/y.png>',
    'docs/index.html': '<h1 id=top>d</h1>',
    'x.png': '',
  });
  const { problems } = checkLinks(root);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems.join('\n'), /\/gone\//);
  assert.match(problems.join('\n'), /\/y\.png/);
});

test('names are compared as they are written, upper and lower case apart (Cloudflare)', () => {
  const root = site({
    'index.html': '<a href="/docs/">a</a><a href="/Guide/">b</a><link href="/App.css">',
    'Docs/index.html': '',
    'Guide/index.html': '',
    'app.css': '',
  });
  const { problems } = checkLinks(root);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems.join('\n'), /no file for \/docs\//);
  assert.match(problems.join('\n'), /no file for \/App\.css/);
  assert.ok(
    problems.every((p) => !p.includes('/Guide/')),
    problems.join('\n'),
  );
});

test('a build with no HTML page is a failure, not a clean pass', () => {
  const root = site({ 'a.css': '' });
  assert.deepEqual(checkLinks(root).problems, [`no HTML pages in ${root}`]);
});

test('the 404 pages name /404/ as their canonical without a page there; no other page may', () => {
  const canonical = '<link rel="canonical" href="https://otea.lartweib.com/404/">';
  const root = site({
    '404.html': canonical,
    'en/404/index.html': canonical,
    'index.html': canonical,
  });
  const { problems } = checkLinks(root);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /^index\.html: .*\/404\//);
});

// The command as CI runs it: a process, its arguments and its exit code.
function run(...args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('the command exits 0 on a clean build and reads every --route', () => {
  const root = site({ 'index.html': '<a href="/en/">e</a>', 'en/index.html': '' });
  const r = run(root, '--route', '/', '--route', '/en/');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /2 pages, 0 problems/);
});

test('the command exits 1 and names each broken link and missing route', () => {
  const root = site({ 'index.html': '<a href="/gone/">x</a>', 'en/index.html': '' });
  const r = run(root, '--route', '/', '--route', '/docs/', '--route', '/en/');
  assert.equal(r.code, 1);
  assert.match(r.err, /missing route \/docs\//);
  assert.doesNotMatch(r.err, /missing route \/(en\/)?$/m);
  assert.match(r.err, /no file for \/gone\//);
  assert.match(r.out, /2 pages, 2 problems/);
});

test('the command exits 2 when there is no build folder, and 1 when the folder holds no page', () => {
  const empty = site({ 'a.css': '' });
  assert.equal(run(join(empty, 'missing')).code, 2);
  assert.equal(run(empty).code, 1);
});
