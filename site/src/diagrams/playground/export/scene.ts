// The diagram as a list of drawing steps, rule for rule as the canvas's stylesheet draws it (live.css,
// looks.css), and a route's moment laid over it.

import type { Hue } from '../../../../../src/core/diagram-look.ts';
import { ICON_SET } from '../../../../../ui/src/diagram-live/icons.ts';
import type { DrawnEdge, DrawnNode, Point } from '../../../../../ui/src/diagram-live/model.ts';
import { groundOf } from '../../../../../ui/src/diagram-live/route.ts';
import { outlineAt, type Picture } from '../app/view.ts';
import type { OnRoute } from '../play/on-route.ts';
import { pointAt } from '../play/path.ts';
import type { Frame } from '../play/timeline.ts';
import { formGroundOps, formNameOps, formShapeOps, formWordOps } from './form.ts';
import { type Font, type FormWords, type Inside, widthOf } from './measure.tsx';
import { circle, type Op, rounded } from './ops.ts';
import { mix, type Paint } from './palette.ts';

export type Scene = { x: number; y: number; w: number; h: number; ops: Op[] };
export type Moment = { on: OnRoute; frame: Frame };

const PAD = 28;
const CAPTION_ROOM = 62;
const ICON_R = 15;
const QUIET_BOX = 0.28;
const QUIET_EDGE = 0.18;

const LABEL: Font = { family: 'serif', size: 12.5, weight: 400, italic: true };
const ZONE: Font = { family: 'serif', size: 17, weight: 400, italic: true };
const COUNT: Font = { family: 'mono', size: 11, weight: 400 };
const CAPTION: Font = { family: 'serif', size: 18, weight: 440 };

// The words of an arrow are bigger in a form (forms.css).
const labelFont = (picture: Picture): Font => (picture.drawn.form ? { ...LABEL, size: 15 } : LABEL);

// An arrow's words as they are written: the lines a sequence breaks them into, where they start and
// what each takes.
function wordsOf(picture: Picture, e: DrawnEdge) {
  const route = picture.routes.get(e.id);
  if (!route || !e.label) return undefined;
  const at = picture.labels.get(e.id) ?? route.label;
  const lines = route.lines ?? [e.label];
  const step = route.lines ? (route.lineHeight ?? 0) : 0;
  const font = labelFont(picture);
  return {
    start: route.anchor === 'start',
    x: at.x,
    y: at.y + 4 - (Math.max(1, lines.length) - 1) * (step / 2),
    step,
    font,
    lines: lines.map((text) => ({ text, wide: widthOf(text, font) })),
  };
}

// The picture's own measure, with room for a route's words when it has any.
export function boundsOf(picture: Picture, captions: boolean) {
  const rects = [...[...picture.boxes.values()].map(groundOf), ...picture.zones.values()];
  if (picture.scene) rects.push(picture.scene.bounds);
  for (const e of picture.drawn.edges) {
    const words = wordsOf(picture, e);
    if (!words) continue;
    const w = Math.max(...words.lines.map((l) => l.wide)) + 8;
    rects.push({
      x: words.start ? words.x - 4 : words.x - w / 2,
      y: words.y - 13,
      w,
      h: 18 + (words.lines.length - 1) * words.step,
    });
  }
  for (const route of picture.routes.values())
    for (const p of route.points) rects.push({ x: p.x, y: p.y, w: 0, h: 0 });
  const x = Math.floor(Math.min(...rects.map((r) => r.x)) - PAD);
  const y = Math.floor(Math.min(...rects.map((r) => r.y)) - PAD);
  return {
    x,
    y,
    w: Math.ceil(Math.max(...rects.map((r) => r.x + r.w)) + PAD) - x,
    h:
      Math.ceil(Math.max(...rects.map((r) => r.y + r.h)) + PAD) - y + (captions ? CAPTION_ROOM : 0),
  };
}

export function zoneOps(picture: Picture, paint: Paint): { ground: Op[]; names: Op[] } {
  const { drawn, zones, zoneHues, scene } = picture;
  if (scene)
    return {
      ground: formGroundOps(picture, scene, paint),
      names: formNameOps(picture, scene, paint),
    };
  const parent = new Map(drawn.zones.map((z) => [z.id, z.parent]));
  const held = new Map<string, number>();
  for (const n of drawn.nodes) {
    const seen = new Set<string>();
    for (let z = n.zone; z && !seen.has(z); z = parent.get(z)) {
      seen.add(z);
      held.set(z, (held.get(z) ?? 0) + 1);
    }
  }
  const ground: Op[] = [];
  const names: Op[] = [];
  for (const [id, r] of [...zones].sort((a, b) => b[1].w * b[1].h - a[1].w * a[1].h)) {
    const hue = zoneHues.get(id);
    ground.push({
      k: 'path',
      d: rounded(r.x, r.y, r.w, r.h, 22),
      fill: hue
        ? paint(mix('var(--hue-fill)', 50, 'transparent'), hue)
        : paint(mix('var(--well)', 58, 'transparent')),
      stroke: hue
        ? paint(mix('var(--hue-edge)', 34, 'var(--rule-2)'), hue)
        : paint('var(--rule-2)'),
      width: 1,
    });
    const label = drawn.zones.find((z) => z.id === id)?.label ?? '';
    const halo = {
      color: hue
        ? paint(mix('var(--hue-fill)', 50, 'var(--ground)'), hue)
        : paint(mix('var(--well)', 58, 'var(--ground)')),
      width: 7,
    };
    const x = r.x + 20;
    const wide = widthOf(label, ZONE);
    names.push(
      {
        k: 'text',
        x,
        y: r.y + 30,
        text: label,
        font: ZONE,
        fill: hue ? paint('var(--hue-ink)', hue) : paint('var(--ink-2)'),
        halo,
        wide,
      },
      {
        k: 'text',
        x: x + wide + 10,
        y: r.y + 30,
        text: `${held.get(id) ?? 0}`,
        font: COUNT,
        fill: paint('var(--ink-3)'),
        halo,
      },
    );
  }
  return { ground, names };
}

export function edgeOps(picture: Picture, e: DrawnEdge, paint: Paint): { line: Op[]; words: Op[] } {
  const route = picture.routes.get(e.id);
  if (!route) return { line: [], words: [] };
  const look = picture.arrows.get(e.id);
  const hue = look?.hue;
  const color = hue ? paint('var(--hue-edge)', hue) : paint('var(--lane)');
  const width = look?.thick ? 2.8 : hue ? 1.5 : 1.25;
  const dotted = look?.line === 'dotted';
  const dash =
    look?.line === 'dashed' ? [7, 5] : dotted ? (look?.thick ? [1, 6] : [1, 4.5]) : undefined;
  const start = route.points[0] as Point;
  const line: Op[] = [
    {
      k: 'path',
      d: route.d,
      stroke: color,
      width: dotted ? (look?.thick ? 3.2 : 1.8) : width,
      dash,
    },
    // a closed head is a solid one: a message that waits for its answer
    {
      k: 'path',
      d: route.head,
      stroke: color,
      width,
      ...(route.head.endsWith('Z') ? { fill: color } : {}),
    },
  ];
  // In a form an arrow has no ring where it leaves.
  if (!picture.drawn.form)
    line.push({
      k: 'path',
      d: circle(start.x, start.y, 2.6),
      fill: paint('var(--ground)'),
      stroke: color,
      width: hue ? 1.5 : 1.25,
    });
  const said = wordsOf(picture, e);
  const words: Op[] = (said?.lines ?? []).map((l, i) => ({
    k: 'text',
    x: said?.x ?? 0,
    y: (said?.y ?? 0) + i * (said?.step ?? 0),
    text: l.text,
    font: said?.font ?? LABEL,
    ...(said?.start ? {} : { anchor: 'middle' as const }),
    fill: hue ? paint('var(--hue-ink)', hue) : paint('var(--ink-2)'),
    halo: { color: paint('var(--ground)'), width: 8 },
    wide: l.wide,
  }));
  return { line, words };
}

const glyph = (d: string, x: number, y: number, size: number, stroke: string): Op => ({
  k: 'group',
  x,
  y,
  scale: size / 16,
  ops: [{ k: 'path', d, stroke, width: 1.25 }],
});

function boxOps(
  picture: Picture,
  node: DrawnNode,
  inside: Inside | undefined,
  paint: Paint,
  lit: { glow: number; ring: number },
): Op[] {
  const box = picture.boxes.get(node.id);
  if (!box) return [];
  const look = picture.dressed.get(node.id);
  const hue: Hue | undefined = look?.hue;
  const shape = look?.shape;
  const { outline, face, detail } = outlineAt(picture, node);
  const foreign = node.kind === 'external' && (shape === undefined || shape === 'rounded');
  const fill = hue ? 'var(--hue-fill)' : 'var(--sheet)';
  const edge = hue ? mix('var(--hue-edge)', 55, 'var(--rule-2)') : 'var(--rule-2)';
  const ops: Op[] = [];
  if (!foreign)
    ops.push({
      k: 'group',
      y: 2.5,
      opacity: 0.09,
      ops: [{ k: 'path', d: outline, fill: paint('var(--shadow)') }],
    });
  if (lit.ring > 0)
    ops.push({
      k: 'path',
      d: outline,
      stroke: paint('var(--you-wash)'),
      width: 14,
      opacity: lit.ring,
    });
  ops.push({
    k: 'path',
    d: outline,
    fill: paint(foreign && !hue ? 'var(--ground)' : fill, hue),
    stroke: paint(foreign ? 'var(--lane)' : edge, hue),
    width: 1,
    dash: foreign ? [5, 4] : undefined,
  });
  if (face)
    ops.push({
      k: 'path',
      d: face,
      fill: paint(mix(`var(${hue ? '--hue-edge' : '--lane'})`, 16, fill), hue),
      stroke: paint(edge, hue),
      width: 1,
    });
  if (detail) ops.push({ k: 'path', d: detail, stroke: paint(edge, hue), width: 1 });
  if (lit.glow > 0)
    ops.push({ k: 'path', d: outline, stroke: paint('var(--you)'), width: 2, opacity: lit.glow });

  const ink = paint(hue ? 'var(--hue-ink)' : 'var(--ink-2)', hue);
  const quiet = paint(hue ? 'var(--hue-ink)' : 'var(--ink-3)', hue);
  if (inside?.glyph && look?.icon) {
    const g = inside.glyph;
    ops.push(glyph(ICON_SET[look.icon].d, g.x, g.y, g.size, ink));
  }
  if (inside?.kind) {
    const k = inside.kind;
    ops.push({
      k: 'text',
      x: k.x,
      y: k.y,
      text: k.text,
      font: { family: 'sans', size: 9.5, weight: 600, spacing: 1.14 },
      fill: quiet,
    });
  }
  if (inside?.status) {
    const s = inside.status;
    ops.push({
      k: 'text',
      x: s.x,
      y: s.y,
      text: s.text,
      font: { family: 'mono', size: 10, weight: 400 },
      fill: quiet,
      wide: s.width,
    });
  }
  for (const line of inside?.title ?? [])
    ops.push({
      k: 'text',
      x: line.x,
      y: line.y,
      text: line.text,
      font: { family: 'serif', size: inside?.titleSize ?? 16.5, weight: 460 },
      fill: paint('var(--ink)'),
      wide: line.width,
    });
  return [{ k: 'group', x: box.x, y: box.y, ops }];
}

// How lit a box is at this moment: the most of its steps, and the ring on the one the eye is on.
export function litOf(moment: Moment, box: string): { glow: number; ring: number } {
  const { on, frame } = moment;
  let glow = 0;
  let ring = 0;
  for (const [i, step] of on.route.steps.entries()) {
    if (step.box !== box) continue;
    glow = Math.max(glow, frame.lit[i] ?? 0);
    if (i === frame.step) ring = frame.lit[i] ?? 0;
  }
  return { glow, ring };
}

// The lit way behind the traveller. It draws itself as the traveller goes, or, with none, fades in
// whole.
function trailOps(moment: Moment, paint: Paint): Op[] {
  return moment.on.legs.flatMap((leg, i): Op[] => {
    const p = moment.frame.trail[i] ?? 0;
    if (!leg || p <= 0) return [];
    const length = leg.trail.length;
    const cut = moment.frame.draws && p < 0.999;
    const dash = cut ? [length * p, length * 2] : undefined;
    // At the end the whole drawn way fades with everything else.
    const opacity = cut ? 1 : p;
    return [
      { k: 'path', d: leg.d, stroke: paint('var(--halo)'), width: 7, dash, opacity: 0.2 * opacity },
      { k: 'path', d: leg.d, stroke: paint('var(--you)'), width: 2, dash, opacity },
    ];
  });
}

// Where the traveller is: on its arrow; with no arrow between two boxes, above the box, and in a
// timeline near its end, clear of the date that stands over the middle.
export function iconSpot(picture: Picture, moment: Moment): Point | undefined {
  const { icon } = moment.frame;
  if (!icon) return undefined;
  const leg = moment.on.legs[icon.leg];
  if (leg) return pointAt(leg.trail, icon.p);
  const step = moment.on.route.steps[icon.leg + (icon.p > 0.5 ? 1 : 0)];
  const box = step && picture.boxes.get(step.box);
  if (!box) return undefined;
  const x = picture.drawn.form === 'timeline' ? box.x + box.w - 24 : box.x + box.w / 2;
  return { x, y: box.y };
}

// What moves over the drawing: the lit way, the quiet ring, the traveller.
export function travelOps(
  picture: Picture,
  moment: Moment,
  paint: Paint,
): { under: Op[]; over: Op[] } {
  const { frame, on } = moment;
  const over: Op[] = [];
  if (frame.pulse) {
    const id = on.route.steps[frame.pulse.step]?.box ?? '';
    const box = picture.boxes.get(id);
    const node = picture.drawn.nodes.find((x) => x.id === id);
    if (box && node) {
      const { p } = frame.pulse;
      const { outline } = outlineAt(picture, node);
      const grow = 1 + 0.16 * p;
      over.push({
        k: 'group',
        x: box.x + (box.w / 2) * (1 - grow),
        y: box.y + (box.h / 2) * (1 - grow) * 2.4,
        ops: [
          {
            k: 'group',
            scale: grow,
            ops: [
              {
                k: 'path',
                d: outline,
                stroke: paint('var(--you)'),
                width: 2,
                opacity: (1 - p) * 0.7,
              },
            ],
          },
        ],
      });
    }
  }
  const spot = iconSpot(picture, moment);
  const { icon } = frame;
  if (spot && icon && icon.size > 0.01 && icon.seen > 0.01) {
    over.push({
      k: 'group',
      name: 'traveller',
      x: spot.x,
      y: spot.y,
      scale: icon.size,
      opacity: icon.seen,
      ops: [
        {
          k: 'group',
          y: 3,
          opacity: 0.5,
          ops: [{ k: 'path', d: circle(0, 0, ICON_R), fill: paint('var(--shadow)') }],
        },
        {
          k: 'path',
          d: circle(0, 0, ICON_R),
          fill: paint('var(--sheet)'),
          stroke: paint('var(--you)'),
          width: 2,
        },
        glyph(ICON_SET[on.route.icon].d, -9, -9, 18, paint('var(--you-ink)')),
      ],
    });
  }
  return { under: trailOps(moment, paint), over };
}

function captionOps(
  bounds: { x: number; y: number; w: number; h: number },
  moment: Moment,
  paint: Paint,
): Op[] {
  const { words, wordsSeen } = moment.frame;
  if (!words || wordsSeen <= 0.01) return [];
  const room = bounds.w - 60;
  let text = words;
  while (text.length > 1 && widthOf(text, CAPTION) > room) text = `${text.slice(0, -2).trim()}…`;
  const wide = widthOf(text, CAPTION);
  const x = bounds.x + bounds.w / 2;
  const y = bounds.y + bounds.h - 52;
  return [
    {
      k: 'group',
      opacity: wordsSeen,
      ops: [
        {
          k: 'path',
          d: rounded(x - wide / 2 - 18, y, wide + 36, 36, 18),
          fill: paint('var(--sheet)'),
          stroke: paint('var(--rule-2)'),
          width: 1,
        },
        {
          k: 'text',
          x,
          y: y + 24,
          text,
          font: CAPTION,
          fill: paint('var(--ink)'),
          anchor: 'middle',
          wide,
        },
      ],
    },
  ];
}

export type SceneOptions = {
  background: boolean;
  moment?: Moment | undefined;
  // A form's dates, rows, headings, frames and notes, as measured.
  form?: readonly FormWords[] | undefined;
};

export function sceneOf(
  picture: Picture,
  inside: ReadonlyMap<string, Inside>,
  paint: Paint,
  { background, moment, form }: SceneOptions,
): Scene {
  const captions = !!moment?.on.route.steps.some((s) => s.text);
  const bounds = boundsOf(picture, captions);
  const ops: Op[] = [];
  if (background)
    ops.push({ k: 'ground', ...bounds, fill: paint('var(--ground)'), dot: paint('var(--dot)') });
  const zones = zoneOps(picture, paint);
  ops.push(...zones.ground);
  if (picture.scene) ops.push(...formShapeOps(picture.scene, paint));
  const words: Op[] = [];
  for (const e of picture.drawn.edges) {
    const drawn = edgeOps(picture, e, paint);
    const opacity = moment && !moment.on.edges.has(e.id) ? QUIET_EDGE : 1;
    ops.push({ k: 'group', opacity, ops: drawn.line });
    words.push({ k: 'group', opacity, ops: drawn.words });
  }
  const travel = moment ? travelOps(picture, moment, paint) : { under: [], over: [] };
  ops.push(...travel.under, ...words, ...zones.names);
  for (const n of picture.drawn.nodes) {
    const lit = moment ? litOf(moment, n.id) : { glow: 0, ring: 0 };
    ops.push({
      k: 'group',
      opacity: moment && !moment.on.boxes.has(n.id) ? QUIET_BOX : 1,
      ops: boxOps(picture, n, inside.get(n.id), paint, lit),
    });
  }
  ops.push(...formWordOps(form ?? [], paint));
  ops.push(...travel.over);
  if (moment) ops.push(...captionOps(bounds, moment, paint));
  return { ...bounds, ops };
}
