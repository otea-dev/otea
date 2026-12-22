import { describe, expect, it } from 'vitest';
import { diffJson, diffTable, parseCsv } from './data-diff.ts';

const was =
  'id,producto,precio,stock\n1,Lavanda,14,40\n2,"Higo, vainilla",16,32\n3,Té,15,18\n4,Mar,18,25\n';
// 2 repriced, 3 gone, 5 new, and the rows in another order.
const now =
  'id,producto,precio,stock\n4,Mar,18,25\n5,Brisa,17,24\n2,"Higo, vainilla",15,32\n1,Lavanda,14,40\n';

describe('a table read by its keys', () => {
  it('reads quotes and commas inside a cell', () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
    ]);
  });

  it('finds rows by their id, whatever the order, and marks the cells that changed', () => {
    const diff = diffTable(was, now);
    expect(diff.keyCol).toBe('id');
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(1);
    expect(diff.changed).toBe(1);
    const row = diff.rows.find((r) => r.key === '2');
    expect(row?.status).toBe('changed');
    expect(
      row?.cells.filter((c) => c.changed).map((c) => `${c.col}:${c.before}>${c.after}`),
    ).toEqual(['precio:16>15']);
    // The same rows in another order are the same rows.
    expect(diff.rows.find((r) => r.key === '1')?.status).toBe('same');
    expect(diff.rows.find((r) => r.key === '3')?.status).toBe('removed');
  });

  it('says the columns that came and went', () => {
    const diff = diffTable('id,a\n1,x\n', 'id,b\n1,y\n');
    expect(diff.colsAdded).toEqual(['b']);
    expect(diff.colsRemoved).toEqual(['a']);
  });

  it('with nothing before, nothing is marked', () => {
    expect(diffTable(undefined, now).rows.every((r) => r.status === 'same')).toBe(true);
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

  it('folds a branch nothing touched to one line', () => {
    const lines = diffJson(a, b)?.lines ?? [];
    const tienda = lines.find((l) => l.path === '$.tienda');
    expect(tienda).toMatchObject({ status: 'same', folded: 1 });
  });

  it('gives null for text that is not JSON', () => {
    expect(diffJson(a, '{nope')).toBeNull();
  });
});
