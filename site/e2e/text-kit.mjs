// What can be said of a page's words as they stand on the screen, read in one go:
//   over   pairs of visible text lines, of different elements, lying over each other by more than a couple of px
//   cut    lines seen only in part: past the screen's side, or cut by a box that cannot be scrolled
//   faint  words whose colour does not stand out enough from the ground under them (WCAG: 4.5, or 3 when large)
//
// A line counts only while it is seen: effective opacity above 0.3, not hidden, not wholly clipped away, and
// not under something opaque that is not part of it. Words drawn in a picture are not read, and neither are
// those under `[data-text-ok]`.

// Runs in the page: everything it needs is inside it.
function read() {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  paint.canvas.width = paint.canvas.height = 1;
  // any CSS colour as [r, g, b, a]
  const rgba = (colour) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const ratio = (a, b) => {
    const [hi, lo] = [light(a), light(b)].sort((p, q) => q - p);
    return (hi + 0.05) / (lo + 0.05);
  };

  const meet = (a, b) => ({
    l: Math.max(a.l, b.l),
    t: Math.max(a.t, b.t),
    r: Math.min(a.r, b.r),
    b: Math.min(a.b, b.b),
  });
  const view = { l: 0, t: 0, r: document.documentElement.clientWidth, b: innerHeight };

  // What an element and everything round it do to its words: how much is left of them (opacity), what boxes
  // cut away (`cut` by those that cannot be scrolled, `rolled` by those that can), whether they are there.
  function chain(el) {
    let opacity = 1;
    let gone = false;
    let cut = view;
    let rolled = false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const c = getComputedStyle(n);
      opacity *= Number.parseFloat(c.opacity);
      if (c.display === 'none' || c.visibility === 'hidden') gone = true;
      if (n === document.body) continue;
      const roll = /auto|scroll/.test(`${c.overflowX} ${c.overflowY}`);
      rolled ||= roll;
      if (roll || /hidden|clip/.test(`${c.overflowX} ${c.overflowY}`)) {
        const q = n.getBoundingClientRect();
        cut = meet(cut, { l: q.left, t: q.top, r: q.right, b: q.bottom });
      }
    }
    return { opacity, gone, cut, rolled };
  }

  // a picture, or a box with a ground of its own or drawn behind its words (the header's, once something is
  // under it)
  const opaque = (n) => {
    if (/^(IMG|CANVAS|VIDEO)$/.test(n.tagName)) return true;
    const c = getComputedStyle(n);
    if (rgba(c.backgroundColor)[3] >= 0.9 || c.backdropFilter !== 'none') return true;
    const behind = getComputedStyle(n, '::before');
    return (
      behind.content !== 'none' &&
      Number(behind.opacity) >= 0.9 &&
      rgba(behind.backgroundColor)[3] >= 0.9
    );
  };

  // whether something opaque lies over the element at a point, from the top down to the element itself
  const covered = (el, x, y) => {
    for (const hit of document.elementsFromPoint(x, y)) {
      if (hit === el || el.contains(hit) || hit.contains(el)) return false;
      if (chain(hit).opacity >= 0.9 && opaque(hit)) return true;
    }
    return false;
  };

  // The ground under an element: its own and its ancestors' colours laid over one another; none when a
  // picture or a drawing lies under its words.
  const groundOf = (el, x, y) => {
    if (document.elementsFromPoint(x, y).some((n) => /^(IMG|CANVAS|VIDEO)$/.test(n.tagName)))
      return undefined;
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      // (words may stand outside the box that holds them: that box is no ground of theirs)
      const q = n.getBoundingClientRect();
      if (
        n !== document.body &&
        n !== document.documentElement &&
        (x < q.left || x > q.right || y < q.top || y > q.bottom)
      )
        continue;
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 0.99) break;
    }
    let ground = [255, 255, 255];
    for (const layer of layers.reverse()) ground = over(layer, ground);
    return ground;
  };

  const name = (el) =>
    [el.parentElement, el]
      .filter(Boolean)
      .map(
        (n) =>
          n.tagName.toLowerCase() +
          [...n.classList]
            .slice(0, 2)
            .map((c) => `.${c}`)
            .join(''),
      )
      .join('>');

  // what lies over what is asked of the browser's hit test, which skips what takes no pointer
  const hits = document.head.appendChild(document.createElement('style'));
  hits.textContent = '* { pointer-events: auto !important }';

  const lines = [];
  const cut = [];
  const faint = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    const el = node.parentElement;
    if (!text || !el || el.closest('script, style, noscript, [data-text-ok], .sr')) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible') continue;
    const around = chain(el);
    if (around.gone || around.opacity <= 0.3) continue;
    const size = Number.parseFloat(style.fontSize) || 12;
    range.selectNodeContents(node);
    for (const q of range.getClientRects()) {
      if (q.width < 2 || q.height < 2) continue;
      // the glyphs' height, centred on the line box
      const h = Math.min(q.height, size * 0.72);
      const cy = q.top + q.height / 2;
      const whole = { l: q.left, t: cy - h / 2, r: q.right, b: cy + h / 2 };
      const box = meet(whole, around.cut);
      if (box.r - box.l < 2 || box.b - box.t < 2) continue;
      const x = (box.l + box.r) / 2;
      const y = (box.t + box.b) / 2;
      if (covered(el, x, y)) continue;
      lines.push({ el, text: text.slice(0, 40), box });
      // past the top or the bottom of the screen is only where the reader is: the sides never scroll
      // (a drawing on its canvas goes on past the sides, and a finger moves it: its own words only)
      const moved = !!el.closest('.dl-world');
      const sides = !moved && (whole.l < box.l - 1 || whole.r > box.r + 1);
      const boxed =
        (whole.t < box.t - 2 && box.t > view.t + 1) || (whole.b > box.b + 2 && box.b < view.b - 1);
      // (a line that ends in an ellipsis says that it goes on)
      const elided = [el, el.parentElement].some(
        (n) => getComputedStyle(n).textOverflow === 'ellipsis',
      );
      if (!around.rolled && !elided && (sides || boxed))
        cut.push(`${name(el)} «${text.slice(0, 40)}»`);
      if (around.opacity < 0.99 || el.closest('[disabled], [aria-disabled="true"]')) continue;
      const ground = groundOf(el, x, y);
      if (!ground) continue;
      const ink = rgba(el instanceof SVGElement ? style.fill : style.color);
      const large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700);
      const got = ratio(over(ink, ground), ground);
      if (got < (large ? 3 : 4.5)) faint.set(`${name(el)} «${text.slice(0, 40)}»`, +got.toFixed(2));
    }
  }

  const collisions = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      if (a.el === b.el) continue;
      const ox = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
      const oy = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
      if (ox <= 2.5 || oy <= 2.5) continue;
      const x = Math.max(a.box.l, b.box.l) + ox / 2;
      const y = Math.max(a.box.t, b.box.t) + oy / 2;
      if (covered(a.el, x, y) || covered(b.el, x, y)) continue;
      collisions.push(`${name(a.el)} «${a.text}»  OVER  ${name(b.el)} «${b.text}»`);
    }
  }
  hits.remove();
  return {
    over: collisions,
    cut,
    faint: [...faint].map(([at, got]) => `${at} ${got}:1`),
    lines: lines.length,
  };
}

export const readText = (page) => page.evaluate(read);
