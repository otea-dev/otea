import { describe, expect, it } from 'vitest';
import { noteLine, noteWhere, parsePlace, placeOf } from './note-place.ts';

const on = (extra: object) => ({ filename: 'pagina.png', ...extra });

describe('where a note is', () => {
  it('validates each kind of place and keeps only what it holds', () => {
    expect(
      parsePlace({ kind: 'zone', x: 10.04, y: 20, w: 30, h: 15, page: 2, side: 'after' }),
    ).toEqual({
      place: { kind: 'zone', x: 10, y: 20, w: 30, h: 15, page: 2, side: 'after' },
    });
    expect(
      parsePlace({ kind: 'lines', line: 12, end: 15, side: 'new', quote: '  const a = 1;  ' }),
    ).toEqual({
      place: { kind: 'lines', line: 12, end: 15, side: 'new', quote: 'const a = 1;' },
    });
    expect(parsePlace({ kind: 'cell', row: 'p-7', col: 'precio', value: '12' })).toEqual({
      place: { kind: 'cell', row: 'p-7', col: 'precio', value: '12' },
    });
    expect(parsePlace({ kind: 'path', path: '$.envios.gratis_desde' })).toEqual({
      place: { kind: 'path', path: '$.envios.gratis_desde' },
    });
    expect(parsePlace({ kind: 'time', seconds: 2.4, frame: 61, round: 1 })).toEqual({
      place: { kind: 'time', seconds: 2.4, frame: 61, round: 1 },
    });
    expect(parsePlace({ kind: 'node', node: 'Login' })).toEqual({
      place: { kind: 'node', node: 'Login' },
    });
    expect(parsePlace({ kind: 'item' })).toEqual({ place: { kind: 'item' } });
  });

  it('refuses a place that is none, and says why', () => {
    for (const raw of [
      { kind: 'zone', x: 90, y: 10, w: 30, h: 5 },
      { kind: 'zone', x: 5, y: 5, w: 10 },
      { kind: 'lines', line: 0, side: 'new', quote: 'x' },
      { kind: 'lines', line: 5, end: 3, side: 'new', quote: 'x' },
      { kind: 'lines', line: 5, side: 'left', quote: 'x' },
      { kind: 'text', quote: '' },
      { kind: 'cell', row: 'a' },
      { kind: 'time', seconds: -1 },
      { kind: 'time', seconds: 1, box: { x: 1, y: 1 } },
      { kind: 'surprise' },
      'zone',
    ]) {
      expect(parsePlace(raw)).toHaveProperty('error');
    }
  });

  it.each([
    ['an empty zone to move to', { op: 'move-zone', node: 'db', zone: '' }, 'zone'],
    ['a numbered zone to move to', { op: 'move-zone', node: 'db', zone: 3 }, 'zone'],
    ['a new box’s id with spaces', { op: 'add-node', id: 'a b', label: 'Cache' }, 'id'],
    ['a new box’s id that is a number', { op: 'add-node', id: 7, label: 'Cache' }, 'id'],
  ])('refuses %s', (_, change, why) => {
    expect(parsePlace({ kind: 'proposal', ...change })).toEqual({
      error: expect.stringContaining(why),
    });
  });

  it('reads the notes written before the union as the place they meant', () => {
    expect(placeOf({ seconds: 2, x: 1, y: 2, w: 3, h: 4 })).toMatchObject({
      kind: 'time',
      seconds: 2,
      box: { x: 1, y: 2, w: 3, h: 4 },
    });
    expect(placeOf({ line: 12, quote: 'x = 1' })).toEqual({
      kind: 'lines',
      line: 12,
      side: 'new',
      quote: 'x = 1',
    });
    expect(placeOf({ node: 'Scan QR' })).toEqual({ kind: 'node', node: 'Scan QR' });
    expect(placeOf({ x: 34, y: 61 })).toEqual({ kind: 'zone', x: 34, y: 61 });
    expect(placeOf({ quote: 'Hola' })).toEqual({ kind: 'text', quote: 'Hola' });
    expect(placeOf({})).toEqual({ kind: 'item' });
  });

  it('says every note as file · place · text, from one function', () => {
    const zone = on({ place: { kind: 'zone', x: 20, y: 30, w: 25, h: 30.5 }, round: 1 });
    expect(noteLine({ text: 'Alinea el botón', anchor: zone })).toBe(
      'pagina.png · zone x 20–45%, y 30–60.5% (from the top left), drawn on round 1 · Alinea el botón',
    );
    expect(noteWhere(on({ line: 12, quote: 'const port = 3000;' }))).toBe(
      'pagina.png · line 12: "const port = 3000;"',
    );
    expect(
      noteLine({
        text: 'Sobra',
        anchor: {
          filename: 'cambios.diff',
          place: { kind: 'lines', line: 4, end: 9, side: 'old', quote: 'a' },
        },
      }),
    ).toBe('cambios.diff · lines 4–9 (old side): "a" · Sobra');
    expect(noteLine({ text: 'Sin lugar' })).toBe('Sin lugar');
  });

  it('counts the blocks of a document from 1, as the person reads them', () => {
    const phrase = { kind: 'text' as const, block: 4, quote: 'hola' };
    expect(noteWhere({ filename: 'guia.md', place: phrase })).toBe(
      'guia.md · block 5, the phrase "hola"',
    );
  });

  it('says which file of a diff a line is in, and never a file twice', () => {
    const line = (file: string) => ({
      kind: 'lines' as const,
      file,
      line: 25,
      side: 'new' as const,
      quote: 'a',
    });
    expect(noteWhere({ filename: 'cambios.diff', place: line('src/carrito.js') })).toBe(
      'cambios.diff · src/carrito.js, line 25: "a"',
    );
    expect(noteWhere({ filename: 'carrito.js', place: line('carrito.js') })).toBe(
      'carrito.js · line 25: "a"',
    );
  });
});
