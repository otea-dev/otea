// A step on the drawing: what takes part stands out, the datum's label rides the arrows' own
// strokes, and the camera brings what the step names into view. It lies in the canvas's world, so
// it pans and zooms with it, and it only reads the drawing: nothing of it is changed or kept.

import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { reduced } from '../../motion/reduced.ts';
import { READABLE } from '../camera.ts';
import type { CanvasHandle } from '../DiagramCanvas.tsx';
import type { DiagramFile } from '../format.ts';
import { type Rect, union } from '../layout.ts';
import type { Point } from '../model.ts';
import { type Actor, type Chip, type Geometry, storyScript, TIMES } from './script.ts';
import type { Story } from './useStory.ts';
import './story.css';

// The label's room, from its words (story.css sets its type): one line, or the old name over the new.
export const chipSize = (chip: Chip) => {
  const chars = Math.max(chip.name.length, chip.before?.length ?? 0);
  return { w: Math.round(chars * 7.8) + 30, h: chip.before === undefined ? 30 : 52 };
};

// The stroke of an arrow as it is drawn, as points close enough to ride.
function strokeOf(world: Element, edge: string): Point[] | undefined {
  const path = world.querySelector<SVGPathElement>(
    `.dl-edge[data-id="${CSS.escape(edge)}"] .dl-line`,
  );
  if (!path) return undefined;
  const long = path.getTotalLength?.() ?? 0;
  if (!long) return undefined;
  const steps = Math.min(120, Math.max(2, Math.ceil(long / 8)));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const p = path.getPointAtLength((long * i) / steps);
    return { x: p.x, y: p.y };
  });
}

const around = (p: Point, { w, h }: { w: number; h: number }): Rect => ({
  x: p.x - w / 2,
  y: p.y - h / 2,
  w,
  h,
});

// Under this width the drawing's window is a phone's.
const NARROW = 520;

// A label grows as the drawing shrinks, as story.css draws it: its room in the world at the zoom
// `k`, less on a phone, where there is less to give.
export const chipRoom = (chip: Chip, k: number, phone: boolean) => {
  const by = Math.min(2, Math.max(1, (phone ? 0.75 : 0.9) / k));
  const { w, h } = chipSize(chip);
  return { w: w * by, h: h * by };
};

const padded = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  w: r.w + by * 2,
  h: r.h + by * 2,
});

const at = (x: number, y: number) => `translate(${x}px, ${y}px)`;

export function StoryLayer({
  story,
  canvas,
  form,
  drawing,
}: {
  story: Story;
  canvas: RefObject<CanvasHandle | null>;
  form: DiagramFile['view'];
  // Changes when the drawing is laid out again: the places are read anew.
  drawing: unknown;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{ run: number; actors: Actor[]; total: number }>();
  const moving = useRef<Animation[]>([]);
  const opening = useRef(true);
  const mode = useRef(story.mode);
  mode.current = story.mode;
  const { frame, run, took } = story;
  const sequence = form === 'sequence';

  // What takes part. Written on the drawing's own elements, on every render: they may be new.
  useLayoutEffect(() => {
    const view = layer.current?.closest<HTMLElement>('.dl-view');
    if (!view || !frame) return;
    view.setAttribute('data-story', '');
    const nodes = new Set(frame.nodes);
    const edges = new Set(frame.edges);
    for (const el of view.querySelectorAll<HTMLElement>('.dl-box[data-id]'))
      el.toggleAttribute('data-told', nodes.has(el.dataset.id as string));
    for (const el of view.querySelectorAll('.dl-edge[data-id]'))
      el.toggleAttribute('data-told', edges.has(el.getAttribute('data-id') as string));
  });
  // Left: the drawing as it was, and seen from where it was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the player opens
  useLayoutEffect(() => {
    const view = layer.current?.closest<HTMLElement>('.dl-view');
    const back = canvas.current?.keep();
    return () => {
      back?.();
      view?.removeAttribute('data-story');
      for (const el of view?.querySelectorAll('[data-told]') ?? []) el.removeAttribute('data-told');
    };
  }, []);

  // The step's labels and where the camera goes, once the arrows stand.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `run` and `drawing` ask for it again
  useLayoutEffect(() => {
    const world = layer.current?.parentElement;
    if (!world || !frame) return;
    let timer = 0;
    const strokes = new Map<string, Point[] | undefined>();
    // A timeline's dates and the titles of zones and columns stand over the boxes.
    const titled = form === 'compare' || !!world.querySelector('.dl-zone');
    const geo: Geometry = {
      sequence,
      ...(form === 'timeline' ? { rest: 'below' } : titled ? { rest: 'corner' } : {}),
      box: (id) => canvas.current?.boxRect(id),
      worded: (id) => !!world.querySelector(`.dl-edge[data-id="${CSS.escape(id)}"] .dl-label`),
      taken: (own) => [
        ...[...world.querySelectorAll<SVGGraphicsElement>('.dl-label')].flatMap((el) => {
          const r = el.getBBox?.();
          return r?.width ? [{ x: r.x, y: r.y, w: r.width, h: r.height }] : [];
        }),
        ...[...world.querySelectorAll<HTMLElement>('.dl-box[data-id]')].flatMap((el) => {
          const id = el.dataset.id as string;
          const rect = id === own ? undefined : canvas.current?.boxRect(id);
          return rect ? [{ ...rect, box: true as const }] : [];
        }),
      ],
      stroke: (id) => {
        if (!strokes.has(id)) strokes.set(id, strokeOf(world, id));
        return strokes.get(id);
      },
    };
    const view = world.closest<HTMLElement>('.dl-view');
    const narrow = (view?.clientWidth ?? 0) < NARROW;
    const phone = !!world.closest('[data-phone]');
    // The zoom the step is read at: a narrow window's may go down to the least that reads.
    const zoom = narrow ? READABLE : 1 / (Number(world.style.getPropertyValue('--ik')) || 1);
    const size = (chip: Chip) => chipRoom(chip, zoom, phone);
    const script = storyScript(frame, geo, size);
    took(reduced() ? 0 : script.total);
    setShown({ run, ...script });

    const place = () => {
      const bar = world.closest('.dl-root')?.querySelector<HTMLElement>('.ds-bar');
      // Over the drawing, its height is room the camera leaves; under it (a still picture), none.
      const over = bar && getComputedStyle(bar).position !== 'relative';
      const bottom = (over ? bar.offsetHeight : 0) + 24;
      const boxes = sequence ? [] : frame.nodes.flatMap((id) => geo.box(id) ?? []);
      const lines = frame.edges.flatMap((id) => {
        const points = geo.stroke(id);
        const box = points && union(points.map((p) => ({ ...p, w: 0, h: 0 })));
        // A message's words stand over its line.
        return box ? [sequence ? { ...box, y: box.y - 34, h: box.h + 34 } : box] : [];
      });
      const rest = script.actors.map((a) => around(a.keys.at(-1) as Point, size(a)));
      const seen = rest.filter((_, i) => script.actors[i]?.keys.at(-1)?.o);
      // Beside its box a label may not fit a narrow window at the usual size: it goes smaller.
      const least = narrow ? READABLE : undefined;
      const heads = sequence && !lines.length ? frame.nodes.flatMap((id) => geo.box(id) ?? []) : [];
      const all = union([...boxes, ...lines, ...seen, ...heads]);
      // As it opens, the whole drawing above the player, where it can all be read at once.
      const whole = canvas.current?.whole();
      if (opening.current) {
        opening.current = false;
        // With the room each step asks round what it names, so no step moves it again.
        // In a sequence a label rests past the last lifeline: its room on the sides too.
        const side = sequence ? 110 : 0;
        const room = whole && padded({ ...whole, x: whole.x - side, w: whole.w + side * 2 }, 26);
        const wide = room && union([room, ...seen]);
        if (wide && canvas.current?.show(wide, { bottom, try: true })) return;
        const drawn = whole && union([padded(whole, 26), ...seen]);
        if (drawn && canvas.current?.show(drawn, { bottom, try: true })) return;
      }
      if (!all) return;
      // Too far apart to read at once: it starts where the datum leaves and goes with it.
      const travel = !reduced() && script.total > 0 && frame.beats.some((b) => b.t === 'travel');
      const fits = canvas.current?.show(padded(all, narrow ? 8 : 24), {
        bottom,
        try: travel,
        least,
      });
      if (fits !== false || !travel) return;
      const going = script.actors.at(-1);
      if (!going) return;
      // What happens before the last run (a change at the box it leaves) is seen first.
      const before = union([...rest.slice(0, -1), around(going.keys[0] as Point, size(going))]);
      const last = union(rest.slice(-1));
      if (!before || !last) return;
      canvas.current?.show(padded(before, 100), { bottom });
      const leaves = (going.keys[0] as Point & { t: number }).t + TIMES.fade;
      timer = window.setTimeout(() => {
        if (mode.current !== 'paused')
          canvas.current?.show(padded(last, 100), {
            bottom,
            ms: Math.max(900, script.total - leaves),
          });
      }, leaves);
    };
    // A frame later: a player that stands under the drawing has by then taken its room from it,
    // and the canvas has measured what is left.
    let next = requestAnimationFrame(() => {
      next = requestAnimationFrame(place);
    });
    return () => {
      cancelAnimationFrame(next);
      window.clearTimeout(timer);
    };
  }, [frame, run, drawing, form]);

  const reached = useRef<{ run: number | undefined; at: number }>({ run: undefined, at: 0 });
  // The motion: one animation each over the step's one clock, transform and opacity alone.
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el || !shown?.total || reduced()) return;
    const animations: Animation[] = [];
    const { total } = shown;
    for (const actor of shown.actors) {
      const chip = el.querySelector<HTMLElement>(`[data-key="${CSS.escape(actor.key)}"]`);
      if (!chip?.animate) continue;
      const first = actor.keys[0] as Actor['keys'][number];
      const keys = [{ ...first, t: 0, o: 0 }, ...actor.keys].map((k) => ({
        offset: Math.min(1, k.t / total),
        transform: at(k.x, k.y),
        opacity: k.o,
      }));
      animations.push(chip.animate(keys, { duration: total, fill: 'backwards' }));
      // The new name comes in under the old one.
      const now = actor.appears === undefined ? null : chip.querySelector('.ds-now');
      if (now)
        animations.push(
          now.animate(
            [
              { opacity: 0, transform: 'translateY(-7px)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              duration: TIMES.change / 2,
              delay: (actor.appears as number) + TIMES.change / 2,
              easing: 'cubic-bezier(.25, 1, .5, 1)',
              fill: 'backwards',
            },
          ),
        );
    }
    // Laid out anew half way (the window changed): the step goes on from where it was.
    const { run: was, at: time } = reached.current;
    if (was === shown.run) for (const a of animations) a.currentTime = time;
    moving.current = animations;
    if (mode.current === 'paused') for (const a of animations) a.pause();
    return () => {
      reached.current = { run: shown.run, at: Number(animations[0]?.currentTime ?? 0) };
      for (const a of animations) a.cancel();
    };
  }, [shown]);

  // Held where it is, and on again from there.
  useLayoutEffect(() => {
    for (const a of moving.current) {
      if (story.mode === 'paused') a.pause();
      else if (a.playState === 'paused') a.play();
    }
  }, [story.mode]);

  return (
    <div ref={layer} className="ds-layer" aria-hidden="true">
      {shown?.actors.map((actor) => {
        const end = actor.keys.at(-1) as Actor['keys'][number];
        return (
          <div
            // A step shown again gets new labels, so its motion starts from nothing.
            key={`${shown.run}:${actor.key}`}
            className="ds-at"
            data-key={actor.key}
            style={{ transform: at(end.x, end.y), opacity: end.o }}
          >
            <span className="ds-chip" data-kind={actor.before === undefined ? 'one' : 'pair'}>
              {actor.before === undefined ? null : <span className="ds-was">{actor.before}</span>}
              <span className="ds-now">
                {actor.before === undefined ? null : (
                  <svg viewBox="0 0 10 12" width="10" height="12" aria-hidden="true">
                    <path d="M5 1.5v8M2 6.8 5 10l3-3.2" />
                  </svg>
                )}
                {actor.name}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
