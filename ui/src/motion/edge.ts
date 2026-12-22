import { Cord, clamp, P } from '../views/hablar/sides-cord.ts';
import { C } from './curves.ts';
import { type CordRun, cordRun } from './line.ts';
import { reduced } from './reduced.ts';

// A panel from the right is uncovered by its own left edge, which is the lanes' cord: the top leads
// and the foot follows. The panel already stands at its place and size; only its clip moves, and the
// line is drawn on the edge while it does.

const NS = 'http://www.w3.org/2000/svg';
const OPEN_LAG = 180;
const CLOSE_LAG = 100;

export type EdgeSweep = {
  open(): void;
  // Resolves true once it is gone, false when it was opened again meanwhile.
  close(): Promise<boolean>;
  dispose(): void;
};

export function edgeSweep(node: HTMLElement): EdgeSweep {
  let run: CordRun | null = null;
  let svg: SVGSVGElement | null = null;
  let paths: SVGPathElement[] = [];
  let w = 0;
  let h = 0;

  const unline = () => {
    svg?.remove();
    svg = null;
    paths = [];
  };

  const line = () => {
    if (svg) return;
    const style = getComputedStyle(node);
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'o-edge');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.style.position = style.position || 'fixed';
    svg.style.zIndex = String((Number(style.zIndex) || 0) + 1);
    paths = ['glow', 'ink'].map((name) => {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', name);
      svg?.appendChild(path);
      return path;
    });
    node.parentElement?.appendChild(svg);
  };

  const draw = (cord: Cord) => {
    const points = Array.from(cord.axis, (y, k) => [w * (1 - (cord.q[k] ?? 0)), y] as const);
    node.style.clipPath = `polygon(100% 0px, ${points
      .map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`)
      .join(', ')}, 100% 100%)`;
    const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    for (const path of paths) path.setAttribute('d', d);
  };

  // Read once per gesture: the panel has a handle and the window can change while it stands.
  const measure = () => {
    w = node.offsetWidth;
    const height = node.offsetHeight;
    if (!run || height !== h) {
      const at = run?.cord.q[0] ?? 0;
      run?.stop();
      h = height;
      run = cordRun(new Cord(0, h, at), draw);
    }
    return run;
  };

  const lag = (ms: number) => (y: number) => ms * clamp(y / (h || 1)) ** P.curve;

  return {
    open() {
      // A close still holds its last frame on the panel: nothing of it outlives the reopening.
      for (const a of node.getAnimations?.() ?? []) a.cancel();
      if (reduced()) {
        node.style.clipPath = '';
        node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
        // The edge lights once where it stands.
        w = node.offsetWidth;
        h = node.offsetHeight;
        unline();
        line();
        for (const path of paths) path.setAttribute('d', `M0 0V${h}`);
        const lit = svg;
        lit
          ?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: C.drift })
          .finished.then(
            () => lit.remove(),
            () => lit.remove(),
          );
        return;
      }
      const cord = measure();
      line();
      cord.aim(1, lag(OPEN_LAG)).then((done) => {
        if (!done) return;
        node.style.clipPath = '';
        unline();
      });
    },
    close() {
      if (reduced()) {
        unline();
        const going = node.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 160,
          easing: C.drift,
          fill: 'forwards',
        });
        return going.finished.then(
          () => true,
          () => false,
        );
      }
      const cord = measure();
      line();
      return cord
        .aim(0, lag(CLOSE_LAG), (c) => c.q.every((q) => q < 0.012))
        .then((done) => {
          if (done) unline();
          return done;
        });
    },
    dispose() {
      run?.stop();
      unline();
    },
  };
}
