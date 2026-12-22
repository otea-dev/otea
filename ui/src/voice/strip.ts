// The top edge of a message box, stretched up while dictation is at work there: one surface with the
// box (its background, border, corners and focus ring), with the voice's mark, the word for what is
// being done, the time and a way to stop; or what dictation has to say (the slot). The edge is the
// lanes' cord: the middle leads, the sides follow, and it goes back the other way round. The room it
// needs is given above the box, so the words, the caret and the buttons do not move. One at a time on
// a page. Part of the app's first load: it shows from the tap.
import { t } from '../i18n/i18n.ts';
import { C } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';
import { Cord, clamp, smooth } from '../views/hablar/sides-cord.ts';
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

// The strip's height: a finger's target where a finger is the pointer.
const DESK = 38;
const TOUCH = 44;
// How long after the middle of the edge its ends start, going up; and after the ends the middle,
// coming down, which is quicker.
const UP_LAG = 100;
const DOWN_LAG = 60;
// The contents come this long after the edge, and leave in this long.
const BEHIND = 75;
const LEAVE = 140;

const SVG = 'http://www.w3.org/2000/svg';

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string) => {
  const el = document.createElement(tag);
  el.className = name;
  return el;
};

const px = (value: string) => Number.parseFloat(value) || 0;

// What the box is drawn with, read from the page as it is now (a focus ring included).
function looks(box: HTMLElement) {
  const style = getComputedStyle(box);
  // A box whose border is drawn as an inner shadow.
  const inner = /(.+?) 0px 0px 0px ([\d.]+)px inset/.exec(style.boxShadow);
  const width = px(style.borderTopWidth);
  const ring = /(?:^|, )([a-z]+\([^)]*\)) 0px 0px 0px ([\d.]+)px(?! inset)/.exec(style.boxShadow);
  let fill = style.backgroundColor;
  for (let at = box.parentElement; at && /transparent|, 0\)$/.test(fill || 'transparent'); ) {
    fill = getComputedStyle(at).backgroundColor;
    at = at.parentElement;
  }
  return {
    fill: fill || 'transparent',
    line: width ? style.borderTopColor : (inner?.[1] ?? 'var(--rule)'),
    width: width || Number(inner?.[2] ?? 1),
    radius: px(style.borderTopLeftRadius),
    ring: ring?.[1] ?? '',
    ringWidth: Number(ring?.[2] ?? 0),
    left: px(style.paddingLeft) + width,
    right: px(style.paddingRight) + width,
  };
}

const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);
const atFoot = (el: Element) => el.scrollHeight - el.scrollTop - el.clientHeight < 4;

const scrollerOf = (el: Element): Element | null => {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && scrolls(at)) return at;
  return document.scrollingElement;
};

// What stands before the box, which may move up when room is made: the blocks before it and before
// what holds it, and the first thing inside each.
function before(box: Element, own: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (let at: Element | null = box, up = 0; at && up < 4; at = at.parentElement, up++) {
    for (let each = at.previousElementSibling; each; each = each.previousElementSibling) {
      if (each === own || !(each instanceof HTMLElement)) continue;
      found.push(each);
      if (each.firstElementChild instanceof HTMLElement) found.push(each.firstElementChild);
    }
  }
  return found;
}

// Room for `height` above the box, the box itself staying where it is on screen: what was at the
// foot above stays at the foot, and a page that scrolls goes on by as much. Where that cannot be,
// no room is made and the strip stands over what is above. Returns what moved, and how far.
function makeRoom(box: HTMLElement, own: Element, height: number) {
  const were = before(box, own).map((el) => [el, el.getBoundingClientRect().top] as const);
  const windows = were.map(([el]) => el).filter(scrolls);
  const feet = windows.filter(atFoot);
  const tall = windows.map((el) => [el, el.clientHeight] as const);
  const margin = box.style.marginTop;
  const base = px(getComputedStyle(box).marginTop);
  const top = box.getBoundingClientRect().top;
  const scroller = scrollerOf(box);
  const scrolled = scroller?.scrollTop ?? 0;
  box.style.marginTop = `${base + height}px`;
  // A thread that gave some of its height says how much: it follows its foot as if it still had it
  // (HablarView's footOf).
  for (const [el, was] of tall)
    if (was - el.clientHeight > 0.5) el.dataset.lent = String(was - el.clientHeight);
  const settle = () => {
    for (const [el] of tall) delete el.dataset.lent;
  };
  for (const el of feet) el.scrollTop = el.scrollHeight;
  const moved = () => box.getBoundingClientRect().top - top;
  if (scroller && moved() > 0.5) scroller.scrollTop = scrolled + moved();
  if (Math.abs(moved()) > 0.5) {
    box.style.marginTop = margin;
    settle();
    if (scroller) scroller.scrollTop = scrolled;
    return null;
  }
  const up = new Map<HTMLElement, number>();
  for (const [el, was] of were) {
    const by = was - el.getBoundingClientRect().top;
    if (by > 0.5 && !(el.parentElement && up.has(el.parentElement))) up.set(el, by);
  }
  const give = () => {
    const kept = box.getBoundingClientRect().top;
    const from = scroller?.scrollTop ?? 0;
    const low = feet.filter(atFoot);
    box.style.marginTop = margin;
    settle();
    for (const el of low) el.scrollTop = el.scrollHeight;
    const by = box.getBoundingClientRect().top - kept;
    if (scroller && by < -0.5) scroller.scrollTop = from + by;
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
  // One at a time: another box's edge comes down.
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
  const [fill, ring, line] = ['vc-fill', 'vc-halo-ring', 'vc-line'].map((name) => {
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

  // The strip hangs from a place of no height in the page's flow just before the box (before its
  // label: never part of the box's name), so it scrolls and moves with the box in the same layout,
  // and is never read as standing over it.
  let outer: Element = box;
  while (outer.parentElement?.tagName === 'LABEL') outer = outer.parentElement;
  const anchor = make('div', 'vc-strip-anchor');
  anchor.append(strip);

  const still = reduced();
  const tall =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true
      ? TOUCH
      : DESK;
  let height = tall;
  let room: ReturnType<typeof makeRoom> = null;
  let cord: Cord | null = null;
  let width = -1;
  let moving = false;
  let down = false;
  let downSince = 0;
  let gone = false;
  let last = 0;
  let frame = 0;
  let drawn = '';
  let at = { left: 0, top: 0 };
  // Where the edge stood lately, for the contents to follow.
  let trail: [number, number][] = [];

  const aim = (goal: 0 | 1) => {
    if (!cord || still) return;
    const half = width / 2 || 1;
    const off = (x: number) => (Math.abs(x - half) / half) ** 1.4;
    cord.aim(goal, goal ? (x) => UP_LAG * off(x) : (x) => DOWN_LAG * (1 - off(x)));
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

    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const stands = strip.getBoundingClientRect();
    const by = { x: snap(rect.left) - stands.left, y: snap(rect.top - height) - stands.top };
    if (Math.abs(by.x) >= 0.5 / dpr || Math.abs(by.y) >= 0.5 / dpr) {
      at = { left: at.left + by.x, top: at.top + by.y };
      strip.style.left = `${at.left}px`;
      strip.style.top = `${at.top}px`;
    }

    const bend = cord ? Array.from(cord.q, (v) => v.toFixed(4)).join() : '';
    const key = [w, height, bend, ...Object.values(look)].join('|');
    if (key !== drawn) {
      drawn = key;
      strip.style.width = `${w}px`;
      strip.style.height = `${height + r}px`;
      const n = (v: number) => +v.toFixed(2);
      // The box's own top outline, `i` px inside it: its corners and its flat.
      const xs = (i: number) => {
        const rad = Math.max(0, r - i);
        const out = [i];
        for (let k = 1; k <= 8; k++) out.push(r - rad * Math.cos((k / 8) * (Math.PI / 2)));
        for (let x = r + 14; x < w - r; x += 14) out.push(x);
        for (let k = 0; k <= 8; k++) out.push(w - r + rad * Math.sin((k / 8) * (Math.PI / 2)));
        out.push(w - i);
        return out;
      };
      const corner = (x: number, i: number) => {
        const rad = Math.max(0, r - i);
        const dx = Math.min(rad, Math.max(0, r - x, x - (w - r)));
        return r - Math.sqrt(rad * rad - dx * dx);
      };
      // The edge: that outline, raised by as much as the cord has gone there.
      const outline = (i: number) =>
        xs(i).map((x) => `${n(x)} ${n(corner(x, i) + height * (1 - q(x)))}`);
      const up = (i: number) =>
        `M${n(i)} ${n(height + r)}L${outline(i).join('L')}L${n(w - i)} ${n(height + r)}`;
      const bw = look.width;
      // The fill goes a pixel into the box and as far out as its ring, so nothing of the box's own
      // corners shows through.
      const under = xs(bw + 1)
        .reverse()
        .map((x) => `${n(x)} ${n(height + corner(x, bw + 1))}`);
      fill.setAttribute(
        'd',
        `${up(-look.ringWidth)}L${n(w - bw - 1)} ${n(height + r)}L${under.join('L')}Z`,
      );
      line.setAttribute('d', up(bw / 2));
      ring.setAttribute('d', look.ringWidth ? up(-look.ringWidth / 2) : '');
      fill.style.fill = look.fill;
      line.style.stroke = look.line;
      line.style.strokeWidth = `${bw}px`;
      ring.style.stroke = look.ring;
      ring.style.strokeWidth = `${look.ringWidth}px`;
      // Lying on the box's own, two rings would read as a darker one.
      ring.style.opacity = `${clamp(q(w / 2) * 4)}`;
      row.style.height = `${height}px`;
      slot.style.minHeight = `${tall}px`;
      strip.style.setProperty('--vc-left', `${look.left}px`);
      strip.style.setProperty('--vc-right', `${look.right}px`);
      for (const [el, far] of room?.up ?? [])
        el.style.translate = `0 ${n(far * (1 - clamp(q(w / 2), 0, 1.1)))}px`;
    }

    // The contents: a little behind the edge, and never before there is room for them.
    const risen = Math.min(q(24), q(w - 24));
    trail.push([now, risen]);
    while (trail.length > 1 && (trail[1]?.[0] ?? 0) <= now - BEHIND) trail.shift();
    const then = still ? 1 : (trail[0]?.[0] ?? 0) <= now - BEHIND ? (trail[0]?.[1] ?? 0) : 0;
    let shows = smooth((Math.min(then, risen) - 0.6) / 0.3);
    if (down && !still) shows = Math.min(shows, clamp(1 - (now - downSince) / LEAVE));
    for (const part of [row, slot]) {
      part.style.opacity = `${+shows.toFixed(3)}`;
      part.style.translate = shows === 1 ? '' : `0 ${+((1 - shows) * 6).toFixed(2)}px`;
    }
  };

  const give = () => {
    room?.give();
    room = null;
  };

  const remove = () => {
    if (gone) return;
    gone = true;
    cancelAnimationFrame(frame);
    clearInterval(ticking);
    deaf();
    give();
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
      cord.step(Math.min(48, Math.max(0, now - last)));
      if (down ? cord.q.every((v) => v < 0.012) : cord.settled()) {
        moving = false;
        if (down) return remove();
      }
    }
    last = now;
    // What it says may need more than one line's height.
    const needs = strip.dataset.kind === 'say' ? Math.max(tall, slot.offsetHeight) : tall;
    if (needs !== height && !down) {
      give();
      height = needs;
      room = makeRoom(box, anchor, height);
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
    room = makeRoom(box, anchor, height);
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
      trail = [];
      aim(1);
    },
    close() {
      if (gone || down) return;
      down = true;
      downSince = performance.now();
      if (shown === self) shown = null;
      strip.setAttribute('data-leaving', '');
      strip.setAttribute('inert', '');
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
