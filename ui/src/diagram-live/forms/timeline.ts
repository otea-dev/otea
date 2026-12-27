// A timeline: a line of time with each box at its moment, in the file's order; the zones are the
// periods, written on the line. Across on the desk while it reads in one window, down on a phone
// or when it is long.

import { boxHeight } from '../box-size.ts';
import { BOX, type Positions, setSpot } from '../layout.ts';
import {
  boundsOf,
  LEAST,
  type Line,
  linesIn,
  type Ordered,
  runsOf,
  type Scene,
  WORD,
} from './scene.ts';

export const TIME = {
  // Past this many moments the line goes down on the desk too: across, it would not fit a window
  // at the size its words read.
  across: 10,
  // Up to this many the boxes all stand under the line; past it they take turns over and under.
  oneSide: 4,
  step: 132,
  wideStep: 240,
} as const;

export const timelineDown = (count: number, narrow: boolean): boolean =>
  narrow || count > TIME.across;

export function timelineScene(view: Ordered, narrow: boolean): Scene {
  return timelineDown(view.nodes.length, narrow) ? down(view) : across(view);
}

function across({ nodes, zones }: Ordered): Scene {
  const two = nodes.length > TIME.oneSide;
  const step = two ? TIME.step : TIME.wideStep;
  const wide = two ? TIME.step - 8 : BOX.w;
  const banded = nodes.some((n) => n.zone && zones.some((z) => z.id === n.zone));
  // Half the line's height: a band where periods are written on it.
  const half = banded ? 17 : 1;
  const positions: Positions = {};
  const lines: Line[] = [];
  const dots: Scene['dots'] = [];
  const texts: Scene['texts'] = [];
  const grounds: Scene['grounds'] = [];
  const rowsOf = (text: string) => linesIn(text, wide - 6, WORD.char).length;
  // One height for the moments of a side, so their boxes stand in line.
  const most = Math.max(0, ...nodes.map((n) => (n.when ? rowsOf(n.when) : 0))) * WORD.line;
  const gap = most ? most + 16 : 26;
  nodes.forEach((n, i) => {
    const x = i * step + BOX.w / 2;
    const above = two && i % 2 === 0;
    const h = boxHeight(n);
    const top = above ? -half - gap - h : half + gap;
    setSpot(positions, n.id, { x: x - BOX.w / 2, y: top });
    const side = above ? -1 : 1;
    dots.push({ x, y: side * half });
    lines.push({
      key: `stem:${n.id}`,
      from: { x, y: side * half },
      to: { x, y: above ? top + h : top },
      kind: 'stem',
    });
    if (n.when) {
      const tall = rowsOf(n.when) * WORD.line;
      const at = above ? -half - 8 - tall : half + 8;
      texts.push({
        key: `when:${n.id}`,
        kind: 'when',
        rect: { x: x - wide / 2, y: at, w: wide, h: tall },
        text: n.when,
        align: 'centre',
      });
    }
  });
  const first = BOX.w / 2 - step / 2;
  const last = (nodes.length - 1) * step + BOX.w / 2 + step / 2;
  lines.unshift({ key: 'axis', from: { x: first, y: 0 }, to: { x: last, y: 0 }, kind: 'axis' });
  let at = 0;
  for (const [i, run] of runsOf(nodes).entries()) {
    if (run.zone && zones.some((z) => z.id === run.zone))
      grounds.push({
        key: `${run.zone}:${i}`,
        zone: run.zone,
        rect: {
          x: first + at * step + 2,
          y: -half,
          w: run.ids.length * step - 4,
          h: half * 2,
        },
        named: true,
      });
    at += run.ids.length;
  }
  return { ...finish(nodes, positions, grounds, lines, dots, texts), across: true };
}

function down({ nodes, zones }: Ordered): Scene {
  const positions: Positions = {};
  const lines: Line[] = [];
  const dots: Scene['dots'] = [];
  const texts: Scene['texts'] = [];
  const grounds: Scene['grounds'] = [];
  const x = 30;
  let y = 0;
  for (const [i, run] of runsOf(nodes).entries()) {
    const zone = zones.find((z) => z.id === run.zone);
    const top = y;
    if (zone) {
      const rows = linesIn(zone.label, BOX.w, 9).length;
      texts.push({
        key: `period:${i}`,
        kind: 'period',
        rect: { x, y, w: BOX.w, h: rows * 22 },
        text: zone.label,
        hue: zone.color,
      });
      y += rows * 22 + 8;
    }
    for (const id of run.ids) {
      const n = nodes.find((node) => node.id === id) as (typeof nodes)[number];
      if (n.when) {
        const tall = linesIn(n.when, BOX.w, WORD.char).length * WORD.line;
        texts.push({
          key: `when:${id}`,
          kind: 'when',
          rect: { x, y, w: BOX.w, h: tall },
          text: n.when,
        });
        dots.push({ x: 0, y: y + WORD.line / 2 });
        y += tall + 6;
      } else dots.push({ x: 0, y: y + BOX.h / 2 });
      setSpot(positions, id, { x, y });
      lines.push({
        key: `stem:${id}`,
        from: { x: 0, y: dots[dots.length - 1]?.y ?? y },
        to: { x: x - 10, y: dots[dots.length - 1]?.y ?? y },
        kind: 'stem',
      });
      y += boxHeight(n) + 22;
    }
    if (zone)
      grounds.push({
        key: `${zone.id}:${i}`,
        zone: zone.id,
        rect: { x: -8, y: top, w: 16, h: y - top - 14 },
      });
  }
  lines.unshift({ key: 'axis', from: { x: 0, y: -6 }, to: { x: 0, y: y - 12 }, kind: 'axis' });
  return finish(nodes, positions, grounds, lines, dots, texts);
}

function finish(
  nodes: Ordered['nodes'],
  positions: Positions,
  grounds: Scene['grounds'],
  lines: Line[],
  dots: Scene['dots'],
  texts: Scene['texts'],
): Scene {
  const scene = {
    positions,
    grounds,
    lines,
    dots,
    texts,
    areas: [],
    heads: { boxes: new Set<string>(), texts: new Set<string>(), top: 0, foot: 0 },
  };
  return { ...scene, bounds: boundsOf(scene, nodes), least: LEAST };
}
