// The bubble that stands over a text box while dictation is at work there: your lane's node, which
// breathes with the voice, the word for what it is doing, the time and a way to stop. It is born
// from the microphone and goes back into it, follows the box as it grows, and never stands on text
// being read. One at a time on a page. Part of the app's first load: it shows from the tap.
import { t } from '../i18n/i18n.ts';
import { C } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';
import { subscribeLevel } from './hearing.ts';
import { ownLayer } from './seats.ts';

export type BubbleKind = 'preparing' | 'loading' | 'listening' | 'finishing';

export interface Bubble {
  // What it is doing, and since when it listens.
  say(kind: BubbleKind, since: number | null): void;
  close(): void;
}

interface Where {
  // The text box it stands over, and the microphone it comes from.
  box(): Element | null;
  mic(): Element | null;
  stop(): void;
}

const WORD = {
  preparing: 'voice.starting',
  loading: 'voice.preparing',
  listening: 'voice.listening',
  finishing: 'voice.finishing',
} as const;

// Kept from the edges of the box and of what is seen.
const GAP = 6;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string) => {
  const el = document.createElement(tag);
  el.className = name;
  return el;
};

// Whether some text shows inside `area`: what is topmost at points across it, and its own words.
function reads(area: DOMRect, own: Element): boolean {
  if (typeof document.elementsFromPoint !== 'function') return false;
  const range = document.createRange();
  for (const fx of [0.04, 0.27, 0.5, 0.73, 0.96]) {
    for (const fy of [0.15, 0.5, 0.85]) {
      const under = document
        .elementsFromPoint(area.left + area.width * fx, area.top + area.height * fy)
        .find((el) => !own.contains(el));
      for (const node of under?.childNodes ?? []) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        for (const line of range.getClientRects?.() ?? []) {
          if (
            line.left < area.right &&
            line.right > area.left &&
            line.top < area.bottom &&
            line.bottom > area.top
          )
            return true;
        }
      }
    }
  }
  return false;
}

let shown: (() => void) | null = null;

export function openBubble(where: Where): Bubble {
  // One at a time: another box's goes back into its own microphone.
  shown?.();

  const bubble = make('div', 'vc-bubble');
  bubble.setAttribute('role', 'group');
  bubble.setAttribute('aria-label', t('voice.title'));
  const body = make('div', 'vc-bubble-in');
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
  // The keyboard stays up and the caret where it was; a sheet under it is not dragged.
  stop.addEventListener('mousedown', (event) => event.preventDefault());
  bubble.addEventListener('pointerdown', (event) => event.stopPropagation());
  stop.addEventListener('click', () => where.stop());
  body.append(mark, word, clock, stop);
  bubble.append(body);

  const host =
    where.box()?.closest('[role="dialog"]') ?? document.getElementById('layer') ?? document.body;
  ownLayer(bubble);
  host.append(bubble);

  let since: number | null = null;
  const tick = () => {
    const seconds = since === null ? 0 : Math.max(0, Math.floor((Date.now() - since) / 1000));
    const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (clock.textContent !== text) clock.textContent = text;
  };
  const ticking = setInterval(tick, 500);

  // Where it stands: over the box, at the side where nothing is written, else at the microphone's
  // side; never on the box or the microphone (where the box is at the top of what is seen, under
  // it). Sides are chosen again only when the box has moved.
  let chosen = { key: '', x: 0, y: 0 };
  let at = { left: 0, top: 0 };
  const place = () => {
    const box = where.box();
    if (!box) return;
    const around = (box.closest('.hb-composer') ?? box).getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = bubble;
    const key = [around.left, around.top, around.width, around.height, width]
      .map(Math.round)
      .join(' ');
    if (key !== chosen.key) {
      const above = around.top - height - GAP;
      const fits = above >= (window.visualViewport?.offsetTop ?? 0);
      const mic = where.mic()?.getBoundingClientRect();
      const under = Math.max(around.bottom, mic?.bottom ?? 0) + GAP;
      const y = fits ? above : under;
      const right = around.right - width - GAP;
      const left = around.left + GAP;
      const rtl = getComputedStyle(box).direction === 'rtl';
      const sides = rtl ? [left, right] : [right, left];
      const free = [...sides, (left + right) / 2].find(
        (x) => !reads(new DOMRect(x, y, width, height), bubble),
      );
      chosen = { key, x: free ?? sides[0] ?? right, y };
    }
    const now = bubble.getBoundingClientRect();
    if (Math.abs(chosen.x - now.left) < 0.5 && Math.abs(chosen.y - now.top) < 0.5) return;
    at = { left: at.left + chosen.x - now.left, top: at.top + chosen.y - now.top };
    bubble.style.left = `${at.left}px`;
    bubble.style.top = `${at.top}px`;
  };

  // The mark follows the voice on a soft spring; still where motion is reduced.
  let loud = 0;
  let level = 0;
  let speed = 0;
  const still = reduced();
  const deaf = still
    ? () => undefined
    : subscribeLevel((next) => {
        loud = Math.max(loud, next);
      });
  let frame = 0;
  const follow = () => {
    place();
    if (!still) {
      speed = (speed + (loud - level) * 0.055) * 0.74;
      level += speed;
      loud *= 0.93;
      const by = Math.max(0, level);
      near.style.transform = `scale(${1 + by * 0.75})`;
      near.style.opacity = `${0.14 + by * 0.2}`;
      far.style.transform = `scale(${1 + by * 1.35})`;
      far.style.opacity = `${by * 0.16}`;
      node.style.transform = `scale(${1 + by * 0.18})`;
    }
    frame = requestAnimationFrame(follow);
  };

  // From the microphone to where it stands, and back.
  const fromMic = (): Keyframe => {
    const mic = where.mic()?.getBoundingClientRect();
    const own = bubble.getBoundingClientRect();
    if (still || !mic || mic.width === 0) return { opacity: 0 };
    const x = mic.left + mic.width / 2 - (own.left + own.width / 2);
    const y = mic.top + mic.height / 2 - (own.top + own.height / 2);
    return { opacity: 0, transform: `translate(${x}px, ${y}px) scale(0.18)` };
  };
  const rest: Keyframe = still ? { opacity: 1 } : { opacity: 1, transform: 'none' };

  let born = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (shown === close) shown = null;
    cancelAnimationFrame(frame);
    clearInterval(ticking);
    deaf();
    bubble.setAttribute('data-leaving', '');
    const gone = () => bubble.remove();
    if (!born || typeof body.animate !== 'function') return gone();
    const back = body.animate([rest, fromMic()], {
      duration: still ? 160 : 420,
      easing: still ? C.drift : C.glide,
      fill: 'forwards',
    });
    back.finished.then(gone, gone);
  };
  shown = close;

  return {
    say(kind, at) {
      if (closed) return;
      bubble.dataset.kind = kind;
      since = at;
      word.textContent = t(WORD[kind]);
      clock.hidden = kind !== 'listening' && kind !== 'loading';
      stop.hidden = kind === 'finishing';
      tick();
      if (born) return;
      born = true;
      place();
      frame = requestAnimationFrame(follow);
      body.animate?.([fromMic(), rest], {
        duration: still ? 200 : 620,
        easing: still ? C.drift : C.settle,
      });
    },
    close,
  };
}
