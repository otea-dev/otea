// The landing's intro. It starts at second zero with the wordmark «otea»; t, e and a fold in
// perspective toward the o, which leaves the mark (the o with its dot); the mark fades into the
// assistant's real orb; and next to the orb the assistant says what Otea does, typed letter by letter
// as real Hablar turns. A click, a key or a scroll skips it, and reduced motion shows the end.
//
// The pieces are the app's own, imported and not copied: the orb's drawing, loop and states, the
// motion curves, the node glyphs and the lane light, plus Hablar's markup and stylesheets. What is
// written here is only the choreography.
import './zoom.ts';
import { lightMarkup } from '../../../ui/src/lanes/light.ts';
import { C } from '../../../ui/src/motion/curves.ts';
import { createOrbLoop, type LoopHost, readPalette } from '../../../ui/src/orb/orb-loop.ts';
import { type SayData, sayMarkup } from '../say.ts';
import { pageData } from './markup.ts';

type Data = SayData & {
  lang: string;
  letters: [string, string, string];
  downloadFor: string;
  also: Record<string, string>;
  copied: string;
};

const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) =>
  r.querySelector(s) as T;
const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) =>
  [...r.querySelectorAll(s)] as T[];
const root = document.documentElement;
const NS = 'http://www.w3.org/2000/svg';
const data = pageData<Data>('intro');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ── install block: the download button names the visitor's system; the command copies ── */
(() => {
  const ua = navigator.userAgent || '';
  // A phone or tablet cannot run the desktop app: its user agent still says «Mac» (iOS, and iPadOS
  // in desktop mode, which is told apart by its touch points) or «Linux» (Android).
  const touch = /Mac/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  const mobile = /iPhone|iPad|iPod|Android/i.test(ua) || touch;
  // (ChromeOS says «X11» too and cannot run the desktop app: it, like any system not recognised, gets the generic button)
  const os =
    mobile || /CrOS/i.test(ua)
      ? ''
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac/i.test(ua)
          ? 'macOS'
          : /Linux|X11/i.test(ua)
            ? 'Linux'
            : '';
  if (os) {
    $('#os').textContent = data.downloadFor.replace('{os}', os);
    $('#also').textContent = data.also[os] ?? $('#also').textContent;
  }
  // the visitor's system, marked in the install's list of installers (a node in the person's blue)
  if (os) $(`[data-os="${os}"]`)?.setAttribute('data-here', '');
  if (mobile) {
    $<HTMLAnchorElement>('#download').href = '#install';
    $('#phone-note').hidden = false;
    // a phone has no terminal to paste the npm command into
    $('#npm').hidden = true;
  }
  // a command to copy: its icon turns into a check for a moment, and a screen reader is told
  for (const b of $$('[data-copy]')) {
    let back: ReturnType<typeof setTimeout> | undefined;
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy ?? '');
      } catch {}
      b.setAttribute('data-copied', '');
      const say = b.nextElementSibling?.matches('[role="status"]') ? b.nextElementSibling : null;
      if (say) say.textContent = data.copied;
      clearTimeout(back);
      back = setTimeout(() => {
        b.removeAttribute('data-copied');
        if (say) say.textContent = '';
      }, 1600);
    });
  }
})();

/* ── the one orb loop (orb-loop.ts), with a clock we can set to a phase of the logo's 14.2 s cycle ── */
let OFF = 0;
const host: LoopHost = {
  now: () => performance.now() + OFF,
  request: (fn) => requestAnimationFrame((t) => fn(t + OFF)),
  cancel: (id) => cancelAnimationFrame(id),
  hidden: () => document.hidden,
  reduced,
  onVisibility(fn) {
    document.addEventListener('visibilitychange', fn);
    return () => document.removeEventListener('visibilitychange', fn);
  },
  onMotion(fn) {
    const m = matchMedia('(prefers-reduced-motion: reduce)');
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  },
  onTheme(fn) {
    const o = new MutationObserver(fn);
    o.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    const s = matchMedia('(prefers-color-scheme: dark)');
    s.addEventListener('change', fn);
    return () => {
      o.disconnect();
      s.removeEventListener('change', fn);
    };
  },
  palette: readPalette,
};
const loop = createOrbLoop(host);

/* ── elements and geometry ── */
const stage = $('#stage');
const slot = $('#slot');
const mark = $<SVGSVGElement>('#mark');
const letters = $('#letters');
const canvas = $<HTMLCanvasElement>('#orb');
const content = $('#content');
const hero = $('#hero');
const GL = [
  { x0: 613, x1: 938.7 },
  { x0: 972.6, x1: 1498.5 },
  { x0: 1544.7, x1: 2080.4 },
]; // t e a, in the logo's font units
const OX = 305.5; // the o's centre, font units
const OY = -265.6;
const PADK = 1.5; // the orb's canvas, as a multiple of the size its ring is drawn for

// The mark is drawn larger than its slot (the stylesheet's --orb-k): the slot keeps the room the layout gives it, and the
// ring, which is what the eye holds, takes more of it, so the hero's mark has the presence of the one thing with soul.
const orbK = () => Number.parseFloat(getComputedStyle(stage).getPropertyValue('--orb-k')) || 1;

function geo() {
  const sr = stage.getBoundingClientRect();
  const sl = slot.getBoundingClientRect();
  const Cs = sl.width;
  const K = orbK();
  return {
    C: Cs,
    K,
    cx: sl.left - sr.left + Cs / 2,
    cy: sl.top - sr.top + Cs / 2,
    u: (0.27 * Cs * K) / 206,
    sw: sr.width,
  };
}

/* ── timing helpers: one token per run; every wait and animation goes through them ── */
let tok = 0;
let playing = false;
let anims: Animation[] = [];
const sleep = (ms: number, my: number) =>
  new Promise<boolean>((res) => setTimeout(() => res(my === tok), ms));
function A(el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions) {
  const a = el.animate(frames, { fill: 'both', ...opts });
  anims.push(a);
  return a;
}
const cancelAnims = () => {
  for (const a of anims) a.cancel();
  anims = [];
};

/* ── the orb ── */
let orbOff: (() => void) | null = null;
let orbMark: { ctx: CanvasRenderingContext2D; size: number; small: boolean } | null = null;
function orbStart(ph: number) {
  if (orbOff) return;
  OFF = ph * 1000 - performance.now();
  const g = geo();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // The drawing (orb-draw.ts) lays out for a square of side C and lets its aura run to 0.65 C from the
  // centre: inside a canvas of side C that is cut flat at 0.5 C. So the canvas is larger than C, the
  // drawing is shifted into its middle, and the aura reaches zero well inside the edge.
  const S = g.C * g.K; // the size the mark is drawn for
  const P = Math.round(S * PADK);
  const pad = (P - S) / 2;
  const f = (P - g.C) / 2 / g.C; // the canvas, as a share of the slot, centred on it
  $('#orbwrap').style.cssText =
    `left:${-f * 100}%;top:${-f * 100}%;width:${(P / g.C) * 100}%;height:${(P / g.C) * 100}%`;
  canvas.width = Math.round(P * dpr);
  canvas.height = Math.round(P * dpr);
  const raw = canvas.getContext('2d') as CanvasRenderingContext2D;
  raw.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr);
  // the drawing clears the square it was laid out for; with padding it has to clear the whole canvas
  const ctx = new Proxy(raw, {
    get(t, k) {
      if (k === 'clearRect')
        return () => {
          t.save();
          t.setTransform(1, 0, 0, 1, 0, 0);
          t.clearRect(0, 0, canvas.width, canvas.height);
          t.restore();
        };
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) {
      Reflect.set(t, k, v, t);
      return true;
    },
  });
  orbMark = { ctx, size: S, small: false };
  orbOff = loop.add(orbMark);
}
function orbStop() {
  if (orbOff) orbOff();
  orbOff = null;
  orbMark = null;
}
// The orb draws only while the stage is on screen (the loop already stops for a hidden tab).
let inView = true;
new IntersectionObserver((entries) => {
  const now = entries.some((e) => e.isIntersecting);
  if (now === inView) return;
  inView = now;
  if (!orbMark) return;
  if (inView) orbOff = loop.add(orbMark);
  else {
    orbOff?.();
    orbOff = null;
  }
}).observe(stage);

/* ── the wordmark: o (the mark) and the three letters that fold into it ── */
let k0 = 1;
// How far the mark's slot stands from the o of the wordmark. On a page where the ring has no room to its right (a phone:
// the ring is first, at the right) the wordmark is set across the whole stage from its left edge, its o there, and the
// slot starts at that o and glides to its own place as the o grows into the orb.
let shiftX = 0;
function layWordmark(g: ReturnType<typeof geo>) {
  const room = (g.sw - 10 - g.cx) / (2080.4 - OX);
  const whole = g.sw / (2080.4 - 24.5);
  const across = room < 0.55 * whole;
  const u0 = across ? whole : Math.min(g.u * 0.9, room);
  const cx = across ? (OX - 24.5) * u0 : g.cx;
  shiftX = cx - g.cx;
  slot.style.transform = shiftX ? `translateX(${shiftX}px)` : '';
  k0 = u0 / g.u;
  letters.style.perspectiveOrigin = `${cx}px ${g.cy}px`;
  letters.innerHTML = '';
  data.letters.forEach((d, i) => {
    const { x0, x1 } = GL[i] as (typeof GL)[number];
    const pad = 10;
    const vb = [x0 - pad, -700, x1 - x0 + 2 * pad, 730] as const;
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'l');
    s.setAttribute('viewBox', vb.join(' '));
    s.style.cssText = `left:${cx + (vb[0] - OX) * u0}px;top:${g.cy + (vb[1] - OY) * u0}px;width:${vb[2] * u0}px;height:${vb[3] * u0}px`;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    s.append(path);
    letters.appendChild(s);
  });
  const h = g.C / 2 / g.u;
  mark.setAttribute('viewBox', `${-h} ${-h} ${2 * h} ${2 * h}`);
  mark.innerHTML =
    '<circle class="m-ring" r="206"/><g class="m-dotg"><circle class="m-dot" cx="145.7" cy="-145.7" r="76"/></g>';
  mark.style.transformOrigin = '50% 50%';
  return { u0, cx };
}

/* ── the intro: wordmark, fold, morph (times in ms) ── */
async function intro(my: number) {
  const g = geo();
  const { u0, cx } = layWordmark(g);
  stage.dataset.phase = 'intro';
  const t0 = performance.now();
  const at = (ms: number) => sleep(Math.max(0, ms - (performance.now() - t0)), my);
  // 0 s: the wordmark appears
  A(
    letters,
    [
      { opacity: 0, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'none' },
    ],
    {
      duration: 460,
      easing: C.drift,
    },
  );
  A(
    mark,
    [
      { opacity: 0, transform: `translateY(10px) scale(${k0})` },
      { opacity: 1, transform: `scale(${k0})` },
    ],
    { duration: 460, easing: C.drift },
  );
  if (!(await at(620))) return;
  // 0.62 s: t, e, a fold toward the o, nearest first. Each letter is its own element in a perspective:
  // it swings on its left edge (rotateY), tips a little (rotateX), slides to the o and sinks behind it.
  const els = $$('.l', letters);
  const tilt = [12, -9, 16];
  els.forEach((el, i) => {
    const left = parseFloat(el.style.left);
    const dx = cx + 206 * u0 - left - 10 * u0; // its edge ends inside the ring's stroke, hidden behind it
    A(
      el,
      [
        {
          transform: 'translate3d(0,0,0) rotateY(0deg) rotateX(0deg) scale(1)',
          opacity: 1,
          offset: 0,
        },
        {
          transform: `translate3d(${dx * 0.55}px,0,-60px) rotateY(58deg) rotateX(${(tilt[i] ?? 0) * 0.6}deg) scale(.86)`,
          opacity: 1,
          offset: 0.55,
        },
        {
          transform: `translate3d(${dx}px,0,-160px) rotateY(88deg) rotateX(${tilt[i] ?? 0}deg) scale(.5)`,
          opacity: 0,
          offset: 1,
        },
      ],
      { duration: 700, delay: i * 100, easing: C.glide },
    );
  });
  if (!(await at(1320))) return;
  // 1.32 s: the o, alone, grows to the orb's size and thins to the logo's ring; its dot becomes the orb
  const ring = $('.m-ring', mark);
  const dotg = $('.m-dotg', mark);
  const dot = $('.m-dot', mark);
  A(mark, [{ transform: `scale(${k0})` }, { transform: 'scale(1)' }], {
    duration: 900,
    easing: C.glide,
  });
  if (shiftX) {
    // the o's slot glides from where the wordmark has its o to the ring's own place, as the o grows into it
    slot.style.transform = '';
    A(slot, [{ transform: `translateX(${shiftX}px)` }, { transform: 'translateX(0)' }], {
      duration: 900,
      easing: C.glide,
    });
  }
  A(ring, [{ strokeWidth: 150 }, { strokeWidth: 16 }], { duration: 560, easing: C.ink });
  A(dotg, [{ transform: 'scale(1)' }, { transform: 'scale(0.54)' }], {
    duration: 560,
    easing: C.settle,
  });
  A(dot, [{ strokeWidth: 34 }, { strokeWidth: 130 }], { duration: 560, easing: C.settle });
  // 1.55 s: the orb's canvas, in the logo's held form (ring with its cut, orb set top-right, light
  // crossing it), takes the mark's place; then it lets go into its own life, as it does every 14 s
  if (!(await at(1550))) return;
  orbStart(10.7);
  loop.setState('listening');
  A($('#orbwrap'), [{ opacity: 0 }, { opacity: 1 }], { duration: 560, easing: C.drift });
  if (!(await at(1700))) return;
  A(mark, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: C.drift });
}

/* ── Hablar's own markup (say.ts): the person asks, the assistant answers, turn by turn ── */
// Writes the exchange into the stage and measures it: the lanes run the list's whole height.
function buildSay(mode: 'typed' | 'final') {
  content.innerHTML = sayMarkup(data, mode);
  const list = $('.hb-lanes', content);
  const H = list.offsetHeight;
  const svg = $<SVGSVGElement>('svg.ink', list);
  svg.classList.remove('static');
  svg.setAttribute('height', String(H));
  $('.lag', svg).setAttribute('d', `M16.5 0V${H}`);
  $('.lyou', svg).setAttribute('d', `M40.5 0V${H}`);
  // (the two lines themselves are drawn by the page's lanes, one line each from here to the foot of the route:
  // scripts/spine.ts. This only tells it how far the conversation has been said.)
  return { list, svg, H, turns: $$('.hb-turn', list) };
}
type Say = ReturnType<typeof buildSay>;

function yourLight(a: Say) {
  const n = $('.hb-row.you > .nd', a.list);
  if (!n) return;
  const y = Math.round(n.getBoundingClientRect().top - a.list.getBoundingClientRect().top + 12);
  $('.halos', a.svg).innerHTML = lightMarkup({
    H: a.H,
    W: 58,
    lastOpen: a.H,
    fuseAt: a.H,
    closed: false,
    y0: y,
    y1: y,
    ys: [y],
    ws: [],
    as: [],
    atasco: false,
    pinches: [],
  }).halos;
}
// how far the conversation's lanes are drawn, as a share of the list's height, said to the page's lanes (spine.ts),
// which draw them with the app's pen curve in `ms`
const lanesReach = (a: Say, f: number, ms: number, last = false) => {
  const top = a.list.getBoundingClientRect().top + scrollY;
  dispatchEvent(new CustomEvent('lanes:reach', { detail: { y: top + f * a.H, ms, last } }));
};
// the lanes run down to the foot of the turn just said (the last turn's line goes on out of the conversation: `last`)
const reach = (a: Say, turn: Element) => {
  const r = turn.getBoundingClientRect();
  const last = turn === a.turns[a.turns.length - 1];
  lanesReach(a, Math.min(1, (r.bottom - a.list.getBoundingClientRect().top) / a.H), 640, last);
};
// A believable typing rhythm: about 50 letters a second with jitter, a breath at a space, longer at a
// comma and at the full stop. The person types a little slower than the assistant.
const gap = (ch: string, slow: boolean) => {
  let d = (slow ? 28 : 14) + Math.random() * (slow ? 24 : 12);
  if (ch === ' ') d += 8;
  else if (/[,;:]/.test(ch)) d += 80;
  else if (/[.?!]/.test(ch)) d += 170;
  return d;
};
async function typeInto(el: HTMLElement, my: number, slow: boolean) {
  const text = el.dataset.type ?? '';
  const on = $('.t-on', el);
  const off = $('.t-off', el);
  for (let i = 1; i <= text.length; i++) {
    on.textContent = text.slice(0, i);
    off.textContent = text.slice(i);
    if (!(await sleep(gap(text[i - 1] ?? '', slow), my))) return false;
  }
  return true;
}
async function play(my: number) {
  const a = buildSay('typed');
  lanesReach(a, 0, 0);
  const first = a.turns[0] as HTMLElement;
  // you ask
  first.removeAttribute('data-new');
  yourLight(a);
  reach(a, first);
  if (!(await typeInto($('[data-type]', first), my, true))) return;
  // The orb stays as it is: «listening», speed 1. The app only shows «thinking» (2.3x) while the
  // assistant really holds your message, which takes seconds; a short pulse of it read as the orb racing.
  if (!(await sleep(240, my))) return;
  for (let i = 1; i < a.turns.length; i++) {
    const t = a.turns[i] as HTMLElement;
    t.removeAttribute('data-new');
    const nd = $('.nd.assistant', t);
    nd.setAttribute('data-busy', '');
    reach(a, t);
    if (!(await sleep(70, my))) return;
    if (!(await typeInto($('[data-type]', t), my, false))) return;
    nd.removeAttribute('data-busy');
  }
}
// the whole exchange, at once
function final(announce = true) {
  const a = buildSay('final');
  yourLight(a);
  if (announce) lanesReach(a, 1, 0);
}

/* ── run, finish, skip ── */
function reset() {
  cancelAnims();
  slot.style.transform = '';
  content.innerHTML = '';
  letters.innerHTML = '';
  mark.innerHTML = '';
  mark.removeAttribute('style');
  loop.setState('listening');
}
const headDone = () => {
  hero.dataset.head = 'done';
};
function finalize() {
  tok++;
  playing = false;
  reset();
  stage.dataset.phase = 'done';
  stage.dataset.intro = 'done';
  headDone();
  content.style.minHeight = '';
  final();
  if (!orbOff) orbStart(3.2); // the orb in its own life, not in the logo's held form
}
// the conversation keeps the height of its ending from the first frame, so nothing below it moves
function reserve() {
  content.style.minHeight = '';
  final(false);
  content.style.minHeight = `${Math.ceil(content.getBoundingClientRect().height)}px`;
  content.innerHTML = '';
}
async function run() {
  const my = ++tok;
  orbStop();
  reset();
  reserve();
  stage.dataset.phase = 'done';
  // a reload in the middle of the page (the browser has put the reader back): the intro is behind him, not played
  if (reduced() || scrollY > 4) return finalize();
  playing = true;
  stage.dataset.intro = 'playing';
  const morph = intro(my);
  // the saying starts while the morph is still settling
  (async () => {
    if (!(await sleep(2000, my))) return;
    const said = play(my);
    if (!(await sleep(900, my))) return;
    stage.dataset.phase = 'done';
    cancelIntroAnims();
    await said;
    if (my === tok) {
      playing = false;
      stage.dataset.intro = 'done';
    }
  })();
  await morph;
}
// the intro's animations are done by now and their end states are the page's own; drop the effects
// of the intro (not the saying's, which is still drawing)
function cancelIntroAnims() {
  anims = anims.filter((a) => {
    const t = (a.effect as KeyframeEffect | null)?.target ?? null;
    const keep = !!t && content.contains(t);
    if (!keep) a.cancel();
    return keep;
  });
}
function skip() {
  if (playing) finalize();
}

const fromControl = (e: Event) => !!(e.target as Element | null)?.closest?.('a, button, .cmd');
addEventListener('pointerdown', (e) => fromControl(e) || skip(), { passive: true });
// Only a key that means «go on» skips: Enter, Space, Escape (stop this), and the keys that move the
// page (arrows, Page Up and Down, Home, End). Tab and Shift+Tab move focus, and Shift, Alt, Control
// and Meta alone or with another key (a shortcut of the browser or the system) leave the intro be. A
// key pressed on a link or a button is that control's own.
const GO_ON = new Set([
  'Enter',
  ' ',
  'Escape',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'PageDown',
  'PageUp',
  'Home',
  'End',
]);
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !GO_ON.has(e.key)) return;
  if (e.key !== 'Escape' && fromControl(e)) return;
  skip();
});
addEventListener('wheel', skip, { passive: true });
addEventListener('touchmove', skip, { passive: true });
addEventListener('scroll', () => scrollY > 4 && skip(), { passive: true });

// A new width (a rotation, a resized window) lays the stage out again, so the intro takes its end
// where it is: the letters and the lanes were measured for the old one. A change of height alone (a
// phone's address bar sliding away) is not one.
let rz: ReturnType<typeof setTimeout>;
let seenWidth = innerWidth;
addEventListener('resize', () => {
  clearTimeout(rz);
  rz = setTimeout(() => {
    if (innerWidth === seenWidth) return;
    seenWidth = innerWidth;
    orbStop();
    fitText();
    finalize();
  }, 160);
});
// Reduced motion asked for while it plays: the end, at once.
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
  if (reduced()) skip();
});

// The text column is as wide as its widest line, so the room from the text to the ring is measured from the text itself
// and not from a column that is wider than the words in it (landing.css, the hero). On a narrow page the text is the
// page's own width and there is nothing to fit. The lines are measured at the column's fallback width, which is what
// they are set in without a script; a button row that cannot fit that width wraps, as it does without the script.
function fitText() {
  const grid = $('.grid');
  grid.style.removeProperty('--text-w');
  if (innerWidth < 980) return;
  const lines = (el: Element) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return Math.max(0, ...[...r.getClientRects()].map((q) => q.width));
  };
  const col = $('.hero-head').getBoundingClientRect().width;
  let w = Math.max(...$$('.h1l').map(lines), lines($('.lede')));
  const row = [...$('.install').children].filter((c) => c.matches('.cta, .chip:not([hidden])'));
  if (row.length) {
    const a = row[0] as HTMLElement;
    const z = row.at(-1) as HTMLElement;
    w = Math.max(
      w,
      Math.min(col, z.getBoundingClientRect().right - a.getBoundingClientRect().left),
    );
  }
  grid.style.setProperty('--text-w', `${Math.ceil(w)}px`);
}

// The page already holds the whole exchange (say.ts), so the conversation has its height before this runs.
// Keep it, so nothing below moves while the intro empties it and plays it.
content.style.minHeight = `${Math.ceil(content.getBoundingClientRect().height)}px`;

const start = () => {
  fitText();
  if (reduced()) headDone();
  else setTimeout(headDone, 1800);
  run();
};
if (reduced()) {
  start();
  // the text is measured with the fonts it has; measure it again once they are in
  document.fonts?.ready.then(() => {
    fitText();
    if (!playing) final();
  });
} else {
  // wait for the fonts (the lanes are measured against the text), but never longer than a moment
  (document.fonts?.ready
    ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))])
    : Promise.resolve()
  ).then(start);
}
