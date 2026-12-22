import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { diffWords } from './diff-words.ts';
import { changedPlaces } from './places.ts';

// Where the outlines of what changed go, on the two captures of the end-to-end review's shop: the
// second round brings a yellow strip under the header (which moves the page down) and, in the totals
// card on the right, a row and a button of another colour.

type Shot = { data: Uint8ClampedArray; w: number; h: number };

// An 8-bit PNG, with alpha or without, not interlaced: what a browser's screenshot is.
function png(name: string): Shot {
  const file = readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
  let at = 8;
  let w = 0;
  let h = 0;
  let channels = 0;
  const parts: Buffer[] = [];
  while (at < file.length) {
    const size = file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      channels = body[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') parts.push(body);
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = w * channels;
  const flat = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? (flat[y * stride + x - channels] as number) : 0;
      const up = y > 0 ? (flat[(y - 1) * stride + x] as number) : 0;
      const corner = y > 0 && x >= channels ? (flat[(y - 1) * stride + x - channels] as number) : 0;
      const p = left + up - corner;
      const [dl, du, dc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const paeth = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
      const add = [0, left, up, (left + up) >> 1, paeth][filter as number] as number;
      flat[y * stride + x] = ((raw[y * (stride + 1) + 1 + x] as number) + add) & 255;
    }
  }
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++)
    for (let c = 0; c < channels; c++) data[i * 4 + c] = flat[i * channels + c] as number;
  return { data, w, h };
}

const of = (before: Shot, after: Shot) =>
  changedPlaces(before.data, before.h, after.data, after.h, after.w);

type Box = { x: number; y: number; w: number; h: number };
const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (zone: Box, thing: Box, slack = 3) =>
  Math.abs(zone.x - thing.x) <= slack &&
  Math.abs(zone.y - thing.y) <= slack &&
  Math.abs(zone.x + zone.w - (thing.x + thing.w)) <= slack &&
  Math.abs(zone.y + zone.h - (thing.y + thing.h)) <= slack;

// What the browser says stands where, in the second round.
const strip = { x: 0, y: 66, w: 1280, h: 65 };
const totals = { x: 849, y: 159, w: 399, h: 170 };
const products = [159, 232, 305].map((y) => ({ x: 32, y, w: 798, h: 59 }));

// A copy of a capture with a rectangle of it standing `down` rows lower, and the page's own colour
// where it stood.
function moved(shot: Shot, box: Box, down: number): Shot {
  const data = new Uint8ClampedArray(shot.data);
  const ground = shot.data.slice((shot.h - 1) * shot.w * 4, (shot.h - 1) * shot.w * 4 + 4);
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) data.set(ground, (y * shot.w + x) * 4);
  for (let y = box.y; y < box.y + box.h; y++) {
    const from = (y * shot.w + box.x) * 4;
    data.set(shot.data.subarray(from, from + box.w * 4), ((y + down) * shot.w + box.x) * 4);
  }
  return { ...shot, data };
}

beforeEach(() => setLanguage('es'));
afterEach(() => setLanguage('en'));

// A page drawn here: a light ground, and boxes of one grey on it.
const sheet = (w: number, h: number, boxes: readonly (Box & { v: number })[]): Shot => {
  const data = new Uint8ClampedArray(w * h * 4).fill(250);
  for (const box of boxes)
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++)
        data.set([box.v, box.v, box.v, 255], (y * w + x) * 4);
  return { data, w, h };
};
const ink = (x: number, y: number, w: number, h: number, v = 30) => ({ x, y, w, h, v });
// A table: its borders join its cells, so it is one thing. `word`: the width of the fourth cell's.
const table = (word: number) =>
  sheet(300, 200, [
    ...[20, 60, 100].map((y) => ink(10, y, 271, 1, 120)),
    ...[10, 100, 190, 280].map((x) => ink(x, 20, 1, 81, 120)),
    ...[20, 110, 200].flatMap((x) => [ink(x, 35, 40, 8), ink(x, 75, x === 110 ? word : 40, 8)]),
    ink(10, 130, 60, 10),
  ]);

describe('what is outlined of two captures of one page', () => {
  it('is the one cell that changed, not the whole table around it', () => {
    const cell = { x: 110, y: 75, w: 52, h: 8 };
    const found = of(table(40), table(52));
    expect(found.zones).toHaveLength(1);
    const [zone] = found.zones as [Box];
    expect(meets(zone, cell)).toBe(true);
    expect(zone.w * zone.h).toBeLessThan(cell.w * cell.h * 4);
  });

  // «There is more, not marked» is true only of what stands outside every outline.
  it('says of no more differences when the ones it left are inside an outline', () => {
    // The word of 52 with one pixel of the edge it shares with the old one drawn a little softer.
    const soft = (x: number) => {
      const shot = table(52);
      shot.data.set([42, 42, 42, 255], (75 * shot.w + x) * 4);
      return shot;
    };
    expect(of(table(40), soft(149)).faint).toBe(false);
    expect(of(table(40), soft(110)).faint).toBe(true);
  });

  it('is nothing where only the soft edge of a shape was drawn another way', () => {
    // A dark button whose corners another build of a browser smooths a little differently.
    const button = (soft: number) =>
      sheet(200, 100, [
        ink(20, 20, 60, 24),
        ...[20, 79].flatMap((x) => [20, 21, 42, 43].map((y) => ink(x, y, 1, 1, soft))),
        ink(20, 70, 90, 8),
      ]);
    const found = of(button(120), button(136));
    expect(found.zones).toEqual([]);
    expect(found.moved).toBe(false);
    expect(found.unbounded).toBe(false);
  });

  it('is a faint ground that came behind something, on no edge', () => {
    const page = (ground: number) =>
      sheet(300, 120, [ink(10, 30, 280, 40, ground), ink(20, 45, 90, 8), ink(10, 90, 60, 10)]);
    expect(of(page(250), page(236)).zones).toHaveLength(1);
  });

  it('says almost everything changed only when almost nothing of either is in the other', () => {
    const words = (from: number, grow: number) =>
      sheet(
        400,
        200,
        Array.from({ length: 8 }, (_, i) =>
          ink(from + (i % 2) * 180, 10 + i * 22, 40 + ((i * grow) % 90), 9 + (grow % 4)),
        ),
      );
    expect(of(words(10, 7), words(60, 13)).most).toBe(true);
    expect(of(words(10, 7), words(10, 7)).most).toBe(false);
    expect(of(table(40), table(52)).most).toBe(false);
  });
});

const words = (found: ReturnType<typeof of>) =>
  diffWords({
    ...found,
    zones: found.zones.length,
    total: 1,
    inserted: found.inserted.reduce((sum, band) => sum + band.h, 0),
    removed: found.removed.reduce((sum, band) => sum + band.h, 0),
    scale: 1,
    sameBytes: false,
  });

// Rows that came, went or changed places inside one block: every row left may be alike an old one.
describe('a row or a line that came, went or moved inside a block', () => {
  // A word no two rows of which are alike, as text is: what lines the rows of two captures up.
  const text = (x: number, y: number, w: number) =>
    Array.from({ length: 8 }, (_, r) => ink(x, y + r, w - 2 * ((r * 3) % 8), 1));
  // A bordered table, one thing by its borders: a row for each width, with two words of it, and a
  // line under it, which moves with its end.
  const grid = (widths: readonly number[]) => {
    const h = widths.length * 20;
    return sheet(300, 200, [
      ...Array.from({ length: widths.length + 1 }, (_, i) => ink(10, 20 + i * 20, 271, 1, 120)),
      ...[10, 100, 280].map((x) => ink(x, 20, 1, h + 1, 120)),
      ...widths.flatMap((w, i) => [...text(20, 26 + i * 20, w), ...text(110, 26 + i * 20, w + 5)]),
      ink(10, 36 + h, 90, 10),
    ]);
  };
  // A tight paragraph: lines too close to be parted.
  const paragraph = (widths: readonly number[]) =>
    sheet(300, 200, [
      ...widths.flatMap((w, i) => text(20, 20 + i * 11, w)),
      ink(20, 35 + widths.length * 11, 90, 10),
    ]);
  it.each([
    ['a middle row taken out of a table', grid([40, 52, 64, 30, 46]), grid([40, 52, 30, 46])],
    ['a row added in the middle of a table', grid([40, 52, 30, 46]), grid([40, 52, 64, 30, 46])],
    ['two rows of a table that swap places', grid([40, 52, 64, 30]), grid([40, 64, 52, 30])],
    [
      'a middle line taken out of a paragraph',
      paragraph([200, 180, 220, 160, 210]),
      paragraph([200, 180, 160, 210]),
    ],
    [
      'a line added in the middle of a paragraph',
      paragraph([200, 180, 160, 210]),
      paragraph([200, 180, 220, 160, 210]),
    ],
  ])('is outlined: %s', (_, was, now) => {
    const found = of(was, now);
    expect(found.zones.length).toBeGreaterThan(0);
    expect(words(found)).toMatch(/^\d+ zonas? cambi/);
  });

  // The last guard: whatever the outlines say, rows that came or went are never «no differences».
  it('is never said as no differences, whatever was outlined', () => {
    const found = {
      changed: 0,
      total: 1,
      zones: 0,
      inserted: 0,
      removed: 0,
      scale: 1,
      sameBytes: false,
    };
    for (const bands of [{ removed: 11 }, { inserted: 11 }, { removed: 11, faint: true }])
      expect(diffWords({ ...found, ...bands })).toBe(
        'Se agregó o se quitó una franja que no marco',
      );
  });
});

// Under the noise level nothing is outlined, and what differs there is still said.
describe('a difference under the noise level', () => {
  const word = ink(20, 30, 90, 8);
  const faint = ink(20, 80, 60, 20, 246);
  it('is said to be there, alone or beside a marked change, and not of what an outline holds', () => {
    const only = of(sheet(300, 200, [word]), sheet(300, 200, [word, faint]));
    expect(only.zones).toEqual([]);
    expect(words(only)).toBe('Hay diferencias mínimas que no marco');
    const beside = of(
      sheet(300, 200, [word, ink(20, 150, 40, 8)]),
      sheet(300, 200, [word, ink(20, 150, 70, 8), faint]),
    );
    expect(words(beside)).toBe('1 zona cambió · hay diferencias mínimas sin marcar');
    // A block drawn anew, one of its pixels a hair off: the outline holds it.
    const inside = of(
      sheet(300, 200, [word, ink(20, 150, 40, 8)]),
      sheet(300, 200, [word, ink(20, 150, 70, 8), ink(30, 153, 1, 1, 34)]),
    );
    expect(words(inside)).toBe('1 zona cambió');
  });
});

// Small real changes stand on an edge too: none may be taken for another browser's smoothing.
describe('a small change on an edge', () => {
  const word = ink(20, 30, 90, 8);
  it.each([
    ['a border that goes from 1 to 2 px', [ink(10, 130, 60, 1)], [ink(10, 130, 60, 2)]],
    ['an underline drawn thicker', [ink(20, 42, 40, 1)], [ink(20, 42, 40, 2)]],
    ['a divider a shade lighter', [ink(10, 100, 280, 1, 204)], [ink(10, 100, 280, 1, 224)]],
    ['a short line much darker', [ink(20, 100, 8, 1, 120)], [ink(20, 100, 8, 1, 30)]],
    ['a short line thicker', [ink(20, 100, 8, 1)], [ink(20, 100, 8, 2)]],
  ])('is marked: %s', (_, was, now) => {
    const found = of(sheet(300, 200, [word, ...was]), sheet(300, 200, [word, ...now]));
    expect(found.zones).toHaveLength(1);
    const [zone] = found.zones as [Box];
    expect(meets(zone, now[0] as Box)).toBe(true);
  });

  // What is left out as smoothing is said: two files that differ never read as alike.
  const corner = (soft: number) => [
    ink(200, 20, 60, 24),
    ...[200, 259].flatMap((x) => [20, 21, 42, 43].map((y) => ink(x, y, 1, 1, soft))),
  ];
  it('is said to be there when it is too small to mark, alone or beside a marked one', () => {
    const only = of(
      sheet(300, 200, [word, ...corner(120)]),
      sheet(300, 200, [word, ...corner(136)]),
    );
    expect(only.zones).toEqual([]);
    expect(words(only)).toBe('Hay diferencias mínimas que no marco');
    const more = of(
      sheet(300, 200, [ink(20, 100, 40, 8), ...corner(120)]),
      sheet(300, 200, [ink(20, 100, 70, 8), ...corner(136)]),
    );
    expect(more.zones).toHaveLength(1);
    expect(words(more)).toBe('1 zona cambió · hay diferencias mínimas sin marcar');
  });
});

// «Almost everything» is a matter of room as well as of how many things.
describe('a large thing that stayed beside many small ones that did not', () => {
  it('is not almost everything changed', () => {
    const page = (from: number, grow: number) =>
      sheet(400, 200, [
        ink(260, 10, 130, 180, 90),
        ...Array.from({ length: 8 }, (_, i) =>
          ink(from, 10 + i * 22, 30 + ((i * grow) % 60), 9 + (grow % 4)),
        ),
      ]);
    expect(of(page(10, 7), page(120, 13)).most).toBe(false);
  });
});

describe('the places that changed between two captures', () => {
  const r1 = png('shop-r1.png');

  it('are the strip and the totals card, and nothing over what only moved down', () => {
    const found = of(r1, png('shop-r2.png'));
    expect(found.zones).toHaveLength(2);
    const [first, second] = found.zones as [Box, Box];
    expect(holds(first, strip)).toBe(true);
    expect(holds(second, totals)).toBe(true);
    for (const row of products) expect(found.zones.some((z) => meets(z, row))).toBe(false);
  });

  it.each([
    ['the whole page under the header', { x: 0, y: 66, w: 1280, h: 700 }],
    ['one column', { x: 840, y: 80, w: 440, h: 300 }],
  ])('are none when %s only moved', (_, box) => {
    const found = of(r1, moved(r1, box, 40));
    expect(found.zones).toEqual([]);
    expect(found.moved).toBe(true);
    expect(
      diffWords({
        ...found,
        zones: 0,
        total: 1,
        inserted: 0,
        removed: 0,
        scale: 1,
        sameBytes: false,
      }),
    ).toBe('Solo cambió de lugar');
  });

  it('are not drawn where nothing parts one thing from another, and it is said', () => {
    // A picture with no space of its own: a slope of colour, with a small change in it.
    const slope = (mark: boolean): Shot => {
      const data = new Uint8ClampedArray(64 * 64 * 4).fill(255);
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 64; x++)
          data.fill(
            (x + y) * 2 + (mark && x < 8 && y < 8 ? 90 : 0),
            (y * 64 + x) * 4,
            (y * 64 + x) * 4 + 3,
          );
      return { data, w: 64, h: 64 };
    };
    const found = of(slope(false), slope(true));
    expect(found.zones).toEqual([]);
    expect(found.unbounded).toBe(true);
    expect(
      diffWords({
        ...found,
        zones: 0,
        total: 1,
        inserted: 0,
        removed: 0,
        scale: 1,
        sameBytes: false,
      }),
    ).toBe('Cambió; no pude marcar dónde');
  });
});
