// The landing never names an agent in its own words. The captured app does (Otea really gives agents names, and the demos
// show claude, codex and opencode, and the assistant), but a person's name for an agent («Bruno is the agent on the
// task») confused the reader, so the page says «the agent» and «another agent».
//   - the scenes' words (headline, lede, beats, stills, hint, note, frame) and the close's words (the item, its state and
//     the line) name no agent, nor the assistant's name or the tools the captures use as agents' names;
//   - nothing the page says anywhere names one of the people the demos once used for agents (the tools named in the
//     hero are the tools, which the page may say);
//   - no captured screen keeps one of those names.
//   node --test scripts/no-agent-names.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { words } from '../src/i18n.ts';
import { page } from '../src/page.ts';
import { handoff } from '../src/scenes/handoff/copy.ts';
import { phone } from '../src/scenes/phone/copy.ts';
import { talk } from '../src/scenes/talk/copy.ts';
import { WORKERS } from './capture-lib.mjs';

const LANGS = ['es', 'en'];
// the people the demos once named their agents after: they are gone for good
const PEOPLE = ['ines', 'inés', 'bruno', 'carla', 'quill'];
// the names the captured screens give the agents now (tools): fine on a screen, never in the page's own words
const AGENTS = Object.values(WORKERS);

const strings = (value, into = []) => {
  if (typeof value === 'string') into.push(value);
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) strings(v, into);
  return into;
};
// the whole word, in any case, with letters of any alphabet around it counting as part of the word
const named = (text, name) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'iu').test(text);
const namesIn = (texts, names) =>
  texts.flatMap((t) => names.filter((n) => named(t, n)).map((n) => `${n}: ${t.slice(0, 60)}`));

const sceneWords = (lang) => [
  ...strings({ talk: talk[lang], handoff: handoff[lang], phone: phone[lang] }),
  ...['closeId', 'closeTitle', 'closeState', 'closeLine'].map((k) => words[lang][k]),
];

describe('the page speaks of «the agent», never of one by name', () => {
  for (const lang of LANGS) {
    test(`${lang}: the scenes and the close name no agent`, () => {
      assert.ok(sceneWords(lang).length > 40, 'the scenes were read');
      assert.deepEqual(namesIn(sceneWords(lang), [...PEOPLE, ...AGENTS]), []);
    });

    test(`${lang}: nothing the page says names a person for an agent`, () => {
      const all = [...strings(page[lang]), ...strings(words[lang]), ...sceneWords(lang)];
      assert.deepEqual(namesIn(all, PEOPLE), []);
    });
  }

  test('the guard sees a name where it must not be, and not inside another word', () => {
    assert.equal(namesIn(['Bruno left out a word'], PEOPLE).length, 1);
    assert.equal(namesIn(['A Bruno le faltó una palabra'], PEOPLE).length, 1);
    assert.equal(namesIn(['Inés sigue con el IVA.'], PEOPLE).length, 1);
    assert.equal(namesIn(['Codex hands it over'], AGENTS).length, 1);
    assert.equal(namesIn(['Pines, lines and machines'], PEOPLE).length, 0);
  });
});

describe('the captured screens keep no retired name', () => {
  const root = fileURLToPath(new URL('../src/scenes/', import.meta.url));
  const files = readdirSync(root, { recursive: true })
    .filter((f) => /frames[\\/][^\\/]+\.json$/.test(f))
    .map((f) => f.replaceAll('\\', '/'));
  test('every captured file is read', () => {
    assert.ok(files.length >= 10, `captured files found: ${files}`);
  });
  for (const file of files) {
    test(`${file}`, () => {
      const text = readFileSync(`${root}${file}`, 'utf8');
      assert.deepEqual(
        PEOPLE.filter((n) => named(text, n)),
        [],
      );
    });
  }
});
