// The screens of a frame are the app's own HTML captured at one width (390), so what the app draws to a measure of its own
// (the route of a task, an SVG sized by script) keeps that measure when the frame stands in a panel narrower than a phone
// (326 px at 390 wide, 296 at 360: the landing's phone panels). Such a drawing is made to fit its room, as the app's own
// would: its width is the room, its height follows, and its words keep the size they have (the drawing is smaller, the
// letters are not).
const NATIVE = new WeakMap<Element, number>();

function fit(doc: Document) {
  for (const svg of doc.querySelectorAll<SVGSVGElement>('svg.route')) {
    const w = Number(svg.getAttribute('width')) || 0;
    const room = svg.parentElement?.clientWidth ?? 0;
    if (!w || !room) continue;
    const k = Math.min(1, room / w);
    svg.style.width = k < 1 ? '100%' : '';
    svg.style.height = k < 1 ? 'auto' : '';
    for (const t of svg.querySelectorAll<SVGTextElement>('text')) {
      if (!NATIVE.has(t)) NATIVE.set(t, Number.parseFloat(getComputedStyle(t).fontSize) || 11);
      const base = NATIVE.get(t) as number;
      t.style.fontSize = k < 1 ? `${(base / k).toFixed(2)}px` : '';
    }
  }
}

// kept fitted as the screens change and as the frame is resized
export function keepFitted(root: HTMLElement) {
  const doc = root.ownerDocument;
  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fit(doc);
    });
  };
  new MutationObserver(later).observe(root, { childList: true, subtree: true });
  addEventListener('resize', later);
  later();
}
