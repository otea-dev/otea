import { describe, expect, it } from 'vitest';
import {
  badJson,
  diffJson,
  jsonLines,
  parseCsv,
  readJson,
  readTable,
  separatorOf,
  type Table,
} from './data-diff.ts';

const rowsOf = (table: Table) => Array.from({ length: table.length }, (_, i) => table.row(i));
const keyed = (table: Table, key: string) => rowsOf(table).find((r) => r.key === key);

const was =
  'id,producto,precio,stock\n1,Lavanda,14,40\n2,"Higo, vainilla",16,32\n3,Té,15,18\n4,Mar,18,25\n';
// 2 repriced, 3 gone, 5 new, and the rows in another order.
const now =
  'id,producto,precio,stock\n4,Mar,18,25\n5,Brisa,17,24\n2,"Higo, vainilla",15,32\n1,Lavanda,14,40\n';

describe('a table read by its keys', () => {
  it('reads quotes, commas and line breaks inside a cell', () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
    ]);
    // A quote in the middle of a cell is only a quote.
    expect(parseCsv('a,b\n5" nail,2\n')[1]).toEqual(['5" nail', '2']);
    const table = readTable(undefined, 'id,note\n1,"two\nlines"\n2,x\n');
    expect(table.length).toBe(2);
    expect(table.row(0).cells[1]?.after).toBe('two\nlines');
  });

  it('finds rows by their id, whatever the order, and marks the cells that changed', () => {
    const table = readTable(was, now);
    expect(table.keyCol).toBe('id');
    expect([table.added, table.removed, table.changed]).toEqual([1, 1, 1]);
    const row = keyed(table, '2');
    expect(row?.status).toBe('changed');
    expect(
      row?.cells.filter((c) => c.changed).map((c) => `${c.col}:${c.before}>${c.after}`),
    ).toEqual(['precio:16>15']);
    // The same rows in another order are the same rows.
    expect(keyed(table, '1')?.status).toBe('same');
    expect(keyed(table, '3')?.status).toBe('removed');
    // A row that left stands where it was: after the row that was before it.
    expect(rowsOf(table).map((r) => r.key)).toEqual(['4', '5', '2', '3', '1']);
    expect(table.differing).toEqual([1, 2, 3]);
    expect(table.indexOf('5')).toBe(1);
  });

  it('says the columns that came and went, without calling every row changed', () => {
    const table = readTable('id,a\n1,x\n', 'id,b\n1,y\n');
    expect(table.colsAdded).toEqual(['b']);
    expect(table.colsRemoved).toEqual(['a']);
    expect(table.changed).toBe(0);
  });

  it('keeps every row of a key that repeats, and says that it repeats', () => {
    const table = readTable('id,v\n1,a\n1,b\n', 'id,v\n1,a\n1,c\n');
    expect(table.repeatedKeys).toBe(true);
    expect(rowsOf(table).map((r) => `${r.key} ${r.status}`)).toEqual(['1 same', '1 #2 changed']);
  });

  it('with nothing before, nothing is marked', () => {
    const table = readTable(undefined, now);
    expect([table.added, table.changed, table.differing.length]).toEqual([0, 0, 0]);
  });

  it('reads the separator the file is written with', () => {
    expect(separatorOf('a.tsv', 'a\tb')).toBe('\t');
    expect(separatorOf('a.csv', 'id;precio;nota, larga\n1;2,5;x')).toBe(';');
    expect(separatorOf('a.csv', '\uFEFFid,precio\n')).toBe(',');
    expect(readTable(undefined, '\uFEFFid,v\n1,a\n').keyCol).toBe('id');
  });

  it('shows cells past the header, and counts them as changes', () => {
    const table = readTable('a,b\n1,x\n2,y\n', 'a,b\n1,x,SECRET\n2,y\n');
    expect(table.cols).toEqual(['a', 'b', '#3']);
    expect(table.unnamed).toEqual(['#3']);
    expect(table.colsAdded).toEqual([]);
    expect([table.changed, table.differing]).toEqual([1, [0]]);
    expect(table.row(0).cells[2]).toMatchObject({ before: '', after: 'SECRET', changed: true });
    // A separator left at a line's end is no column.
    expect(readTable(undefined, 'a,b\n1,x,\n').cols).toEqual(['a', 'b']);
  });

  it('places 50 000 rows that left without copying its list for each', () => {
    const rows = (n: number) =>
      `id,v\n${Array.from({ length: n }, (_, i) => `${i},${i}`).join('\n')}\n`;
    const before = rows(50_001);
    const start = performance.now();
    expect(readTable(before, rows(1)).removed).toBe(50_000);
    expect(performance.now() - start).toBeLessThan(4000);
  }, 60_000);

  it('reads a table of 50 000 rows and gives the cells of any of them', () => {
    const rows = (change: boolean) =>
      `id,name,qty\n${Array.from({ length: 50_000 }, (_, i) => `${i},item ${i},${change && i % 1000 === 0 ? 99 : 1}`).join('\n')}\n`;
    const table = readTable(rows(false), rows(true));
    expect(table.length).toBe(50_000);
    expect(table.changed).toBe(50);
    expect(table.row(49_000).cells[2]).toMatchObject({ before: '1', after: '99', changed: true });
  });
});

describe('a JSON read by its paths', () => {
  const a = JSON.stringify({
    tienda: { nombre: 'Brisa' },
    envios: { gratis_desde: 50, zonas: ['norte', 'sur'] },
    pagos: { tarjeta: true },
  });
  const b = JSON.stringify({
    pagos: { tarjeta: true, cuotas: 3 },
    envios: { zonas: ['norte', 'sur', 'islas'], gratis_desde: 40 },
    tienda: { nombre: 'Brisa' },
  });

  it('lists the paths that changed, not the lines', () => {
    const diff = diffJson(a, b);
    const changes = (diff?.changes ?? []).map(
      (c) => `${c.status} ${c.path} ${c.before ?? ''}>${c.after ?? ''}`,
    );
    expect(changes).toContain('change $.envios.gratis_desde 50>40');
    expect(changes).toContain('add $.envios.zonas[2] >"islas"');
    expect(changes).toContain('add $.pagos.cuotas >3');
    // Keys in another order change nothing.
    expect(changes.some((c) => c.includes('tienda'))).toBe(false);
  });

  it('folds a branch nothing touched to one line, which can be opened', () => {
    const diff = readJson(a, b);
    if (!diff) throw new Error('not read');
    const lines = jsonLines(diff, new Set());
    expect(lines.find((l) => l.path === '$.tienda')).toMatchObject({ status: 'same', folded: 1 });
    expect(jsonLines(diff, new Set(['$.tienda'])).map((l) => l.path)).toContain('$.tienda.nombre');
  });

  it('says a number too big for a double as it is written', () => {
    const diff = diffJson('{"id":12345678901234567890}', '{"id":12345678901234567891}');
    expect(diff?.changes).toEqual([
      {
        status: 'change',
        path: '$.id',
        before: '12345678901234567890',
        after: '12345678901234567891',
      },
    ]);
  });

  it('writes a key that is no name so that its path stays one path', () => {
    expect(diffJson('{"a.b":1}', '{"a.b":2}')?.changes[0]?.path).toBe('$["a.b"]');
  });

  it('says which round is not JSON', () => {
    expect([badJson('{', '{}'), badJson('{}', '{'), badJson(undefined, '{}')]).toEqual([
      'before',
      'after',
      null,
    ]);
  });

  it('gives null for text that is not JSON', () => {
    expect(diffJson(a, '{nope')).toBeNull();
  });
});
