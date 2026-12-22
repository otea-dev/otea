import { beforeAll, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import { handInOf, kindOf, NONE, progressOf, type Status, walk } from './model.ts';
import { anchorWord, momentWord, toInput } from './notes.ts';

let id = 1;
const file = (filename: string, o: Partial<Evidence> & { sha?: string } = {}): Evidence => {
  const { sha, ...rest } = o;
  const kind = /\.(png|gif|svg)$/.test(filename)
    ? 'image'
    : /\.mp4$/.test(filename)
      ? 'video'
      : /\.diff$/.test(filename)
        ? 'diff'
        : /\.mmd$/.test(filename)
          ? 'diagram'
          : 'file';
  return {
    id: id++,
    itemId: 'CAM-2',
    role: 'single',
    module: null,
    kind,
    filename,
    contentType: filename.endsWith('.gif') ? 'image/gif' : 'application/octet-stream',
    size: 10,
    sha256: sha ?? `sha-${filename}-${id}`,
    caption: null,
    createdAt: '2026-12-02T10:00:00Z',
    actor: { kind: 'agent', name: 'kit' },
    channel: 'cli',
    ...rest,
  };
};

const round1 = [
  file('pagina.png'),
  file('home-1280.png'),
  file('home-390.png'),
  file('cambios.diff'),
  file('guia.md'),
  file('precios.csv'),
  file('flujo.svg', { sha: 'same-flow' }),
  file('arquitectura.mmd'),
  file('transicion.mp4'),
  file('manual.pdf'),
];
const round2 = [
  file('pagina2.png'),
  file('home-1280-v2.png'),
  file('home-390-v2.png'),
  file('cambios.diff'),
  file('guia.md'),
  file('precios.csv'),
  file('flujo.svg', { sha: 'same-flow' }),
  file('arquitectura.mmd'),
  file('transicion.mp4'),
  file('manual.pdf'),
  file('notas-nuevas.md'),
];
const files = [...round1, ...round2];
const rounds = new Map([
  ...round1.map((e) => [e.id, 1] as const),
  ...round2.map((e) => [e.id, 2] as const),
]);

describe('the review of a hand-in', () => {
  it('reads what each file is, by its kind and not by where it was put', () => {
    expect(kindOf(file('a.png'))).toBe('picture');
    expect(kindOf(file('a.gif'))).toBe('video');
    expect(kindOf(file('a.svg'))).toBe('diagram');
    expect(kindOf(file('a.mmd'))).toBe('diagram');
    expect(kindOf(file('a.md'))).toBe('prose');
    expect(kindOf(file('a.csv'))).toBe('data');
    expect(kindOf(file('a.json'))).toBe('data');
    expect(kindOf(file('a.pdf'))).toBe('pdf');
    expect(kindOf(file('a.diff'))).toBe('code');
  });

  it('sets each file against the one it replaced and folds what came back as it was', () => {
    const hand = handInOf(files, rounds);
    expect(hand.round).toBe(2);
    expect(hand.prior).toBe(1);
    const by = (name: string) => hand.items.find((i) => i.after.filename === name);
    expect(by('guia.md')?.change).toBe('changed');
    expect(by('notas-nuevas.md')?.change).toBe('new');
    expect(by('flujo.svg')?.change).toBe('same');
    expect(hand.folded.map((i) => i.title)).toEqual(['flujo.svg']);
    expect(hand.changed.map((i) => i.title)).not.toContain('flujo.svg');
  });

  it('makes one thing to decide of a page shot at several sizes', () => {
    const hand = handInOf(files, rounds);
    const group = hand.items.find((i) => i.pairs && i.pairs.length > 1);
    expect(group?.title).toBe('home');
    expect(group?.pairs).toHaveLength(2);
    expect(group?.pairs?.every((p) => p.before && p.after)).toBe(true);
    // The other capture is its own item, paired though its name changed.
    expect(hand.items.find((i) => i.after.filename === 'pagina2.png')?.before?.filename).toBe(
      'pagina.png',
    );
  });

  it('with no round before, everything is new and nothing folds', () => {
    const hand = handInOf(round1, new Map(round1.map((e) => [e.id, 1] as const)));
    expect(hand.prior).toBeUndefined();
    expect(hand.folded).toEqual([]);
    expect(hand.items.every((i) => i.change === 'new')).toBe(true);
  });

  it('counts what is left, and lets Aprobar wait for it and for nothing flagged', () => {
    const hand = handInOf(files, rounds);
    const status = new Map<string, Status>();
    expect(progressOf(hand, status)).toMatchObject({ left: hand.changed.length, ready: false });
    for (const i of hand.changed) status.set(i.key, { seen: true, verdict: null });
    expect(progressOf(hand, status).ready).toBe(true);
    const [first] = hand.changed;
    if (first) status.set(first.key, { seen: true, verdict: 'fix' });
    expect(progressOf(hand, status)).toMatchObject({ flagged: 1, ready: false });
  });

  it('walks only what is new or changed and not yet looked at', () => {
    const hand = handInOf(files, rounds);
    const [a, b, c] = hand.changed;
    const status = new Map<string, Status>([[b?.key ?? '', { seen: true, verdict: 'ok' }]]);
    expect(walk(hand, status, a?.key, 1)?.key).toBe(c?.key);
    expect(walk(hand, status, c?.key, -1)?.key).toBe(a?.key);
    expect(walk(hand, new Map(), undefined, 1)?.key).toBe(a?.key);
    expect(NONE.seen).toBe(false);
  });
});

describe('notes on the exact place', () => {
  beforeAll(() => setLanguage('es'));
  it('says where a note is in words, for every kind', () => {
    expect(
      anchorWord({ t: 'lines', file: 'src/cart.js', line: 12, end: 15, side: 'new', quote: 'x' }),
    ).toContain('src/cart.js');
    expect(anchorWord({ t: 'cell', row: '4', col: 'precio' })).toBe('celda precio · fila 4');
    expect(anchorWord({ t: 'time', seconds: 4.12, frame: 124, round: 'after' })).toBe(
      '00:04,12 · fotograma 124',
    );
    expect(momentWord(63.5, 1905)).toBe('01:03,50 · fotograma 1905');
    expect(anchorWord({ t: 'zone', x: 12, y: 30, w: 20, h: 10 })).toContain('zona');
  });

  it('sends what the server takes today in the anchor and the rest in the words', () => {
    const line = toInput({
      id: 1,
      item: 'f1',
      evidence: 7,
      text: 'Redondea antes',
      anchor: { t: 'lines', file: 'src/cart.js', line: 8, side: 'new', quote: 'return sum;' },
    });
    expect(line.anchor).toMatchObject({ evidence: 7, line: 8, quote: 'return sum;' });
    expect(line.text).toContain('src/cart.js');
    const cell = toInput({
      id: 2,
      item: 'f2',
      evidence: 9,
      text: 'No es 16',
      anchor: { t: 'cell', row: '4', col: 'precio' },
    });
    expect(cell.anchor).toEqual({ evidence: 9 });
    expect(cell.text).toBe('[celda precio · fila 4] No es 16');
    const spot = toInput({
      id: 3,
      item: 'p',
      evidence: 3,
      text: 'Más grande',
      anchor: { t: 'zone', x: 10, y: 20, w: 0, h: 0 },
    });
    expect(spot.anchor).toEqual({ evidence: 3, x: 10, y: 20 });
    expect(spot.text).toBe('Más grande');
  });
});
