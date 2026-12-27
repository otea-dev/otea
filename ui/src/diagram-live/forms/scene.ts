// What a sequence, a timeline and a comparison draw: where each box stands (the order of the file
// places them, never a hand) and what is drawn around them. Pure geometry, in the canvas's world.

import { boxHeight, boxWidth, wrapText } from '../box-size.ts';
import { type Positions, type Rect, union } from '../layout.ts';
import type { DrawnEdge, DrawnNode, Point } from '../model.ts';
import type { Route } from '../route.ts';

// The ground of a zone as a form draws it. `zone` may have several: a run of its boxes each.
export type Ground = {
  key: string;
  zone: string;
  rect: Rect;
  // A name written inside, centred; none where the form writes it as a heading of its own.
  named?: boolean;
};

export type Line = {
  key: string;
  from: Point;
  to: Point;
  kind: 'lifeline' | 'axis' | 'stem' | 'row' | 'branch';
};

export type Text = {
  key: string;
  kind: 'when' | 'row' | 'head' | 'period' | 'frame' | 'branch' | 'note';
  rect: Rect;
  text: string;
  // Of a frame: its kind, for the word that names it.
  frame?: 'loop' | 'either' | 'optional' | 'together';
  align?: 'centre';
  hue?: string | undefined;
};

export type Scene = {
  positions: Positions;
  grounds: Ground[];
  lines: Line[];
  dots: Point[];
  texts: Text[];
  // The areas of a sequence's frames, outer ones first.
  areas: { key: string; rect: Rect }[];
  // A sequence's messages, drawn where the order puts them; none where the router draws the lines.
  routes?: Map<string, Route>;
  // What stays at the top of the window while the rest is scrolled: boxes and texts, and the
  // strip of the world they take.
  heads: { boxes: ReadonlySet<string>; texts: ReadonlySet<string>; top: number; foot: number };
  bounds: Rect;
  // It runs from left to right: what stands further left is read first, not what stands higher.
  across?: boolean;
  // The smallest zoom it opens at: its smallest words are then SMALLEST px on screen.
  least: number;
};

// The size of a message's, a date's, a note's, a row's and a frame's words in the world (forms.css),
// about the width of one of their characters, and the least they may measure on screen.
export const WORD = { size: 15, line: 19, char: 7.7 } as const;
const SMALLEST = 12;
export const LEAST = SMALLEST / WORD.size;

export type Ordered = {
  nodes: readonly DrawnNode[];
  edges: readonly DrawnEdge[];
  zones: readonly { id: string; label: string; color?: string | undefined }[];
};

export const signOf = (e: Pick<DrawnEdge, 'mine' | 'mark'>): string => {
  if (e.mine.includes('removed')) return '× ';
  if (e.mine.length) return '';
  return e.mark === 'added' ? '+ ' : e.mark === 'removed' ? '− ' : e.mark === 'changed' ? '~ ' : '';
};

// The lines a text takes in a width, at about `char` px a character. Never cut.
export const linesIn = (text: string, width: number, char: number): string[] =>
  wrapText(text, Math.max(8, Math.floor(width / char)));

export const boxRect = (at: Point, node: DrawnNode): Rect => ({
  x: at.x,
  y: at.y,
  w: boxWidth(node),
  h: boxHeight(node),
});

// Runs of boxes of one zone, one after another in the file.
export function runsOf(nodes: readonly DrawnNode[]): { zone: string | undefined; ids: string[] }[] {
  const out: { zone: string | undefined; ids: string[] }[] = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (last && last.zone === n.zone) last.ids.push(n.id);
    else out.push({ zone: n.zone, ids: [n.id] });
  }
  return out;
}

// What stands besides the heads, in the order it is read (by a screen reader and by Tab), which
// is where it stands (their middles: a row's name stands half way down its first cell): each date
// before its box, each row's name before its cells.
export function inReading(
  scene: Scene,
  nodes: readonly DrawnNode[],
): ({ text: Text } | { node: DrawnNode })[] {
  const at = (x: number, y: number) => (scene.across ? [x, y] : [y, x]) as [number, number];
  return [
    ...scene.texts
      .filter((text) => !scene.heads.texts.has(text.key))
      .map((text) => ({
        item: { text },
        // Across, a date is read with its moment's box, over or under the line.
        at: at(
          text.rect.x + (scene.across ? text.rect.w / 2 : 0),
          scene.across ? 0 : text.rect.y + text.rect.h / 2,
        ),
      })),
    ...nodes
      .filter((node) => !scene.heads.boxes.has(node.id))
      .map((node) => {
        const p = scene.positions[node.id];
        const x = p ? p.x + (scene.across ? boxWidth(node) / 2 : 0) : 0;
        const y = p ? p.y + boxHeight(node) / 2 : 0;
        return { item: { node }, at: at(x, scene.across ? 1 : y) };
      }),
  ]
    .sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1])
    .map((x) => x.item);
}

export function boundsOf(
  scene: Omit<Scene, 'bounds' | 'least'>,
  nodes: readonly DrawnNode[],
  // Words that hang past everything drawn.
  more: readonly Rect[] = [],
): Rect {
  const rects: Rect[] = [
    ...more,
    ...nodes.flatMap((n) => {
      const p = Object.hasOwn(scene.positions, n.id) ? scene.positions[n.id] : undefined;
      return p ? [boxRect(p, n)] : [];
    }),
    ...scene.grounds.map((g) => g.rect),
    ...scene.areas.map((a) => a.rect),
    ...scene.texts.map((t) => t.rect),
    ...scene.lines.map((l) => ({
      x: Math.min(l.from.x, l.to.x),
      y: Math.min(l.from.y, l.to.y),
      w: Math.abs(l.to.x - l.from.x),
      h: Math.abs(l.to.y - l.from.y),
    })),
    ...[...(scene.routes?.values() ?? [])].flatMap((r) =>
      r.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })),
    ),
  ];
  return union(rects) ?? { x: 0, y: 0, w: 1, h: 1 };
}
