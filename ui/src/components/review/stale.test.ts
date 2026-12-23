import { describe, expect, it } from 'vitest';
import { parsePlace } from '../../../../src/core/note-place.ts';
import { readDiff } from './code-diff.ts';
import { readJson, readTable } from './data-diff.ts';
import { cellPlace, linesPlace, pathPlace, textPlace } from './stale.ts';

const diff = (body: string) =>
  readDiff(`diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n${body}`).files[0];

describe('where a note of the round before stands now', () => {
  it('keeps a line that is as it was, follows one that moved, and says one that changed', () => {
    const note = {
      t: 'lines' as const,
      file: 'a.js',
      line: 2,
      side: 'new' as const,
      quote: 'two()',
    };
    expect(linesPlace(diff('@@ -1 +1,2 @@\n one\n+two()\n'), note)).toMatchObject({
      line: 2,
      stale: false,
    });
    expect(linesPlace(diff('@@ -1 +1,3 @@\n one\n+zero()\n+two()\n'), note)).toMatchObject({
      line: 3,
      stale: false,
    });
    expect(linesPlace(diff('@@ -1 +1,2 @@\n one\n+two(2)\n'), note)).toMatchObject({
      line: 2,
      stale: true,
    });
    expect(linesPlace(undefined, note).stale).toBe(true);
  });

  it('finds a phrase again wherever its paragraph went', () => {
    const blocks = ['A title', 'The price is 10 euros\ntoday.'];
    expect(textPlace(blocks, { t: 'text', block: 0, quote: 'is 10 euros today' })).toEqual({
      block: 1,
      stale: false,
    });
    expect(textPlace(blocks, { t: 'text', block: 1, quote: 'is 12 euros' })).toEqual({
      block: 1,
      stale: true,
    });
  });

  it('says a cell whose value changed or whose row left', () => {
    const table = readTable('id,p\n1,10\n2,20\n', 'id,p\n1,11\n2,20\n');
    const at = (row: string, value: string) =>
      cellPlace(table, { t: 'cell', row, col: 'p', value }).stale;
    expect([at('1', '10'), at('2', '20'), at('3', '30')]).toEqual([true, false, true]);
  });

  // What the server gives back: the quote trimmed and cut short (src/core/note-place.ts).
  const kept = (quote: string) => {
    const parsed = parsePlace({ kind: 'text', quote });
    return 'place' in parsed && parsed.place.kind === 'text' ? parsed.place.quote : '';
  };

  it('knows a line again after the server trimmed and cut its quote', () => {
    const long = `    return ${'a + '.repeat(80)}b;`;
    const file = diff(`@@ -1 +1,2 @@\n one\n+${long}\n`);
    const note = {
      t: 'lines' as const,
      file: 'a.js',
      line: 2,
      side: 'new' as const,
      quote: kept(long),
    };
    expect(linesPlace(file, note)).toMatchObject({ line: 2, stale: false });
  });

  it('moves a note to another line only when one line alone is what it was about', () => {
    const note = {
      t: 'lines' as const,
      file: 'a.js',
      line: 9,
      side: 'new' as const,
      quote: 'go()',
    };
    expect(linesPlace(diff('@@ -1 +1,3 @@\n one\n+go()\n+go()\n'), note).stale).toBe(true);
    expect(linesPlace(diff('@@ -1 +1,2 @@\n one\n+go()\n'), note)).toMatchObject({
      line: 2,
      stale: false,
    });
    expect(textPlace(['say go', 'say go', 'no'], { t: 'text', block: 2, quote: 'say go' })).toEqual(
      { block: 2, stale: true },
    );
  });

  it('compares a note on a whole paragraph with the whole paragraph', () => {
    const was = ['The price is ten.'];
    const now = ['The price is ten. Except on Sundays.'];
    const note = { t: 'text' as const, block: 0, quote: 'The price is ten.' };
    expect(textPlace(now, note, was).stale).toBe(true);
    expect(textPlace(was, note, was).stale).toBe(false);
    // Past the length of the quote too.
    const long = `${'word '.repeat(60)}end`;
    const cut = { t: 'text' as const, block: 0, quote: kept(long) };
    expect(textPlace([`${long} more`], cut, [long]).stale).toBe(true);
    // A phrase is still there when its paragraph grew.
    expect(textPlace(now, { t: 'text', block: 0, quote: 'price is' }, was).stale).toBe(false);
  });

  it('counts an empty cell as a value', () => {
    const table = readTable('id,p\n1,\n2,\n', 'id,p\n1,5\n2,\n');
    // The server keeps no value for an empty one.
    const at = (row: string) => cellPlace(table, { t: 'cell', row, col: 'p' }).stale;
    expect([at('1'), at('2')]).toEqual([true, false]);
    expect(cellPlace(table, { t: 'cell', row: '1', col: 'p', value: '' }).stale).toBe(true);
  });

  it('finds a path the server cut short', () => {
    const key = 'k'.repeat(400);
    const doc = (a: number, b: number) => `{"${key}":{"a":${a},"b":${b}}}`;
    const json = readJson(doc(1, 2), doc(1, 3));
    const single = readJson(`{"${key}":1}`, `{"${key}":1}`);
    if (!json || !single) throw new Error('not read');
    const cut = (path: string) => {
      const parsed = parsePlace({ kind: 'path', path });
      return 'place' in parsed && parsed.place.kind === 'path' ? parsed.place.path : '';
    };
    // One path alone is cut to what the note kept: it is that one.
    expect(pathPlace(single, { t: 'path', path: cut(`$.${key}`), value: '1' })).toEqual({
      stale: false,
      path: `$.${key}`,
    });
    // Two are: unchanged only when the value noted is what every one of them holds.
    expect(pathPlace(json, { t: 'path', path: cut(`$.${key}.a`), value: '1' }).stale).toBe(true);
  });

  it('says a path whose value changed or left', () => {
    const json = readJson('{"a":{"b":1},"c":[1]}', '{"a":{"b":2},"c":[1]}');
    if (!json) throw new Error('not read');
    const at = (path: string, value?: string) =>
      pathPlace(json, { t: 'path', path, ...(value ? { value } : {}) }).stale;
    expect([at('$.a.b', '1'), at('$.c[0]', '1'), at('$.gone', '1')]).toEqual([true, false, true]);
    // A branch is as it was when nothing under it changed.
    expect([at('$.a'), at('$.c')]).toEqual([true, false]);
  });

  it('knows a long indented line by the quote as it was kept before and as it is now', () => {
    const long = `        total(${'a'.repeat(250)});`;
    const file = diff(`@@ -1 +1,2 @@\n one\n+${long}\n`);
    // Cut before the server trimmed it (what is stored of older notes), and trimmed then cut.
    for (const quote of [long.slice(0, 200), long.trim().slice(0, 200)]) {
      const parsed = parsePlace({ kind: 'lines', line: 2, side: 'new', quote });
      if (!('place' in parsed) || parsed.place.kind !== 'lines') throw new Error('not kept');
      const note = {
        t: 'lines' as const,
        line: 2,
        side: 'new' as const,
        quote: parsed.place.quote,
      };
      expect(linesPlace(file, note).stale).toBe(false);
    }
  });
});
