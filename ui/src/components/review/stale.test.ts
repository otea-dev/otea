import { describe, expect, it } from 'vitest';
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

  it('says a path whose value changed or left', () => {
    const json = readJson('{"a":{"b":1},"c":[1]}', '{"a":{"b":2},"c":[1]}');
    if (!json) throw new Error('not read');
    const at = (path: string, value?: string) =>
      pathPlace(json, { t: 'path', path, ...(value ? { value } : {}) }).stale;
    expect([at('$.a.b', '1'), at('$.c[0]', '1'), at('$.gone', '1')]).toEqual([true, false, true]);
    // A branch is as it was when nothing under it changed.
    expect([at('$.a'), at('$.c')]).toEqual([true, false]);
  });
});
