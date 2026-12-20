// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMotion, type Motion, type Stage } from './sides-motion.ts';

// A run with its pictures: the engine is driven here on a hand-made page whose boxes say where they
// stand (`data-r="left,top,width,height"`, which a picture keeps, as a clone of it would stand in a
// browser). The look of the move is checked on the real page (scripts/toast-check/lanes-run-check.mjs);
// here it is what a run leaves in the page and what it shows while it stands over the thread.

let frames: FrameRequestCallback[] = [];
let page: HTMLElement;
let gone = false;
let motion: Motion;
let finished: string[] = [];

const rows = 8;

function build() {
  const you = (i: number, extra = '') =>
    `<div data-k="${i}" data-r="0,${100 + i * 100},800,100"><div class="hb-row you" data-r="0,${100 + i * 100},800,100">` +
    `<i class="nd" data-r="10,${140 + i * 100},10,10"></i>` +
    `<div class="hb-body"><div class="hb-mine" data-r="40,${110 + i * 100},300,60">row ${i}${extra}</div></div>` +
    '</div></div>';
  page = document.createElement('div');
  page.innerHTML =
    '<div class="hb" data-sides="together"><div class="hb-main" data-r="0,0,800,500">' +
    '<div class="hb-chat" data-r="0,100,800,200"><div class="hb-flow" data-r="0,100,800,900">' +
    '<div class="hb-lanes" data-sides="together" data-r="0,100,800,900">' +
    '<svg class="ink"><g class="halos"><g class="gl"><circle r="3"/></g></g></svg>' +
    Array.from({ length: rows }, (_, i) => you(i, i === 1 ? '<textarea></textarea>' : '')).join(
      '',
    ) +
    '</div></div></div></div></div>';
  document.body.append(page);
}

const stage = (): Stage | null => {
  if (gone) return null;
  const q = (s: string) => page.querySelector<HTMLElement>(s);
  const [hb, main, chat, flow] = [q('.hb'), q('.hb-main'), q('.hb-chat'), q('.hb-flow')];
  return hb && main && chat && flow ? { hb, main, chat, flow } : null;
};
const layer = () => page.querySelector('.sd-layer');
const flush = () => {
  const now = frames;
  frames = [];
  for (const f of now) f(performance.now());
};

beforeEach(() => {
  gone = false;
  frames = [];
  finished = [];
  build();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [l = 0, t = 0, w = 0, h = 0] = (this.getAttribute('data-r') ?? '')
      .split(',')
      .map((x) => Number(x));
    return {
      left: l,
      top: t,
      width: w,
      height: h,
      right: l + w,
      bottom: t + h,
      x: l,
      y: t,
      toJSON: () => ({}),
    };
  });
  motion = createMotion(stage, (look) => finished.push(look));
});
afterEach(() => {
  motion.stop();
  page.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a run with its pictures', () => {
  it('stands over the thread while it moves, and the real rows wait under it', () => {
    motion.go('apart');
    expect(motion.running()).toBe(true);
    expect(layer()).not.toBeNull();
    expect(page.querySelector<HTMLElement>('[data-k="0"]')?.style.opacity).toBe('0');
  });

  it('ends when the thread is gone while it runs: no layer left, nothing dead', () => {
    motion.go('apart');
    expect(layer()).not.toBeNull();
    gone = true;
    flush();
    expect(motion.running()).toBe(false);
    expect(layer()).toBeNull();
    // the press is alive again
    gone = false;
    motion.go('apart');
    expect(motion.running()).toBe(true);
  });

  it('draws the light of yours only on the person’s last message, never on another row', () => {
    // the last row is far from the screen: its picture is not drawn, so no light is either
    motion.go('apart');
    expect(layer()?.querySelector('.halos .gl')).toBeNull();
  });

  it('draws the light of yours when the person’s last message is one of the pictures', () => {
    for (let i = 4; i < rows; i++) page.querySelector(`[data-k="${i}"]`)?.remove();
    motion.go('apart');
    expect(layer()?.querySelector('.halos .gl')).not.toBeNull();
  });

  it('keeps what is half typed in a row: the picture shows the words', () => {
    const real = page.querySelector('textarea');
    if (real) real.value = 'a half written answer';
    motion.go('apart');
    const pictures = [...(layer()?.querySelectorAll('textarea') ?? [])];
    expect(pictures.length).toBeGreaterThan(0);
    for (const t of pictures) expect(t.value).toBe('a half written answer');
  });

  it('ends at once when a row changes inside, as a new row does', () => {
    motion.go('apart');
    page.querySelector('[data-k="1"] .hb-mine')?.append(document.createTextNode(' more'));
    return Promise.resolve().then(() => {
      expect(motion.running()).toBe(false);
      expect(layer()).toBeNull();
      expect(finished).toEqual(['apart']);
    });
  });

  it('ends at once when what is typed in a row changes', () => {
    motion.go('apart');
    page.querySelector('textarea')?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(motion.running()).toBe(false);
  });
});
