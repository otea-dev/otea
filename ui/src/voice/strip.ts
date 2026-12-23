// A second box over a message box, while dictation is at work there: a copy of the box's top edge,
// corners and all, peels off it and rises, its sides going down to where the lower corners of that
// edge begin. The message box does not change: it is drawn over the new one, so the line between
// them is its own top border, one line for both, and one soft halo goes round the two. In it: the
// voice's mark, the word for what is being done, the time and a way to stop; or what dictation has to
// say (the slot). The copy moves as the lanes' cord does: the middle leads, the sides follow. A field
// with only a line under it has that line copied downwards instead, the one line it can share. One at
// a time on a page. Part of the app's first load: it shows from the tap.
import { t } from '../i18n/i18n.ts';
import { C } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';
import { Cord, clamp, P } from '../views/hablar/sides-cord.ts';
import { subscribeLevel } from './hearing.ts';

export type StripKind = 'preparing' | 'loading' | 'listening' | 'finishing' | 'say';

export interface Strip {
  // Where what dictation has to say is drawn (the kind `say`).
  slot: HTMLElement;
  // What it is doing, and since when it listens.
  say(kind: StripKind, since: number | null): void;
  close(): void;
}

interface Where {
  // The box whose edge it is.
  surface(): HTMLElement | null;
  stop(): void;
}

const WORD = {
  preparing: 'voice.starting',
  loading: 'voice.preparing',
  listening: 'voice.listening',
  finishing: 'voice.finishing',
} as const;

const HIGH = 40;
// How long after the middle of the edge its ends start: going up, and coming down.
const UP_LAG = 110;
const DOWN_LAG = 70;
// The cord's numbers are the lanes' and stay theirs; this short travel runs its clock faster, so its
// ramp lasts 300 ms going up and 240 coming down.
const UP_PACE = P.ramp / 300;
const DOWN_PACE = P.ramp / 240;
// The contents show once the edge is this far, and leave in this long.
const SEEN = 0.72;
const LEAVE = 90;
// The halo round the two boxes.
const HALO = 3;

const SVG = 'http://www.w3.org/2000/svg';

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string) => {
  const el = document.createElement(tag);
  el.className = name;
  return el;
};

const px = (value: string) => Number.parseFloat(value) || 0;

// What the box is drawn with, read from the page as it is now.
function looks(box: HTMLElement) {
  const style = getComputedStyle(box);
  // A box whose border is drawn as an inner shadow.
  const inner = /(.+?) 0px 0px 0px ([\d.]+)px inset/.exec(style.boxShadow);
  const top = px(style.borderTopWidth);
  const under = px(style.borderBottomWidth);
  // A field with only a line under it: that line is the edge to copy, downwards.
  const below = !top && !inner && under > 0;
  const width = below ? under : top || Number(inner?.[2] ?? 1);
  let fill = style.backgroundColor;
  for (let at = box.parentElement; at && /transparent|, 0\)$/.test(fill || 'transparent'); ) {
    fill = getComputedStyle(at).backgroundColor;
    at = at.parentElement;
  }
  return {
    below,
    fill: fill || 'transparent',
    line: below
      ? style.borderBottomColor
      : top
        ? style.borderTopColor
        : (inner?.[1] ?? 'var(--rule)'),
    width,
    radius: below ? 0 : px(style.borderTopLeftRadius),
    left: Math.max(8, px(style.paddingLeft) + (below ? 0 : width)),
    right: Math.max(8, px(style.paddingRight) + (below ? 0 : width)),
  };
}

const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);
const atFoot = (el: Element) => el.scrollHeight - el.scrollTop - el.clientHeight < 4;

const scrollerOf = (el: Element): Element | null => {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && scrolls(at)) return at;
  return document.scrollingElement;
};

// What stands round the box, which may move when room is made: the blocks before it and before what
// holds it (and after, for a box that grows downwards), and the first thing inside each.
function around(box: HTMLElement, own: Element, below: boolean): HTMLElement[] {
  const found: HTMLElement[] = below ? [box] : [];
  const sides = below
    ? (['previousElementSibling', 'nextElementSibling'] as const)
    : (['previousElementSibling'] as const);
  for (let at: Element | null = box, up = 0; at && up < 4; at = at.parentElement, up++) {
    for (const side of sides) {
      for (let each = at[side]; each; each = each[side]) {
        if (each === own || !(each instanceof HTMLElement)) continue;
        found.push(each);
        if (each.firstElementChild instanceof HTMLElement) found.push(each.firstElementChild);
      }
    }
  }
  return found;
}

// Room for `height` over the box (or under a field that grows downwards). Over it, the box itself
// stays where it is on screen: what was at the foot above stays at the foot, and a page that scrolls
// goes on by as much. Where that cannot be, no room is made and the new box stands over what is
// above. Returns what moved, and how far.
function makeRoom(box: HTMLElement, own: Element, height: number, below: boolean) {
  const were = around(box, own, below).map((el) => [el, el.getBoundingClientRect().top] as const);
  const windows = were.map(([el]) => el).filter((el) => el !== box && scrolls(el));
  const feet = windows.filter(atFoot);
  const tall = windows.map((el) => [el, el.clientHeight] as const);
  const side = below ? 'marginBottom' : 'marginTop';
  const margin = box.style[side];
  const base = px(getComputedStyle(box)[side]);
  const top = box.getBoundingClientRect().top;
  const scroller = scrollerOf(box);
  const scrolled = scroller?.scrollTop ?? 0;
  box.style[side] = `${base + height}px`;
  // A thread that gave some of its height says how much: it follows its foot as if it still had it
  // (HablarView's footOf).
  for (const [el, was] of tall)
    if (was - el.clientHeight > 0.5) el.dataset.lent = String(was - el.clientHeight);
  const settle = () => {
    for (const [el] of tall) delete el.dataset.lent;
  };
  for (const el of feet) el.scrollTop = el.scrollHeight;
  const moved = () => box.getBoundingClientRect().top - top;
  if (!below) {
    if (scroller && moved() > 0.5) scroller.scrollTop = scrolled + moved();
    if (Math.abs(moved()) > 0.5) {
      box.style[side] = margin;
      settle();
      if (scroller) scroller.scrollTop = scrolled;
      return null;
    }
  }
  const up = new Map<HTMLElement, number>();
  for (const [el, was] of were) {
    const by = was - el.getBoundingClientRect().top;
    if (Math.abs(by) > 0.5 && !(el.parentElement && up.has(el.parentElement))) up.set(el, by);
  }
  const give = () => {
    const kept = box.getBoundingClientRect().top;
    const from = scroller?.scrollTop ?? 0;
    const low = feet.filter(atFoot);
    box.style[side] = margin;
    settle();
    for (const el of low) el.scrollTop = el.scrollHeight;
    const by = box.getBoundingClientRect().top - kept;
    if (!below && scroller && by < -0.5) scroller.scrollTop = from + by;
    for (const el of up.keys()) el.style.translate = '';
  };
  return { up, give };
}

interface Live extends Strip {
  again(where: Where): void;
  // Away at once, with no movement.
  drop(): void;
  box: HTMLElement;
}

let shown: Live | null = null;
// One on its way out, which a new tap on the same box takes up where it is.
let leaving: Live | null = null;

export function openStrip(where: Where): Strip {
  const box = where.surface();
  if (box) {
    for (const was of [leaving, shown]) {
      if (was?.box !== box) continue;
      was.again(where);
      return was;
    }
  }
  // One at a time: another box's comes down.
  shown?.close();
  return build(where, box ?? document.body);
}

function build(first: Where, box: HTMLElement): Strip {
  let where = first;
  const strip = make('div', 'vc-strip');
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', t('voice.title'));
  const edge = document.createElementNS(SVG, 'svg');
  edge.setAttribute('class', 'vc-edge');
  edge.setAttribute('aria-hidden', 'true');
  const [halo, fill, line] = ['vc-halo-ring', 'vc-fill', 'vc-line'].map((name) => {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('class', name);
    edge.append(path);
    return path;
  }) as [SVGPathElement, SVGPathElement, SVGPathElement];
  const row = make('div', 'vc-strip-in');
  const mark = make('span', 'vc-mark');
  mark.setAttribute('aria-hidden', 'true');
  const far = make('i', 'vc-halo');
  const near = make('i', 'vc-halo');
  const node = make('i', 'vc-node');
  mark.append(make('i', 'vc-lane'), far, near, node);
  const word = make('span', 'vc-word');
  const clock = make('span', 'vc-time');
  clock.setAttribute('aria-hidden', 'true');
  const stop = make('button', 'vc-stop');
  stop.type = 'button';
  stop.setAttribute('aria-label', t('voice.stop'));
  stop.append(make('i', 'vc-square'));
  stop.addEventListener('click', () => where.stop());
  const slot = make('div', 'vc-slot');
  row.append(mark, word, clock, stop);
  strip.append(edge, row, slot);
  // The keyboard stays up and the caret where it was; a sheet under it is not dragged.
  strip.addEventListener('mousedown', (event) => event.preventDefault());
  strip.addEventListener('pointerdown', (event) => event.stopPropagation());

  // It hangs from a place of no height in the page's flow just before the box (before its label:
  // never part of the box's name), so it scrolls and moves with the box in the same layout. The box
  // is drawn over it (voice.css, data-voiced), so it never stands over the box.
  let outer: Element = box;
  while (outer.parentElement?.tagName === 'LABEL') outer = outer.parentElement;
  const anchor = make('div', 'vc-strip-anchor');
  anchor.append(strip);

  const still = reduced();
  const { below } = looks(box);
  if (below) strip.setAttribute('data-below', '');
  let height = HIGH;
  let room: ReturnType<typeof makeRoom> = null;
  let cord: Cord | null = null;
  let width = -1;
  let moving = false;
  let down = false;
  let downSince = 0;
  let gone = false;
  let lit = false;
  let last = 0;
  let frame = 0;
  let drawn = '';
  let shows = still ? 1 : 0;
  let at = { left: 0, top: 0 };

  const aim = (goal: 0 | 1) => {
    if (!cord || still) return;
    const half = width / 2 || 1;
    const off = (x: number) => (Math.abs(x - half) / half) ** 1.4;
    const lag = goal ? UP_LAG * UP_PACE : DOWN_LAG * DOWN_PACE;
    cord.aim(goal, (x) => lag * off(x));
    moving = true;
  };

  const draw = (now: number) => {
    const rect = box.getBoundingClientRect();
    const look = looks(box);
    const w = rect.width;
    const r = Math.min(look.radius, rect.height / 2);
    if (w !== width && cord) {
      const stood = cord.q[0] ?? 0;
      width = w;
      cord = new Cord(0, w, stood);
      aim(down ? 0 : 1);
    }
    const q = (x: number) => (still || !cord ? 1 : cord.qAt(x));
    const bw = look.width;

    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const stands = strip.getBoundingClientRect();
    const to = below ? rect.bottom - bw / 2 : rect.top - height;
    const by = { x: snap(rect.left) - stands.left, y: snap(to) - stands.top };
    if (Math.abs(by.x) >= 0.5 / dpr || Math.abs(by.y) >= 0.5 / dpr) {
      at = { left: at.left + by.x, top: at.top + by.y };
      strip.style.left = `${at.left}px`;
      strip.style.top = `${at.top}px`;
    }

    const bend = cord ? Array.from(cord.q, (v) => v.toFixed(4)).join() : '';
    const ringed = !below && (lit || box.matches(':focus, :focus-within'));
    const key = [w, rect.height, height, bend, ringed, ...Object.values(look)].join('|');
    if (key !== drawn) {
      drawn = key;
      strip.style.width = `${w}px`;
      strip.style.height = `${height}px`;
      const n = (v: number) => +v.toFixed(2);
      // The box's own top edge, `i` px inside it (outside for a negative one): corners and flat.
      const xs = (i: number) => {
        const rad = Math.max(0, r - i);
        const out = [i];
        for (let k = 1; k <= 10; k++) out.push(r - rad * Math.cos((k / 10) * (Math.PI / 2)));
        for (let x = r + 14; x < w - r; x += 14) out.push(x);
        for (let k = 0; k <= 10; k++) out.push(w - r + rad * Math.sin((k / 10) * (Math.PI / 2)));
        out.push(w - i);
        return out;
      };
      const corner = (x: number, i: number) => {
        const rad = Math.max(0, r - i);
        const dx = Math.min(rad, Math.max(0, r - x, x - (w - r)));
        return r - Math.sqrt(rad * rad - dx * dx);
      };
      // The copy of that edge, raised by as much as the cord has gone there (lowered, for a line).
      const copy = (i: number) =>
        xs(i).map((x) => {
          const y = below ? height * q(x) : corner(x, i) + height * (1 - q(x));
          return `${n(x)} ${n(y)}`;
        });
      if (below) {
        const path = `M${n(bw / 2)} 0L${copy(bw / 2).join('L')}L${n(w - bw / 2)} 0`;
        line.setAttribute('d', path);
        fill.setAttribute('d', `M0 0L${copy(0).join('L')}L${n(w)} 0Z`);
        halo.setAttribute('d', '');
      } else {
        // Where the box's edge begins its lower turn, the new box's sides end.
        const foot = height + r;
        // Down to just under the box's own border, so nothing shows between the two.
        const under = Math.max(0, bw - 0.5);
        const own = xs(under)
          .reverse()
          .map((x) => `${n(x)} ${n(height + corner(x, under))}`);
        fill.setAttribute(
          'd',
          `M0 ${n(foot)}L${copy(0).join('L')}L${n(w)} ${n(foot)}L${own.join('L')}Z`,
        );
        line.setAttribute(
          'd',
          `M${n(bw / 2)} ${n(foot)}L${copy(bw / 2).join('L')}L${n(w - bw / 2)} ${n(foot)}`,
        );
        const h = HALO / 2;
        const low = height + rect.height;
        const turn = n(r + h);
        halo.setAttribute(
          'd',
          `M${copy(-h).join('L')}L${n(w + h)} ${n(low - r)}A${turn} ${turn} 0 0 1 ${n(w - r)} ${n(low + h)}L${n(r)} ${n(low + h)}A${turn} ${turn} 0 0 1 ${n(-h)} ${n(low - r)}Z`,
        );
      }
      // A touch apart from the box's own ground.
      fill.style.fill = `color-mix(in oklch, var(--you) 5%, ${look.fill})`;
      line.style.stroke = look.line;
      line.style.strokeWidth = `${bw}px`;
      halo.style.strokeWidth = `${HALO}px`;
      halo.style.opacity = ringed ? '1' : '0';
      row.style.height = `${height}px`;
      slot.style.minHeight = `${HIGH}px`;
      strip.style.setProperty('--vc-left', `${look.left}px`);
      strip.style.setProperty('--vc-right', `${look.right}px`);
      for (const [el, far] of room?.up ?? [])
        el.style.translate = `0 ${n(far * (1 - clamp(q(w / 2), 0, 1.1)))}px`;
    }

    // The contents: once there is room for them, and first to leave.
    if (still) shows = 1;
    else if (down) shows = Math.min(shows, clamp(1 - (now - downSince) / LEAVE));
    else {
      const least = cord ? Math.min(...cord.q) : 1;
      shows = Math.max(shows, clamp((least - SEEN) / (1 - SEEN)));
    }
    const off = (below ? -5 : 5) * (1 - shows);
    for (const part of [row, slot]) {
      part.style.opacity = `${+shows.toFixed(3)}`;
      part.style.translate = shows === 1 ? '' : `0 ${+off.toFixed(2)}px`;
    }
  };

  const give = () => {
    room?.give();
    room = null;
  };

  // The box as it was, at once: its own ring comes back where the halo stood, with no fade.
  const plain = () => {
    const was = box.style.transition;
    box.style.transition = 'none';
    delete box.dataset.voiced;
    void box.offsetWidth;
    box.style.transition = was;
  };

  const remove = () => {
    if (gone) return;
    gone = true;
    cancelAnimationFrame(frame);
    clearInterval(ticking);
    deaf();
    give();
    plain();
    anchor.remove();
    if (shown === self) shown = null;
    if (leaving === self) leaving = null;
  };

  // The mark follows the voice on a soft spring; still where motion is reduced.
  let loud = 0;
  let level = 0;
  let speed = 0;
  const deaf = still
    ? () => undefined
    : subscribeLevel((next) => {
        loud = Math.max(loud, next);
      });
  const hear = () => {
    speed = (speed + (loud - level) * 0.055) * 0.74;
    level += speed;
    loud *= 0.93;
    const by = Math.max(0, level);
    const shape = [1 + by * 0.75, 0.14 + by * 0.2, 1 + by * 1.35, by * 0.16, 1 + by * 0.18];
    const [a = 1, b = 0, c = 1, d = 0, e = 1] = shape.map((v) => +v.toFixed(3));
    near.style.transform = `scale(${a})`;
    near.style.opacity = `${b}`;
    far.style.transform = `scale(${c})`;
    far.style.opacity = `${d}`;
    node.style.transform = `scale(${e})`;
  };

  const step = () => {
    frame = requestAnimationFrame(step);
    if (!box.isConnected) return remove();
    const now = performance.now();
    if (moving && cord) {
      cord.step(Math.min(48, Math.max(0, now - last)) * (down ? DOWN_PACE : UP_PACE));
      if (down ? cord.q.every((v) => v < 0.008) : cord.settled()) {
        moving = false;
        if (down) return remove();
      }
    }
    last = now;
    // What it says may need more than one line's height.
    const needs = strip.dataset.kind === 'say' ? Math.max(HIGH, slot.offsetHeight) : HIGH;
    if (needs !== height && !down) {
      give();
      height = needs;
      room = makeRoom(box, anchor, height, below);
    }
    if (!still) hear();
    draw(now);
  };

  let since: number | null = null;
  const tick = () => {
    const seconds = since === null ? 0 : Math.max(0, Math.floor((Date.now() - since) / 1000));
    const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (clock.textContent !== text) clock.textContent = text;
  };
  const ticking = setInterval(tick, 500);

  const open = () => {
    const host = outer.parentElement;
    if (host) {
      host.insertBefore(anchor, outer);
      // It takes no gap of its own in a column that has one.
      const style = getComputedStyle(host);
      if (/flex|grid/.test(style.display)) anchor.style.marginBottom = `-${px(style.rowGap)}px`;
    } else document.body.append(anchor);
    box.dataset.voiced = '';
    room = makeRoom(box, anchor, height, below);
    width = box.getBoundingClientRect().width;
    cord = still ? null : new Cord(0, width, 0);
    last = performance.now();
    aim(1);
    draw(last);
    if (still) strip.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    frame = requestAnimationFrame(step);
  };

  const self: Live = {
    slot,
    box,
    drop: remove,
    say(kind, from) {
      if (gone || down) return;
      strip.dataset.kind = kind;
      since = from;
      if (kind !== 'say') word.textContent = t(WORD[kind]);
      clock.hidden = kind !== 'listening' && kind !== 'loading';
      stop.hidden = kind === 'finishing' || kind === 'say';
      // While it listens both borders light together.
      lit = kind === 'listening' || kind === 'loading' || kind === 'finishing';
      box.dataset.voiced = lit ? 'lit' : '';
      tick();
    },
    // Tapped again while it was going: it goes up from where it is.
    again(next) {
      where = next;
      shown = self;
      if (leaving === self) leaving = null;
      if (!down) return;
      down = false;
      for (const fade of strip.getAnimations?.() ?? []) fade.cancel();
      strip.removeAttribute('data-leaving');
      strip.removeAttribute('inert');
      aim(1);
    },
    close() {
      if (gone || down) return;
      down = true;
      downSince = performance.now();
      if (shown === self) shown = null;
      strip.setAttribute('data-leaving', '');
      strip.setAttribute('inert', '');
      lit = false;
      box.dataset.voiced = '';
      // Another one going out at the same time is taken away at once.
      leaving?.drop();
      leaving = self;
      if (still) {
        const out = strip.animate?.([{ opacity: 1 }, { opacity: 0 }], {
          duration: 160,
          easing: C.drift,
          fill: 'forwards',
        });
        if (!out) return remove();
        out.finished.then(
          () => down && remove(),
          () => undefined,
        );
        return;
      }
      // Nothing to see of it: nothing to wait for.
      if (width === 0) return remove();
      aim(0);
    },
  };
  shown = self;
  open();
  return self;
}
