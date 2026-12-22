import { clamp, P } from '../views/hablar/sides-cord.ts';
import { anim } from './anim.ts';
import { cordWay, ring } from './line.ts';

// A decision that was answered: its outline borders it as the lanes' cord passes, the block gathers
// into a dot of the person's colour, and the dot goes to its place. Only the dot moves across the
// page: no line joins the two. Everything is a copy laid over the page, taking no click and no focus,
// and gone when it ends or is stopped.

const DOT = 10;
export const OUTLINE_MS = 240;
export const GATHER_AT = 180;
export const GATHER_MS = 260;
export const TRAVEL_MS = 340;
// From the start to the dot standing in its place.
export const ARRIVES_MS = GATHER_AT + GATHER_MS + TRAVEL_MS;

export type Point = { x: number; y: number };
export type Box = Point & { w: number; h: number };

// The border uncovered from the left, the top leading and the foot trailing.
function outlineFrames(w: number, h: number): Keyframe[] {
  const way = cordWay(0, h, (y) => 250 * clamp(y / (h || 1)) ** P.curve, 32);
  return way.frames.map((q) => ({
    clipPath: `polygon(-4px -4px, ${way.axis
      .map((y, k) => {
        const at = q[k] ?? 0;
        const top = k === 0 ? -4 : k === way.axis.length - 1 ? h + 4 : y;
        return `${(at * (w + 8) - 4).toFixed(1)}px ${top.toFixed(1)}px`;
      })
      .join(', ')}, -4px ${h + 4}px)`,
  }));
}

export function gather(o: {
  // The page's root: the copy is placed in it, so it scrolls with the page.
  host: HTMLElement;
  // The copy of the decision, and where it stood in the host.
  card: HTMLElement;
  box: Box;
  // Where the dot goes, in the host, read when it sets off. Null: it settles where it formed.
  target: () => Point | null;
  // The dot is in its place.
  landed?: () => void;
}): () => void {
  const { host, card, box } = o;
  const anims: Animation[] = [];
  const temps: Element[] = [];
  let over = false;
  const stop = () => {
    over = true;
    for (const a of anims) a.cancel();
    for (const el of temps) el.remove();
  };

  const el = (className: string, parent: Element) => {
    const made = document.createElement('div');
    made.className = className;
    parent.appendChild(made);
    return made;
  };
  const wrap = el('o-gather', host);
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('inert', '');
  Object.assign(wrap.style, {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.w}px`,
    height: `${box.h}px`,
  });
  temps.push(wrap);
  wrap.appendChild(card);
  const fill = el('o-gather-fill', wrap);
  const edge = el('o-gather-edge', wrap);

  anims.push(anim(edge, outlineFrames(box.w, box.h), OUTLINE_MS, 'linear'));
  const cx = Math.max(0, (box.w - DOT) / 2);
  const cy = Math.max(0, (box.h - DOT) / 2);
  const gathered = anim(
    wrap,
    [
      { clipPath: 'inset(-4px -4px -4px -4px round 14px)' },
      // A radius past the dot's own, so that what gathers is round well before it arrives.
      { clipPath: `inset(${cy}px ${cx}px ${cy}px ${cx}px round 60px)` },
    ],
    GATHER_MS,
    'glide',
    GATHER_AT,
  );
  anims.push(
    gathered,
    // Its colour comes once it is small: a whole card never flashes.
    anim(fill, [{ opacity: 0 }, { opacity: 1 }], GATHER_MS * 0.6, 'drift', GATHER_AT + 80),
  );

  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  gathered.finished.then(
    () => {
      if (over) return;
      const dot = el('o-gather-dot', host);
      dot.setAttribute('aria-hidden', 'true');
      temps.push(dot);
      wrap.remove();
      const to = o.target() ?? centre;
      const at = (p: Point) => `translate(${p.x - DOT / 2}px, ${p.y - DOT / 2}px)`;
      const goes = anim(
        dot,
        [{ transform: at(centre) }, { transform: at(to) }],
        TRAVEL_MS,
        'glide',
      );
      anims.push(goes);
      goes.finished.then(
        () => {
          if (over) return;
          o.landed?.();
          const here = ring(host, to.x, to.y, 28);
          temps.push(here.el);
          anims.push(here.anim);
          const out = anim(dot, [{ opacity: 1 }, { opacity: 0 }], 240, 'drift', 120, 'forwards');
          anims.push(out);
          out.finished.then(
            () => dot.remove(),
            () => dot.remove(),
          );
        },
        () => undefined,
      );
    },
    () => undefined,
  );
  return stop;
}
