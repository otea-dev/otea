// How the canvas shows a change of the whole picture (a first look, another round, a change undone):
// boxes settle where they belong, what is new comes in, what left dims. Lines never travel: the
// old stroke fades where it was and the new one fades in where it is.

import { anim } from '../motion/anim.ts';
import { reduced } from '../motion/reduced.ts';
import { LARGE, type Rect } from './layout.ts';

export type Snapshot = {
  stage: string;
  boxes: Map<string, { x: number; y: number; mark: string }>;
  edges: Map<string, { d: string; mark: string }>;
  zones: Map<string, Rect>;
};

const alike = <T>(a: Map<string, T>, b: Map<string, T>) =>
  a.size === b.size && [...a].every(([id, v]) => JSON.stringify(b.get(id)) === JSON.stringify(v));

// The same picture drawn again (what was laid out being saved, say) is no change to show: showing
// it would cut short the one that is running.
export const unchanged = (a: Snapshot, b: Snapshot) =>
  a.stage === b.stage &&
  alike(a.boxes, b.boxes) &&
  alike(a.edges, b.edges) &&
  alike(a.zones, b.zones);

const q = (root: Element, selector: string, id: string) =>
  root.querySelector<SVGElement | HTMLElement>(`${selector}[data-id="${CSS.escape(id)}"]`);

// What is running is over, and the strokes that were fading out are gone with it.
export const settle = (root: Element) => {
  for (const a of root.getAnimations({ subtree: true })) a.cancel();
  for (const ghost of root.querySelectorAll('.dl-was-line')) ghost.remove();
};

// The first look: zones, then the boxes from left to right, then what joins them.
export function arrive(root: Element, now: Snapshot): void {
  if (reduced()) {
    anim(root, [{ opacity: 0 }, { opacity: 1 }], 160, 'drift', 0, 'backwards');
    return;
  }
  // A large one is there at once: only what joins the boxes fades in, as one layer.
  if (now.boxes.size > LARGE) {
    for (const wires of root.querySelectorAll('.dl-wires'))
      anim(wires, [{ opacity: 0 }, { opacity: 1 }], 320, 'drift', 0, 'backwards');
    return;
  }
  const xs = [...now.boxes.values()].map((b) => b.x);
  const left = Math.min(...xs);
  const wide = Math.max(1, Math.max(...xs) - left);
  for (const zone of root.querySelectorAll('.dl-zone'))
    anim(zone, [{ opacity: 0 }, { opacity: 1 }], 520, 'drift', 0, 'backwards');
  for (const [id, b] of now.boxes) {
    const el = q(root, '.dl-box', id);
    if (!el) continue;
    const delay = 80 + ((b.x - left) / wide) * 420;
    anim(
      el,
      [
        { opacity: 0, translate: '0 10px' },
        { opacity: getComputedStyle(el).opacity, translate: '0 0' },
      ],
      560,
      'settle',
      delay,
      'backwards',
    );
  }
  for (const edge of root.querySelectorAll('.dl-edge'))
    anim(edge, [{ opacity: 0 }, { opacity: 1 }], 480, 'drift', 640, 'backwards');
}

// From one picture to the next. Times in ms for another round: what left dims (0), what stays moves
// (200), what is new comes in (560), the lines that changed (840), the words that say so (940). What
// the person does in the same round answers four times as fast.
export function change(root: Element, was: Snapshot, now: Snapshot): void {
  settle(root);
  const quick = was.stage === now.stage;
  const after = (ms: number) => (quick ? ms / 4 : ms);
  const move = quick ? 420 : 760;
  const fade = (el: Element, delay: number, T = 360) =>
    anim(
      el,
      [{ opacity: 0 }, { opacity: getComputedStyle(el).opacity }],
      T,
      'drift',
      after(delay),
      'backwards',
    );
  if (reduced()) {
    for (const el of root.querySelectorAll('.dl-box, .dl-edge, .dl-zone, .dl-tag, .dl-pin'))
      fade(el, 0, 160);
    return;
  }
  for (const [id, b] of now.boxes) {
    const el = q(root, '.dl-box', id);
    if (!el) continue;
    const old = was.boxes.get(id);
    // Nothing to show for it: not even its style is read, which adds up over hundreds of boxes.
    if (old && old.x === b.x && old.y === b.y && old.mark === b.mark) continue;
    const full = getComputedStyle(el).opacity;
    if (!old) {
      anim(
        el,
        [
          { opacity: 0, scale: '0.92' },
          { opacity: full, scale: '1' },
        ],
        quick ? 360 : 620,
        'settle',
        after(560),
        'backwards',
      );
    } else {
      if (old.x !== b.x || old.y !== b.y)
        anim(
          el,
          [
            { transform: `translate(${old.x}px, ${old.y}px)` },
            { transform: `translate(${b.x}px, ${b.y}px)` },
          ],
          move,
          'settle',
          after(200),
          'backwards',
        );
      if (b.mark === 'removed' && old.mark !== 'removed')
        anim(el, [{ opacity: 1 }, { opacity: full }], 420, 'drift', 0, 'backwards');
      else if (old.mark === 'removed' && b.mark !== 'removed')
        anim(el, [{ opacity: 0.5 }, { opacity: full }], 420, 'drift', after(200), 'backwards');
    }
    if (!old || old.mark !== b.mark) {
      for (const tag of el.querySelectorAll('.dl-tag, .dl-was, .dl-pin'))
        anim(
          tag,
          [
            { opacity: 0, translate: '0 4px' },
            { opacity: 1, translate: '0 0' },
          ],
          420,
          'settle',
          after(940),
          'backwards',
        );
    }
  }
  const under = root.querySelector('.dl-under');
  for (const [id, e] of now.edges) {
    // Its lines and its words are drawn in two places.
    const halves = [...root.querySelectorAll(`.dl-edge[data-id="${CSS.escape(id)}"]`)];
    if (!halves.length) continue;
    const old = was.edges.get(id);
    if (old && old.d === e.d && old.mark === e.mark) continue;
    if (old && old.d !== e.d && under) {
      const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      ghost.setAttribute('class', 'dl-was-line');
      ghost.setAttribute('d', old.d);
      under.append(ghost);
      const out = anim(ghost, [{ opacity: 1 }, { opacity: 0 }], 300, 'drift', after(120));
      out.onfinish = () => ghost.remove();
    }
    for (const el of halves)
      if (old && old.d === e.d) {
        // The same line, another standing (it was taken out, or its words changed).
        anim(
          el,
          [{ opacity: 1 }, { opacity: getComputedStyle(el).opacity }],
          420,
          'drift',
          0,
          'backwards',
        );
      } else fade(el, old ? 760 : 840, 460);
  }
  for (const [id, r] of now.zones) {
    // Its ground and its name are drawn in two places.
    for (const zone of root.querySelectorAll(`.dl-zone[data-zone="${CSS.escape(id)}"]`)) {
      const old = was.zones.get(id);
      if (!old) {
        fade(zone, 400, 520);
        continue;
      }
      if (old.x === r.x && old.y === r.y && old.w === r.w && old.h === r.h) continue;
      const rect = zone.querySelector('rect');
      const box = (z: Rect) => ({
        x: `${z.x}px`,
        y: `${z.y}px`,
        width: `${z.w}px`,
        height: `${z.h}px`,
      });
      if (rect) anim(rect, [box(old), box(r)], move, 'settle', after(200), 'backwards');
      for (const text of zone.querySelectorAll('text'))
        anim(
          text,
          [{ translate: `${old.x - r.x}px ${old.y - r.y}px` }, { translate: '0px 0px' }],
          move,
          'settle',
          after(200),
          'backwards',
        );
    }
  }
}
