// The page's measures, in the page's own units.
//
// On a wide screen the page is zoomed (styles/zoom.css: `zoom` on the root, 1.5 at 3840 wide). The browser then lays the page
// out in a viewport that much narrower and draws it that much larger, and it answers every measure the page asks of it
// (where an element is, how far the page has scrolled, how wide the window is) in the screen's pixels, while the page's CSS,
// its inline styles and its SVG are written in the zoomed ones. Every script of the page draws in the page's coordinates
// from what it measures, so each measure is said here in them: what the page measures is what it draws.
//
// This module is the first import of every script of the landing. At zoom 1 (every screen up to 2199 wide) each of these
// answers is the browser's own, with nothing in between but the test of the zoom.
//
// What is left alone, because it already is in the units its asker wants: lengths of an element (offsetWidth, clientHeight,
// getComputedStyle), a frame's own document (it is laid out by itself), media queries (they ask the screen) and
// intersection ratios.

const root = document.documentElement;
const native = {
  innerWidth: Object.getOwnPropertyDescriptor(window, 'innerWidth'),
  innerHeight: Object.getOwnPropertyDescriptor(window, 'innerHeight'),
  scrollX: Object.getOwnPropertyDescriptor(window, 'scrollX'),
  scrollY: Object.getOwnPropertyDescriptor(window, 'scrollY'),
  pageXOffset: Object.getOwnPropertyDescriptor(window, 'pageXOffset'),
  pageYOffset: Object.getOwnPropertyDescriptor(window, 'pageYOffset'),
  devicePixelRatio: Object.getOwnPropertyDescriptor(window, 'devicePixelRatio'),
};
const widthGet = native.innerWidth?.get as () => number;
const rawWidth = () => widthGet.call(window);

let seen = -1;
let z = 1;
// The zoom the page has now (styles/zoom.css says it, in `--z`, and sets it on the root in the same step); it changes only when
// the window's width does.
export function zoom(): number {
  const w = rawWidth();
  if (w !== seen) {
    const said = getComputedStyle(root).getPropertyValue('--z');
    z = Number.parseFloat(said) || 1;
    // (until the stylesheet is in, and says it, ask again)
    if (said) seen = w;
  }
  return z;
}

// a property of the window, said in the page's units: `by` is what the browser's answer is divided by
function patch(name: keyof typeof native, by: (k: number) => number) {
  const d = native[name];
  const rawGet = d?.get;
  if (!rawGet) return;
  Object.defineProperty(window, name, {
    configurable: true,
    enumerable: true,
    get() {
      const v = rawGet.call(window) as number;
      const k = zoom();
      return k === 1 ? v : v / by(k);
    },
    set: d.set,
  });
}

// the window: its size, how far it has scrolled, and how many device pixels one of the page's pixels is
for (const name of [
  'innerWidth',
  'innerHeight',
  'scrollX',
  'scrollY',
  'pageXOffset',
  'pageYOffset',
] as const)
  patch(name, (k) => k);
patch('devicePixelRatio', (k) => 1 / k);

// the page's own scroll
for (const name of ['scrollTo', 'scroll', 'scrollBy'] as const) {
  const fn = window[name] as (...a: unknown[]) => void;
  (window as unknown as Record<string, unknown>)[name] = function (this: Window, ...a: unknown[]) {
    const k = zoom();
    if (k === 1) return fn.apply(this, a);
    const first = a[0];
    if (first && typeof first === 'object') {
      const o = { ...(first as ScrollToOptions) };
      if (o.top !== undefined) o.top *= k;
      if (o.left !== undefined) o.left *= k;
      return fn.call(this, o);
    }
    return fn.apply(
      this,
      a.map((v) => (typeof v === 'number' ? v * k : v)),
    );
  };
}

// the root element's own measures (the page's height, the window as it sees it)
for (const name of [
  'clientWidth',
  'clientHeight',
  'scrollWidth',
  'scrollHeight',
  'scrollTop',
  'scrollLeft',
] as const) {
  const d = Object.getOwnPropertyDescriptor(Element.prototype, name);
  const rawGet = d?.get;
  const rawSet = d?.set;
  if (!rawGet) continue;
  const scroll = name === 'scrollTop' || name === 'scrollLeft';
  Object.defineProperty(root, name, {
    configurable: true,
    get() {
      const v = rawGet.call(root) as number;
      return zoom() === 1 ? v : v / z;
    },
    set: scroll ? (v: number) => rawSet?.call(root, zoom() === 1 ? v : v * z) : undefined,
  });
}

// where things are
const rectOf = (r: DOMRectReadOnly, k: number) =>
  new DOMRect(r.x / k, r.y / k, r.width / k, r.height / k);
for (const proto of [Element.prototype, Range.prototype] as const) {
  const box = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function (this: Element & Range) {
    const r = box.call(this);
    const k = zoom();
    return k === 1 ? r : rectOf(r, k);
  };
  const boxes = proto.getClientRects;
  proto.getClientRects = function (this: Element & Range) {
    const rs = boxes.call(this);
    const k = zoom();
    return k === 1 ? rs : ([...rs].map((r) => rectOf(r, k)) as unknown as DOMRectList);
  };
}
