import { beforeAll, describe, expect, it } from 'vitest';
import { type HandInItem, NO_MARK } from '../../../../src/core/hand-in.ts';
import { noteLine, parsePlace } from '../../../../src/core/note-place.ts';
import { changeOf, pairRounds } from '../../../../src/core/pairing.ts';
import type { HandInView } from '../../api.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import {
  countOf,
  earlierKey,
  earlierVersions,
  itemOfFile,
  kindOf,
  markedItems,
  NONE,
  othersOf,
  type Review,
  type ReviewItem,
  reviewOf,
  statusOf,
  walk,
} from './model.ts';
import { anchorFrom, anchorWord, momentWord, noteAnchor, placeFrom } from './notes.ts';
import { rv } from './words.ts';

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

// The hand-in as the server answers it: its own pairing (core/pairing.ts) over the two rounds.
function served(before: readonly Evidence[], now: readonly Evidence[]): HandInView {
  const items = pairRounds(before, now).flatMap((pair): HandInItem[] => {
    const { after, before: was } = pair;
    if (!after) return [];
    const change = before.length === 0 ? 'new' : changeOf(pair);
    return [
      {
        evidence: after.id,
        filename: after.filename,
        kind: after.kind,
        module: after.module,
        role: after.role,
        sha256: after.sha256,
        size: after.size,
        change,
        changed: change !== 'same',
        how: pair.how,
        ...(was
          ? {
              counterpart: {
                evidence: was.id,
                filename: was.filename,
                round: 1,
                sha256: was.sha256,
                size: was.size,
              },
            }
          : {}),
        delta: { bytes: 0 },
        mark: NO_MARK,
        facts: {} as HandInItem['facts'],
      },
    ];
  });
  const round = before.length === 0 ? 1 : 2;
  return {
    item: 'CAM-2',
    round,
    handoff: `todo:${round}`,
    ...(round === 2 ? { earlier: 1 } : {}),
    rounds: round === 2 ? [1, 2] : [1],
    items,
    progress: countOf(items),
  };
}

const round1 = [
  file('pagina.png'),
  file('home-1280.png'),
  file('home-390.png'),
  file('cambios.diff'),
  file('guia.md'),
  file('flujo.svg', { sha: 'same-flow' }),
];
const round2 = [
  file('pagina-v2.png'),
  file('home-1280-v2.png'),
  file('home-390-v2.png'),
  file('cambios.diff'),
  file('guia.md'),
  file('flujo.svg', { sha: 'same-flow' }),
  file('notas-nuevas.md'),
];
const files = [...round2, ...round1];
const hand = served(round1, round2);
const named = (review: Review, name: string) => review.items.find((i) => i.after.filename === name);

describe('the review of a hand-in', () => {
  it('reads what each file is, by its kind and not by where it was put', () => {
    expect(
      ['a.png', 'a.gif', 'a.svg', 'a.mmd', 'a.md', 'a.csv', 'a.pdf', 'a.diff'].map((n) =>
        kindOf(file(n)),
      ),
    ).toEqual(['picture', 'video', 'diagram', 'diagram', 'prose', 'data', 'pdf', 'code']);
  });

  it('takes pairing and change from the server’s reading and folds what came back as it was', () => {
    const review = reviewOf(hand, files);
    expect([review.round, review.prior]).toEqual([2, 1]);
    expect(named(review, 'guia.md')?.change).toBe('changed');
    expect(named(review, 'guia.md')?.before?.id).toBe(round1[4]?.id);
    expect(named(review, 'notas-nuevas.md')?.change).toBe('new');
    expect(review.folded.map((i) => i.title)).toEqual(['flujo.svg']);
    // The earlier versions are reached through their comparison, never listed as other files.
    expect(review.others).toEqual([]);
  });

  it('makes one thing to decide of a page shot at several sizes, with both its files', () => {
    const review = reviewOf(hand, files);
    const group = review.items.find((i) => (i.pairs?.length ?? 0) > 1);
    expect(group?.title).toBe('home');
    expect(group?.pairs?.every((p) => p.before && p.after)).toBe(true);
    expect(group?.files.map((f) => f.id)).toEqual([round2[1]?.id, round2[2]?.id]);
  });

  it('tells the files the person attached from the item’s other ones', () => {
    const mine = { ...file('mia.png'), module: null, actor: { kind: 'human', name: 'human' } };
    const theirs = file('de-otra-ronda.png');
    const apart = othersOf(reviewOf(hand, [...files, mine as Evidence, theirs]));
    expect(apart.yours.map((i) => i.title)).toEqual(['mia.png']);
    expect(apart.others.map((i) => i.title)).toEqual(['de-otra-ronda.png']);
  });

  it('keeps every file of the item in reach, and opens the very one asked for', () => {
    const extra = file('captura-del-dueno.png');
    const review = reviewOf(hand, [...files, extra]);
    expect(review.others.map((i) => i.title)).toEqual(['captura-del-dueno.png']);
    expect(itemOfFile(review, extra.id)?.after).toBe(extra);
    // An earlier version asked for by name (a note's cite) is opened itself, not its successor.
    const old = round1[0] as Evidence;
    expect(itemOfFile(reviewOf(hand, files, old.id), old.id)?.after).toBe(old);
    expect(itemOfFile(review, old.id)?.after.filename).toBe('pagina-v2.png');
  });

  it('lists a file once: the same bytes of an earlier round are the card of this one', () => {
    const before = file('cambios.diff', { sha: 'twice' });
    const now = file('cambios.diff', { sha: 'twice' });
    const review = reviewOf(served([file('guia.md')], [now]), [now, before]);
    expect(review.others).toEqual([]);
    // Asked for by the earlier copy, it opens the one of this round.
    expect(itemOfFile(review, before.id)?.after).toBe(now);
  });

  it('lists once the same bytes of two earlier rounds that this one does not hold', () => {
    const first = file('cambios.diff', { sha: 'old' });
    const second = file('cambios.diff', { sha: 'old' });
    const now = file('guia.md', { sha: 'fresh' });
    const review = reviewOf(served([], [now]), [first, second, now]);
    expect(review.others.map((i) => i.title)).toEqual(['cambios.diff']);
    // Either copy asked for opens that one card.
    expect(itemOfFile(review, second.id)).toBe(review.others[0]);
    expect(itemOfFile(review, first.id)).toBe(review.others[0]);
  });

  it('never calls new a file that is not of this round', () => {
    const extra = file('acta.pdf');
    const [other] = reviewOf(hand, [...files, extra]).others;
    expect(rv(earlierKey(other as ReviewItem))).toBe('');
  });

  it('knows which earlier files each item of the round is a new version of', () => {
    const review = reviewOf(hand, files);
    const before = earlierVersions(review, files);
    const [page1, wide1, narrow1, , guide1] = round1;
    expect(before.get(page1?.id ?? 0)?.after.filename).toBe('pagina-v2.png');
    expect(before.get(guide1?.id ?? 0)?.after.filename).toBe('guia.md');
    // Each size keeps to its own earlier capture, in the one item of both.
    expect(before.get(wide1?.id ?? 0)).toBe(before.get(narrow1?.id ?? 0));
    expect(before.has(round2[0]?.id ?? 0)).toBe(false);
  });

  it('sets a before picture of the same round against its after', () => {
    const before = file('antes.png', { role: 'before' });
    const after = file('despues.png', { role: 'after' });
    const review = reviewOf(served([], [before, after]), [before, after]);
    expect(review.items).toHaveLength(1);
    expect(review.items[0]?.after).toBe(after);
    expect(review.items[0]?.before).toBe(before);
    expect(review.items[0]?.priorRound).toBeUndefined();
    expect(review.items[0]?.files.map((f) => f.id)).toEqual([before.id, after.id]);
  });

  it('says nothing about what changed until the server’s reading is there', () => {
    const review = reviewOf(undefined, files);
    expect(review.loaded).toBe(false);
    expect(review.items).toHaveLength(files.length);
    expect(review.items.every((i) => i.files.length === 0)).toBe(true);
  });

  it('counts by files as the server does, with what was just done laid over it', () => {
    const review = reviewOf(hand, files);
    const group = review.items.find((i) => (i.pairs?.length ?? 0) > 1) as ReviewItem;
    const [wide, narrow] = group.files;
    const seen = markedItems(hand, new Map([[wide?.sha256 ?? '', { seen: true }]]));
    expect(countOf(seen)).toMatchObject({ total: 7, unseen: 5, same: 1 });
    // One size looked at is not the whole group: the other is what is missing.
    expect(statusOf(group, seen)).toEqual({
      ...NONE,
      unseen: [narrow?.id],
      unopened: [narrow?.id],
    });
    const both = markedItems(
      hand,
      new Map([
        [wide?.sha256 ?? '', { verdict: 'ok' as const }],
        [narrow?.sha256 ?? '', { seen: true, verdict: 'fix' as const }],
      ]),
    );
    expect(statusOf(group, both)).toEqual({ ...NONE, seen: true, verdict: 'fix' });
  });

  it('walks only what is new or changed and not yet looked at', () => {
    const review = reviewOf(hand, files);
    const [a, b, c] = review.changed;
    const status = (i: ReviewItem) =>
      i.key === b?.key ? { ...NONE, seen: true, verdict: 'ok' as const } : NONE;
    expect(walk(review, status, a?.key, 1)?.key).toBe(c?.key);
    expect(walk(review, status, c?.key, -1)?.key).toBe(a?.key);
    expect(walk(review, () => NONE, review.folded[0]?.key, 1)?.key).toBe(a?.key);
  });
});

describe('notes on the exact place', () => {
  beforeAll(() => setLanguage('es'));

  it('says where a note is in words', () => {
    expect(
      anchorWord({ t: 'lines', file: 'src/cart.js', line: 12, end: 15, side: 'new', quote: 'x' }),
    ).toContain('src/cart.js');
    expect(anchorWord({ t: 'cell', row: '4', col: 'precio' })).toBe('celda precio · fila 4');
    expect(momentWord(63.5, 1905)).toBe('01:03,50 · fotograma 1905');
    expect(anchorWord({ t: 'zone', x: 12, y: 30, w: 20, h: 10 })).toContain('zona');
  });

  it('keeps every kind of place as the typed place the server takes, and reads it back', () => {
    const rounds = { round: 2, priorRound: 1 };
    const anchors = [
      { t: 'item' },
      { t: 'zone', x: 10, y: 20, w: 0, h: 0 },
      { t: 'zone', x: 10, y: 20, w: 30, h: 5, side: 'before' },
      { t: 'lines', file: 'src/cart.js', line: 8, end: 9, side: 'new', quote: 'return sum;' },
      { t: 'text', block: 2, quote: 'una frase' },
      { t: 'cell', row: '4', col: 'precio', value: '16' },
      { t: 'path', path: '$.a.b' },
      { t: 'time', seconds: 4.1, frame: 123, round: 'before' },
      // A recording whose rate is unknown: a time and no frame, and none is made up.
      { t: 'time', seconds: 4.1, round: 'after' },
      { t: 'node', node: 'Caja' },
    ] as const;
    expect(anchorWord({ t: 'time', seconds: 4.1, round: 'after' })).toBe('00:04,10');
    for (const anchor of anchors) {
      const place = placeFrom(anchor, rounds);
      // The server accepts it as it is, and the agent reads where it is.
      const parsed = parsePlace(place);
      expect(parsed).toHaveProperty('place');
      expect(anchorFrom(place, rounds)).toEqual(anchor);
    }
    const sent = noteAnchor(7, anchors[2], rounds);
    expect(sent).toMatchObject({ evidence: 7, round: 1, place: { kind: 'zone', side: 'before' } });
    expect(
      noteLine({ text: 'Más grande', anchor: { filename: 'p.png', place: sent.place as never } }),
    ).toBe(
      'p.png · zone x 10–40%, y 20–25% (from the top left, drawn on the before picture) · Más grande',
    );
  });
});
