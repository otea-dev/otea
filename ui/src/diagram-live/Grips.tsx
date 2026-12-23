// The handles of the one arrow chosen: its two ends, its stretches, its turns, the places for a new
// turn and its words. Each is a button with a name, so the keyboard shapes the arrow too; the
// pointer is the canvas's, which reads `data-grip`.

import { t } from '../i18n/i18n.ts';
import {
  addBreak,
  type Hand,
  moveEnd,
  moveRun,
  moveTurn,
  pathOf,
  removeTurn,
  type Trace,
} from './hand.ts';
import type { Point } from './model.ts';
import type { Route } from './route.ts';
import type { Side } from './shapes.ts';

export type Grip =
  | { t: 'run'; i: number }
  | { t: 'turn'; k: number }
  | { t: 'break'; i: number }
  | { t: 'end'; end: 'from' | 'to' }
  | { t: 'label' };

export const gripName = (g: Grip): string =>
  g.t === 'run' || g.t === 'break'
    ? `${g.t}:${g.i}`
    : g.t === 'turn'
      ? `turn:${g.k}`
      : g.t === 'end'
        ? `end:${g.end}`
        : 'label';

export function gripOf(name: string): Grip {
  const [kind, at] = name.split(':');
  if (kind === 'run' || kind === 'break') return { t: kind, i: Number(at) };
  if (kind === 'turn') return { t: 'turn', k: Number(at) };
  if (kind === 'end') return { t: 'end', end: at === 'to' ? 'to' : 'from' };
  return { t: 'label' };
}

// Where along its stretch the place for a new turn stands.
const BREAK_AT = 0.76;
// Lengths on screen under which a stretch has no handle, and no place for a new turn.
const RUN_FROM = 30;
const BREAK_FROM = 104;

const between = (p: Point, q: Point, f: number): Point => ({
  x: p.x + (q.x - p.x) * f,
  y: p.y + (q.y - p.y) * f,
});

// The hand with turn `k` taken out, when the arrow can do without it. A double click on a turn is
// the canvas's to hear (it holds the pointer), so it asks here too.
export function withoutTurn(trace: Trace, hand: Hand | undefined, k: number): Hand | undefined {
  const next = removeTurn(trace, k);
  return next && { ...hand, path: pathOf(next.points, next.from, next.to, next.a, next.b) };
}

type Props = {
  route: Route;
  // The path being shaped and the hand it belongs to.
  trace: Trace;
  hand: Hand | undefined;
  // Where the words are, when it has any.
  words: Point | undefined;
  wordsWide: number;
  from: string;
  to: string;
  // How far the camera is: the handles keep their size on screen.
  k: number;
  onShape: (hand: Hand | undefined) => void;
  onRefused: (text: string) => void;
};

const STEPS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

export function Grips({
  route,
  trace,
  hand,
  words,
  wordsWide,
  from,
  to,
  k,
  onShape,
  onRefused,
}: Props) {
  const points = route.points;
  const path = () => hand?.path ?? pathOf(trace.points, trace.from, trace.to, trace.a, trace.b);
  const commit = (next: Trace) =>
    onShape({ ...hand, path: pathOf(next.points, next.from, next.to, next.a, next.b) });

  const keys = (grip: Grip) => (e: React.KeyboardEvent) => {
    // Delete here is the turn's, never the arrow's.
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      if (grip.t === 'turn') drop(grip.k);
      return;
    }
    const way = STEPS[e.key];
    if (!way || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : 1;
    const dx = way.x * step;
    const dy = way.y * step;
    if (grip.t === 'turn') {
      const at = trace.points[grip.k] as Point;
      commit(moveTurn(trace, grip.k, { x: at.x + dx, y: at.y + dy }));
    } else if (grip.t === 'run' || grip.t === 'break') {
      const p = trace.points[grip.i] as Point;
      const q = trace.points[grip.i + 1] as Point;
      const level = Math.abs(p.y - q.y) < 0.5;
      // Only across the stretch: along it there is nothing to move.
      const across = level ? way.y : way.x;
      if (!across) return;
      const c = level ? p.y : p.x;
      if (grip.t === 'run') commit(moveRun(trace, grip.i, c + across * step));
      // A new turn is made wide enough to be seen and taken.
      else commit(addBreak(trace, grip.i, between(p, q, BREAK_AT), c + across * 22));
    } else if (grip.t === 'end') {
      onShape({ ...hand, path: nudged(trace, path(), grip.end, way, step) });
    } else {
      const along = (way.x || way.y) * (e.shiftKey ? 0.1 : 0.02);
      const now = hand?.label ?? 0.5;
      onShape({ ...hand, label: Math.max(0, Math.min(1, now + along)) });
    }
  };

  const drop = (turn: number) => {
    const next = withoutTurn(trace, hand, turn);
    if (next) onShape(next);
    else onRefused(t('live.hand.needed'));
  };

  const grip = (g: Grip, at: Point, label: string, more?: Record<string, unknown>) => (
    <button
      key={gripName(g)}
      type="button"
      className="dl-grip"
      data-grip={gripName(g)}
      data-kind={g.t}
      style={{ left: at.x, top: at.y }}
      aria-label={label}
      title={label}
      onKeyDown={keys(g)}
      {...more}
    />
  );

  const runs = points.length - 1;
  const first = points[0] as Point;
  const last = points[points.length - 1] as Point;
  // Under the whole arrow and its two boxes, so the way back to the automatic path covers none.
  const xs = points.map((p) => p.x);
  const { a, b } = trace;
  const chip = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: Math.max(...points.map((p) => p.y), a.y + a.h, b.y + b.h),
  };
  // No handle stands on the words.
  const written = (p: Point) =>
    !!words &&
    Math.abs(p.x - words.x) < wordsWide / 2 + 10 / k &&
    Math.abs(p.y - words.y) < 10 + 8 / k;

  return (
    <div className="dl-grips">
      {points.slice(0, -1).map((p, i) => {
        const q = points[i + 1] as Point;
        const long = (Math.abs(q.x - p.x) + Math.abs(q.y - p.y)) * k;
        const lie = Math.abs(p.y - q.y) < 0.5 ? 'level' : 'upright';
        const name = { at: i + 1, of: runs };
        // A stretch all under the words keeps its handle all the same, unseen, for the keyboard.
        const run = [0.5, 0.3, 0.7].map((f) => between(p, q, f)).find((s) => !written(s));
        const middle = run ?? between(p, q, 0.5);
        const spot = [BREAK_AT, 1 - BREAK_AT]
          .map((f) => between(p, q, f))
          .find((s) => !written(s) && Math.hypot(s.x - middle.x, s.y - middle.y) * k > 20);
        return [
          long >= RUN_FROM
            ? grip({ t: 'run', i }, middle, t('live.hand.run', name), {
                'data-lie': lie,
                'data-under': run ? undefined : '',
              })
            : null,
          long >= BREAK_FROM && spot
            ? grip({ t: 'break', i }, spot, t('live.hand.break', name), { 'data-lie': lie })
            : null,
        ];
      })}
      {points
        .slice(1, -1)
        .map((p, i) =>
          grip({ t: 'turn', k: i + 1 }, p, t('live.hand.turn', { at: i + 1, of: runs - 1 })),
        )}
      {grip({ t: 'end', end: 'from' }, first, t('live.hand.from', { name: from }))}
      {grip({ t: 'end', end: 'to' }, last, t('live.hand.to', { name: to }))}
      {words
        ? grip({ t: 'label' }, words, t('live.hand.label'), {
            style: { left: words.x, top: words.y, width: wordsWide },
          })
        : null}
      {hand?.path || hand?.label !== undefined ? (
        <button
          type="button"
          className="dl-grip-auto"
          data-grip-auto
          style={{ left: chip.x, top: chip.y }}
          onClick={() => onShape(undefined)}
        >
          {t('live.hand.auto')}
        </button>
      ) : null}
    </div>
  );
}

// An end moved with the keys: along its side, over a corner to the next one, or straight to the
// side the key points at.
function nudged(
  trace: Trace,
  path: ReturnType<typeof pathOf>,
  end: 'from' | 'to',
  way: Point,
  step: number,
) {
  const box = end === 'from' ? trace.a : trace.b;
  const { side, at } = path[end];
  const level = side === 'l' || side === 'r';
  const along = level ? way.y : way.x;
  const half = (s: Side) => (s === 'l' || s === 'r' ? box.h : box.w) / 2 - 8;
  // A point well out from a side, `off` along it, is read back as that place.
  const out = (s: Side, off: number): Point => {
    const x = box.x + box.w / 2;
    const y = box.y + box.h / 2;
    if (s === 'l') return { x: x - box.w * 2, y: y + off };
    if (s === 'r') return { x: x + box.w * 2, y: y + off };
    if (s === 't') return { x: x + off, y: y - box.h * 2 };
    return { x: x + off, y: y + box.h * 2 };
  };
  let next: Side = side;
  let off = at + along * step;
  if (!along) next = way.x > 0 ? 'r' : way.x < 0 ? 'l' : way.y > 0 ? 'b' : 't';
  else if (Math.abs(off) > half(side)) {
    next = level ? (along > 0 ? 'b' : 't') : along > 0 ? 'r' : 'l';
    // Over the corner: at the near end of the next side.
    off = (side === 'r' || side === 'b' ? 1 : -1) * half(next);
  }
  if (!along) off = 0;
  return moveEnd(path, end, out(next, off), trace.a, trace.b);
}
