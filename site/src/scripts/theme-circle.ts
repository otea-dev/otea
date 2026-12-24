// The change of theme, the same on every page of the site and as the app's (ui/src/theme-dom.ts): the new theme grows
// as a circle from the pressed button, 820 ms, a lit line on its front (styles/theme-switch.css).

const root = document.documentElement;

// The line with its light that leads the circle, from the wide faint one to the thin one: width, opacity. It is
// drawn in the page, so the new theme's live picture holds it.
function ringAt(x: number, y: number) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'theme-ring');
  svg.setAttribute('aria-hidden', 'true');
  for (const [width, opacity] of [
    [11, 0.08],
    [5, 0.2],
    [1.6, 1],
  ]) {
    const circle = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ cx: x, cy: y, r: 0 })) circle.setAttribute(k, String(v));
    circle.setAttribute('stroke-width', String(width));
    circle.setAttribute('stroke-opacity', String(opacity));
    svg.append(circle);
  }
  document.body.append(svg);
  return svg;
}

// Changes the theme with `apply`, the circle growing from the middle of `from`; at once with nothing pressed, under
// reduced motion or without View Transitions.
export async function grow(apply: () => void, from?: Element): Promise<void> {
  if (
    !from ||
    !document.startViewTransition ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return apply();
  const box = from.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const timing = {
    duration: 820,
    easing: getComputedStyle(root).getPropertyValue('--o-settle').trim() || 'ease-out',
  };
  let ring: SVGSVGElement | undefined;
  root.classList.add('theme-switching');
  const turn = document.startViewTransition(() => {
    apply();
    ring = ringAt(x, y);
  });
  try {
    await turn.ready;
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { ...timing, pseudoElement: '::view-transition-new(root)' },
    );
    for (const circle of ring?.children ?? []) {
      const half = Number(circle.getAttribute('stroke-width')) / 2;
      circle.animate({ r: ['0px', `${r - half}px`] }, { ...timing, fill: 'forwards' });
    }
    // the light goes out as the circle arrives
    ring?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], {
      duration: timing.duration,
      fill: 'forwards',
    });
    await turn.finished;
  } catch {
    // skipped (the page was hidden): the theme is changed all the same
  } finally {
    ring?.remove();
    root.classList.remove('theme-switching');
  }
}
