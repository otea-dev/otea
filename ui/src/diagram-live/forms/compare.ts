// A comparison: one column for each option (a zone), one line for each row, so a row is read
// across. The boxes that say no row take lines of their own after those, in their column's order.
// On a phone the columns stay side by side and each row is named over its line; so they do, tighter,
// in a message with no room for the names beside them.

import { boxHeight } from '../box-size.ts';
import { BOX, type Positions, setSpot } from '../layout.ts';
import type { DrawnNode } from '../model.ts';
import { boundsOf, LEAST, type Line, linesIn, type Ordered, type Scene } from './scene.ts';

export const COMPARE = {
  gap: 28,
  narrowGap: 14,
  tightGap: 10,
  // The column of the rows' names on the desk.
  names: 150,
  stack: 10,
  between: 26,
  head: 22,
} as const;
// Words of 15 at 11px on the screen.
const NARROW_LEAST = 0.73;

type Row = { name?: string; cells: Map<string, DrawnNode[]> };

const optionIn = (zones: Ordered['zones']) => {
  const zoneIds = new Set(zones.map((z) => z.id));
  return (n: DrawnNode) => (n.zone && zoneIds.has(n.zone) ? n.zone : '');
};

// The lines of the comparison: the named rows, then what says none, in its column's order.
export function compareRows(
  nodes: readonly DrawnNode[],
  zones: Ordered['zones'],
): { rows: Row[]; named: number } {
  const optionOf = optionIn(zones);
  const rows: Row[] = [];
  const named = new Map<string, number>();
  for (const n of nodes) {
    if (n.row === undefined) continue;
    let at = named.get(n.row);
    if (at === undefined) {
      at = rows.push({ name: n.row, cells: new Map() }) - 1;
      named.set(n.row, at);
    }
    const cell = rows[at]?.cells.get(optionOf(n));
    if (cell) cell.push(n);
    else rows[at]?.cells.set(optionOf(n), [n]);
  }
  const loose = rows.length;
  const taken = new Map<string, number>();
  for (const n of nodes) {
    if (n.row !== undefined) continue;
    const option = optionOf(n);
    const i = taken.get(option) ?? 0;
    taken.set(option, i + 1);
    const at = loose + i;
    rows[at] ??= { cells: new Map() };
    rows[at]?.cells.set(option, [n]);
  }
  return { rows, named: named.size };
}

// A comparison read down: each row's name, then each option with its answer under its name.
function byQuestion(
  { nodes, zones }: Pick<Ordered, 'nodes' | 'zones'>,
  options: string[],
  rows: Row[],
): Scene {
  const positions: Positions = {};
  const texts: Scene['texts'] = [];
  const lines: Line[] = [];
  let y = 0;
  const said = (key: string, kind: 'row' | 'head', text: string, tall: number, hue?: string) => {
    texts.push({
      key,
      kind,
      rect: { x: 0, y, w: BOX.w, h: tall },
      text,
      ...(kind === 'head' ? { align: 'centre' as const, hue } : {}),
    });
    y += tall + 6;
  };
  rows.forEach((row, r) => {
    if (row.name !== undefined)
      said(`row:${r}`, 'row', row.name, linesIn(row.name, BOX.w, 8).length * 19);
    for (const option of options) {
      const cell = row.cells.get(option);
      if (!cell) continue;
      const zone = zones.find((z) => z.id === option);
      if (zone)
        said(
          `head:${r}:${zone.id}`,
          'head',
          zone.label,
          linesIn(zone.label, BOX.w, 9).length * COMPARE.head,
          zone.color,
        );
      for (const n of cell) {
        setSpot(positions, n.id, { x: 0, y });
        y += boxHeight(n) + COMPARE.stack;
      }
    }
    y += COMPARE.between - COMPARE.stack;
    if (r < rows.length - 1)
      lines.push({
        key: `row:${r}`,
        from: { x: 0, y: y - COMPARE.between / 2 },
        to: { x: BOX.w, y: y - COMPARE.between / 2 },
        kind: 'row',
      });
  });
  // No column head stays at the top: each stands with its own answer.
  const heads = { boxes: new Set<string>(), texts: new Set<string>(), top: 0, foot: 0 };
  const scene = { positions, grounds: [], lines, dots: [], texts, areas: [], heads };
  return { ...scene, bounds: boundsOf(scene, nodes), least: LEAST };
}

export function compareScene({ nodes, zones }: Ordered, narrow: boolean, tight = false): Scene {
  const optionOf = optionIn(zones);
  const used = new Set(nodes.map(optionOf));
  // The options in the file's order; what is in none comes last.
  const options = [...zones.map((z) => z.id), ''].filter((id) => used.has(id));
  const { rows, named } = compareRows(nodes, zones);
  // Three columns do not stand across a phone, and nothing would say the third is there.
  if (narrow && options.length >= 3) return byQuestion({ nodes, zones }, options, rows);

  const above = narrow || tight;
  const gap = tight ? COMPARE.tightGap : narrow ? COMPARE.narrowGap : COMPARE.gap;
  const left = !above && named ? COMPARE.names + 18 : 0;
  // The ground round each column, never over the next one's.
  const pad = tight ? 4 : 7;
  const xOf = (i: number) => left + i * (BOX.w + gap);
  const width = xOf(options.length - 1) + BOX.w;

  const positions: Positions = {};
  const texts: Scene['texts'] = [];
  const lines: Line[] = [];
  const heads = new Set<string>();

  const titles = options.map((id) => zones.find((z) => z.id === id));
  const headRows = Math.max(1, ...titles.map((z) => linesIn(z?.label ?? '', BOX.w - 16, 9).length));
  const headTall = headRows * COMPARE.head + 12;
  const headTop = -headTall - 8;
  titles.forEach((zone, i) => {
    if (!zone) return;
    const key = `head:${zone.id}`;
    heads.add(key);
    texts.push({
      key,
      kind: 'head',
      rect: { x: xOf(i), y: headTop, w: BOX.w, h: headTall },
      text: zone.label,
      align: 'centre',
      hue: zone.color,
    });
  });

  let y = 14;
  rows.forEach((row, r) => {
    if (row.name !== undefined) {
      if (above) {
        const tall = linesIn(row.name, Math.min(width, 340), 8).length * 19;
        texts.push({
          key: `row:${r}`,
          kind: 'row',
          rect: { x: 0, y, w: Math.min(width, 340), h: tall },
          text: row.name,
        });
        y += tall + 8;
      } else {
        const tall = linesIn(row.name, COMPARE.names, 8).length * 19;
        texts.push({
          key: `row:${r}`,
          kind: 'row',
          rect: { x: 0, y: y + Math.max(0, (BOX.h - tall) / 2), w: COMPARE.names, h: tall },
          text: row.name,
        });
      }
    }
    let tallest: number = BOX.h;
    options.forEach((option, i) => {
      let at = y;
      for (const n of row.cells.get(option) ?? []) {
        setSpot(positions, n.id, { x: xOf(i), y: at });
        at += boxHeight(n) + COMPARE.stack;
      }
      tallest = Math.max(tallest, at - y - COMPARE.stack);
    });
    const named_ = texts.find((t) => t.key === `row:${r}`);
    if (!above && named_) tallest = Math.max(tallest, named_.rect.h);
    y += tallest + COMPARE.between;
    if (r < rows.length - 1)
      lines.push({
        key: `row:${r}`,
        from: { x: 0, y: y - COMPARE.between / 2 },
        to: { x: width, y: y - COMPARE.between / 2 },
        kind: 'row',
      });
  });

  const bottom = y - COMPARE.between + 14;
  const grounds: Scene['grounds'] = options.flatMap((id, i) =>
    id
      ? [
          {
            key: id,
            zone: id,
            rect: { x: xOf(i) - pad, y: headTop - 6, w: BOX.w + pad * 2, h: bottom - headTop + 6 },
          },
        ]
      : [],
  );
  const scene = {
    positions,
    grounds,
    lines,
    dots: [],
    texts,
    areas: [],
    heads: { boxes: new Set<string>(), texts: heads, top: headTop - 6, foot: 4 },
  };
  // On a phone it may open a little further out, so that two columns stand whole on the smallest.
  return { ...scene, bounds: boundsOf(scene, nodes), least: narrow ? NARROW_LEAST : LEAST };
}
