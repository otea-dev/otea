import { describe, expect, it } from 'vitest';
import { answerBlocks, keptBlocks } from './markdown.ts';

// An answer is read again every frame while it is written: what a page keeps of it must give the same
// blocks as reading the whole of it, at every step.

const page = {
  known: new Set(['CAM-1', 'CAM-2']),
  picture: (path: string) => `/api/assistant/picture?path=${encodeURIComponent(path)}`,
  open: (name: string) => `Open ${name}`,
};

const TEXTS: Record<string, string> = {
  headings:
    '## Beds\n\nWater the low ones. See CAM-1.\n\nSecond line\nof a paragraph.\n\nSetext\n===\n\nAlso\n---\n\n***\n\nDone.',
  lists:
    '- one\n\n- two\n\n  more of two\n\n  - nested\n\n    deeper\n\n- three\n\nAfter the list.\n\n1. first\n\n2. second\n\n2019 was the year.\n\n10) tenth\n\nEnd\n\n-\n\n*not a list*\n\n+ plus\n\n-5 degrees.',
  tables:
    'Before\n\n| Bed | Water |\n|---|:--:|\n| 1 | **two** CAM-2 |\n| 2 | a \\| b |\n\nAfter\n\nx | y\n--|--\n1 | 2\n\nLast',
  quotes:
    '> quoted\n> more\n\n> another\n\n> - in a list\n\n>     code\n\nOut.\n\n> lazy\ncontinued',
  fences:
    'Look\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nThen\n\n~~~\n```\nnot closed by that\n\nx\n~~~\n\n- item\n\n  ```\n  in the list\n\n  more\n  ```\n\n- item\n  ```\n  cut by the margin\nout\n\n```\nopen\n\nnever closed',
  indented: 'Para\n\n    code\n\n    more code\n\nOut\n\n\tby a tab\n\nEnd',
  linksLater:
    'See [the plan] and [the other][two].\n\nMore words.\n\n```\nfiller\n```\n\n[the plan]: https://x.dev/plan\n[two]: https://x.dev/two\n\nTail paragraph.',
  linkInList: 'Read [it].\n\nBetween.\n\n- [it]: https://x.dev\n\nAfter.',
  html: 'A\n\n<pre>\n\nkeeps blank lines\n\n</pre>\n\nB\n\n<!-- a comment\n\nstill it\n\n-->\n\nC\n\n<div>\nshort\n\nD\n\n<?php\n\nx\n\n?>\n\nE\n\n<![CDATA[\n\ny\n\n]]>\n\nF <b>in line</b>',
  diagrams:
    'So:\n\n```mermaid\nflowchart LR\n\n  a --> b\n```\n\nAnd CAM-1, at https://otea.dev/a.\n\n![a bed](img/bed.png) [name_of_a_file](docs/a__b.md)\n\n```mermaid\nflowchart TD\n  c --> d',
  windows: 'One\r\n\r\nTwo\r\n\r\n- a\r\n\r\nThree\r\n\r\n```\r\ncode\r\n```\r\n\r\nFour',
  marked: '\uFEFFOne\n\nTwo\n\n- item\n\nLast words here',
};

// A fixed series, so a failure repeats.
let seed = 11;
const rnd = (under: number) => {
  seed = (seed * 16807) % 2147483647;
  return seed % under;
};

const FRAGMENTS = [
  'Words about CAM-1.',
  '- item',
  '  nested words',
  '1. one',
  '2019',
  '> said',
  '```',
  '~~~',
  '  ```',
  '',
  '',
  '',
  '',
  '| a | b |',
  '|---|---|',
  '<pre>',
  '</pre>',
  '<!--',
  '-->',
  '[a]: https://x.dev',
  'see [a]',
  '# Title',
  '---',
  '    code',
];

function follows(text: string, step: () => number) {
  const kept = keptBlocks();
  for (let at = 0; at <= text.length; at += step()) {
    const written = text.slice(0, at);
    expect(answerBlocks(written, page, kept)).toEqual(answerBlocks(written, page));
  }
  expect(answerBlocks(text, page, kept)).toEqual(answerBlocks(text, page));
}

describe('the blocks of an answer as it is written', () => {
  it.each(Object.entries(TEXTS))('are those of the whole text, letter by letter: %s', (_, text) => {
    follows(text, () => 1);
  });

  it('are those of the whole text for mixed up texts, piece by piece', () => {
    for (let round = 0; round < 60; round++) {
      const text = Array.from({ length: 20 }, () => FRAGMENTS[rnd(FRAGMENTS.length)]).join('\n');
      follows(text, () => 1 + rnd(12));
    }
  }, 60_000);

  it('are those of the whole text when another text takes its place', () => {
    const kept = keptBlocks();
    for (const text of [...Object.values(TEXTS), 'Short.', ...Object.values(TEXTS).reverse()])
      expect(answerBlocks(text, page, kept)).toEqual(answerBlocks(text, page));
  });

  it('draw a closed block once: it is the same one at the next step', () => {
    const kept = keptBlocks();
    const closed = '## Beds\n\nWater CAM-1.\n\n| a |\n|---|\n| 1 |\n\n```\ncode\n```\n\nMore';
    const first = answerBlocks(closed, page, kept);
    const next = answerBlocks(`${closed} words\n\nAnd more`, page, kept);
    for (const at of first.slice(0, -1).keys()) expect(next[at]).toBe(first[at]);
    expect(first.length).toBeGreaterThan(3);
  });

  it('draws them again when the project’s items are others', () => {
    const kept = keptBlocks();
    const text = 'See CAM-9.\n\nMore';
    expect(answerBlocks(text, page, kept)[0]).toEqual(answerBlocks(text, page)[0]);
    const known = { ...page, known: new Set(['CAM-9']) };
    expect(answerBlocks(text, known, kept)).toEqual(answerBlocks(text, known));
  });
});
