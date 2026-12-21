// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { coveredBy, type Probe } from './orb-cover.ts';
import { type Box, boxOf } from './orb-place.ts';

// What lies under the button's box: a page is drawn as elements with boxes, and the probe says what is
// painted at a point (the way `elementsFromPoint` does), so the rule runs without a layout engine.

type Thing = { el: Element; box: Box; text?: Box[] };
const things: Thing[] = [];
const make = (html: string, box: Box, text?: Box[]) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  const el = host.firstElementChild as Element;
  const thing: Thing = text ? { el, box, text } : { el, box };
  things.push(thing);
  return el;
};
const probe: Probe = {
  at: (x, y) =>
    things
      .filter(({ box: b }) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)
      .map((t) => t.el)
      .reverse(),
  lines: (el) => things.find((t) => t.el === el)?.text ?? [],
  rect: (el) => things.find((t) => t.el === el)?.box ?? boxOf(0, 0, 0, 0),
};
const covered = (b: Box, rows = true) => coveredBy(b, probe, rows, () => false);
const spot = boxOf(1200, 700, 140, 46);

describe('what the floating button may not stand over', () => {
  it('is free over the page’s empty ground, a container and padding', () => {
    things.length = 0;
    make('<div class="view"></div>', boxOf(0, 0, 1366, 768));
    make('<section class="panel"></section>', boxOf(100, 100, 1100, 600));
    expect(covered(spot)).toBe(0);
  });

  it('covers a button, a link and an input', () => {
    for (const html of ['<button>Aprobar</button>', '<a href="#x">CAM-1</a>', '<input />']) {
      things.length = 0;
      make(html, boxOf(1250, 710, 80, 30));
      expect(covered(spot)).toBe(1);
    }
  });

  it('covers a line of text where the line stands, not the paragraph’s empty corner', () => {
    things.length = 0;
    const line = boxOf(1100, 712, 300, 16);
    make('<p>Una línea de texto</p>', boxOf(1100, 640, 300, 120), [line]);
    expect(covered(spot)).toBe(1);
    // the same paragraph with its line above the button: the corner under it is free
    things.length = 0;
    make('<p>Una línea de texto</p>', boxOf(1100, 640, 300, 120), [boxOf(1100, 650, 300, 16)]);
    expect(covered(spot)).toBe(0);
  });

  it('counts a control once, however many points fall on it', () => {
    things.length = 0;
    make('<button>Aprobar</button>', boxOf(1190, 690, 170, 70));
    expect(covered(spot)).toBe(1);
  });

  it('counts a row that is one big link, on its empty padding too, and the text on it besides', () => {
    things.length = 0;
    make('<a href="#row">fila</a>', boxOf(0, 600, 1294, 168));
    expect(covered(spot)).toBe(1);
    // the gutter beyond the row is free
    expect(covered(boxOf(1302, 700, 36, 36))).toBe(0);
    make('<span>CAM-1 título</span>', boxOf(1250, 715, 90, 16), [boxOf(1250, 715, 90, 16)]);
    expect(covered(spot)).toBe(2);
  });

  it('may leave a row’s empty end out (tolerant), never its text, nor a small button or a field', () => {
    things.length = 0;
    make('<a href="#row">fila</a>', boxOf(0, 600, 1294, 168));
    expect(covered(spot, false)).toBe(0);
    make('<span>35 min</span>', boxOf(1250, 715, 40, 16), [boxOf(1250, 715, 40, 16)]);
    expect(covered(spot, false)).toBe(1);
    make('<button>Responder</button>', boxOf(1210, 704, 60, 24));
    expect(covered(spot, false)).toBe(2);
    make('<input />', boxOf(0, 690, 1294, 60));
    expect(covered(spot, false)).toBe(3);
  });

  it('never counts the button itself', () => {
    things.length = 0;
    make('<button class="ask-btn">Pídele algo</button>', spot);
    expect(coveredBy(spot, probe)).toBe(0);
  });
});
