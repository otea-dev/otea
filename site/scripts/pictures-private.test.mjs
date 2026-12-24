// The home's pictures are captures of a made-up project. A picture cannot be read, so what is asked is asked
// of the texts it is made of: the drawings, positions and table that «npm run pictures» keeps here, and the
// diagrams the playground is captured over. The kit's own pages are not in the repository: the same
// check is asked of them when the pictures are filled (home-pictures.mjs), which then refuses to fill.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { privateIn } from './private-data.mjs';

const home = fileURLToPath(new URL('../src/home/', import.meta.url));

test('the texts the pictures are made of hold nothing of anybody’s machine', () => {
  const files = ['generated', 'fixtures'].flatMap((folder) =>
    readdirSync(`${home}${folder}`, { recursive: true })
      .map((f) => `${folder}/${String(f).replaceAll('\\', '/')}`)
      .filter((f) => /\.(js|json)$/.test(f)),
  );
  for (const wanted of [
    'generated/pictures.json',
    'generated/geometry.json',
    'fixtures/es.diagram.json',
  ])
    assert.ok(files.includes(wanted), `${wanted} is among ${files}`);
  assert.ok(files.some((f) => /canvas\.\w+\.js$/.test(f)));
  for (const file of files)
    assert.equal(privateIn(readFileSync(`${home}${file}`, 'utf8')), undefined, file);
});

test('the check finds what it looks for, and leaves the made-up project be', () => {
  for (const text of [
    '<span>C:\\Users\\someone\\AppData\\Local\\Temp\\harbor</span>',
    '{"path":"C:\\\\work\\\\harbor"}',
    '/home/someone/harbor',
    'file:///Users/someone/harbor',
    'write to ana.perez@example.com',
    'open http://192.168.1.37:4996',
    'https://laptop.tail1234.ts.net',
    'my-pc.local',
    'Cookie: otea_session=abc',
    '/pair?token=abc',
  ])
    assert.ok(privateIn(text), text);
  assert.equal(privateIn('signed by Ana Ruiz', ['Ana Ruiz']), 'Ana Ruiz');
  for (const text of [
    'npm install -g @otea/cli, then https://widthlens.example.com/cli/',
    'img/hero-desk@2x.png 10.5.2 localStorage Paso:\\nDos',
    'data:image/png;base64,AAAA/home/AAAA',
    'the banana stand, at https://tools.ana.dev/',
  ])
    assert.equal(privateIn(text, ['ana']), undefined, text);
});
