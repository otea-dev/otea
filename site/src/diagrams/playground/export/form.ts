// What a sequence, a timeline and a comparison add to a file, rule for rule as their stylesheet
// draws it (forms.css and the canvas's zones): the geometry is the app's own (`picture.scene`), and
// the words stand where the app's own elements broke them (measure.tsx).

import type { Scene as FormScene, Line } from '../../../../../ui/src/diagram-live/forms/scene.ts';
import type { Picture } from '../app/view.ts';
import type { FormWords } from './measure.tsx';
import { circle, type Op, rounded } from './ops.ts';
import { mix, type Paint } from './palette.ts';

// The grounds of its zones: a column, a group of participants, a period.
export function formGroundOps(picture: Picture, scene: FormScene, paint: Paint): Op[] {
  return [...scene.grounds]
    .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h)
    .map(({ zone, rect: r }) => {
      const hue = picture.zoneHues.get(zone);
      return {
        k: 'path',
        d: rounded(r.x, r.y, r.w, r.h, Math.min(14, r.w / 2, r.h / 2)),
        fill: hue
          ? paint(mix('var(--hue-fill)', 50, 'transparent'), hue)
          : paint(mix('var(--well)', 58, 'transparent')),
        stroke: hue
          ? paint(mix('var(--hue-edge)', 34, 'var(--rule-2)'), hue)
          : paint('var(--rule-2)'),
        width: 1,
      };
    });
}

// The name a ground writes inside itself, shortened as the canvas shortens it.
export function formNameOps(picture: Picture, scene: FormScene, paint: Paint): Op[] {
  return scene.grounds.flatMap((g): Op[] => {
    if (!g.named) return [];
    const r = g.rect;
    const hue = picture.zoneHues.get(g.zone);
    const name = picture.drawn.zones.find((z) => z.id === g.zone)?.label ?? '';
    const most = Math.max(4, Math.floor((r.w - 14) / 6.8));
    return [
      {
        k: 'text',
        x: r.x + r.w / 2,
        y: r.h > 60 ? r.y + 22 : r.y + r.h / 2 + 5,
        text: name.length > most ? `${name.slice(0, most - 1)}…` : name,
        font: { family: 'serif', size: 15, weight: 400, italic: true },
        anchor: 'middle',
        fill: hue ? paint('var(--hue-ink)', hue) : paint('var(--ink-2)'),
        halo: { color: paint('var(--ground)'), width: 7 },
      },
    ];
  });
}

const LINES: Record<Line['kind'], { color: string; width: number; dash?: number[] }> = {
  lifeline: { color: mix('var(--lane)', 55, 'var(--rule-2)'), width: 1, dash: [3, 5] },
  axis: { color: 'var(--lane)', width: 2 },
  stem: { color: 'var(--lane)', width: 1 },
  branch: { color: 'var(--lane)', width: 1, dash: [6, 5] },
  row: { color: 'var(--rule-2)', width: 1 },
};

// The areas of its frames, its lines and the dots on the line of time.
export function formShapeOps(scene: FormScene, paint: Paint): Op[] {
  return [
    ...scene.areas.map(
      ({ rect: r }): Op => ({
        k: 'path',
        d: rounded(r.x, r.y, r.w, r.h, 14),
        fill: paint(mix('var(--well)', 55, 'transparent')),
        stroke: paint('var(--rule-2)'),
        width: 1,
      }),
    ),
    ...scene.lines.map(
      (l): Op => ({
        k: 'path',
        d: `M ${l.from.x} ${l.from.y} L ${l.to.x} ${l.to.y}`,
        stroke: paint(LINES[l.kind].color),
        width: LINES[l.kind].width,
        dash: LINES[l.kind].dash,
      }),
    ),
    ...scene.dots.map(
      (d): Op => ({
        k: 'path',
        d: circle(d.x, d.y, 4.5),
        fill: paint('var(--sheet)'),
        stroke: paint('var(--lane)'),
        width: 2,
      }),
    ),
  ];
}

// A note's card: its top right corner is the rounder one.
const card = (x: number, y: number, w: number, h: number): string =>
  `M ${x + 4} ${y} H ${x + w - 14} A 14 14 0 0 1 ${x + w} ${y + 14} V ${y + h - 4} ` +
  `A 4 4 0 0 1 ${x + w - 4} ${y + h} H ${x + 4} A 4 4 0 0 1 ${x} ${y + h - 4} V ${y + 4} ` +
  `A 4 4 0 0 1 ${x + 4} ${y} Z`;

// Dates, rows, headings, periods, frames and notes, over everything else.
export function formWordOps(words: readonly FormWords[], paint: Paint): Op[] {
  return words.flatMap(({ text, lines }): Op[] => {
    const { kind, rect: r } = text;
    const hue = text.hue as Parameters<Paint>[1];
    const ink =
      hue && (kind === 'head' || kind === 'period')
        ? paint('var(--hue-ink)', hue)
        : paint(kind === 'row' || kind === 'head' ? 'var(--ink)' : 'var(--ink-2)');
    const halo =
      kind === 'when'
        ? paint('var(--ground)')
        : kind === 'frame' || kind === 'branch'
          ? paint(mix('var(--well)', 55, 'var(--ground)'))
          : undefined;
    const box: Op[] =
      kind === 'note'
        ? [
            {
              k: 'path',
              d: card(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1),
              fill: paint('var(--sheet)'),
              stroke: paint('var(--rule-2)'),
              width: 1,
            },
          ]
        : [];
    return [
      ...box,
      ...lines.map(
        (line): Op => ({
          k: 'text',
          x: line.x,
          y: line.y,
          text: line.text,
          font: line.font,
          // the word that names a frame stands in full ink
          fill: line.named ? paint('var(--ink)') : ink,
          wide: line.width,
          ...(halo ? { halo: { color: halo, width: 6 } } : {}),
        }),
      ),
    ];
  });
}
