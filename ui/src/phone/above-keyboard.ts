import { type RefObject, useEffect } from 'react';
import { revealAbove } from './reveal.ts';

// Writing to the assistant on a phone. The keyboard covers the page without making it shorter (iOS
// always, Chrome since 108), so the box stayed under the keys and the browser slid the whole page,
// its bottom bar too, to find it. While the keyboard is up for the box, the app is as tall as what
// is seen (hablar.css reads `data-talk-keys`, `--seen-h` and `--seen-top`): the box stands on the
// keys and only the thread moves.
//
// `inThread`: the box is one that opens inside the thread (the words of an answer), not the one at
// its foot. The one at the foot waits (`data-talk-answer`), so the thread ends on the keys, and the
// thread is moved until the box and its button show, as the keyboard comes and as the words grow.

// Less than this is the browser's own bar coming and going, never a keyboard.
const KEYBOARD_MIN = 120;
// Under this (a phone on its side) there is room for the box and little else: the top bar goes too.
const TIGHT = 200;

type Seen = { height: number; offsetTop: number; scale: number };

// The part of the page seen over the keyboard, or null without one. A page the person zoomed in on
// is left alone: there the seen part is small because they asked for it.
export function seenOverKeyboard(
  innerHeight: number,
  seen: Seen,
): { height: number; top: number } | null {
  if (seen.scale > 1.01 || innerHeight - seen.height < KEYBOARD_MIN) return null;
  return { height: Math.round(seen.height), top: Math.max(0, Math.round(seen.offsetTop)) };
}

// Whether something from `from` up can still scroll the way the finger goes. A drag nothing takes
// would slide the whole page under the keyboard.
export function takesDrag(from: Element | null, dx: number, dy: number): boolean {
  const across = Math.abs(dx) > Math.abs(dy);
  for (let el = from; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    const overflow = across ? style.overflowX : style.overflowY;
    if (!/auto|scroll/.test(overflow)) continue;
    const at = across ? el.scrollLeft : el.scrollTop;
    const end = across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    // A finger going down (or right) asks for what is before.
    if ((across ? dx : dy) > 0 ? at > 0 : at < end - 1) return true;
  }
  return false;
}

export function useAboveKeyboard(
  box: RefObject<HTMLElement | null>,
  on: boolean,
  inThread = false,
): void {
  useEffect(() => {
    const el = box.current;
    const vv = window.visualViewport;
    if (!on || !el || !vv) return;
    const root = document.documentElement;
    let up = false;
    let from: { x: number; y: number } | null = null;
    let frame = 0;
    // After the app has taken its new height, and again when the thread has settled.
    const follow = () => {
      if (!inThread || !up) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        revealAbove(el);
        frame = requestAnimationFrame(() => revealAbove(el));
      });
    };

    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      from = touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      // Two fingers are a zoom: the person's.
      if (!touch || !from || event.touches.length > 1 || !event.cancelable) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!takesDrag(target, touch.clientX - from.x, touch.clientY - from.y))
        event.preventDefault();
    };

    const down = () => {
      if (!up) return;
      up = false;
      delete root.dataset.talkKeys;
      if (inThread) delete root.dataset.talkAnswer;
      root.style.removeProperty('--seen-h');
      root.style.removeProperty('--seen-top');
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
    };
    const read = () => {
      const seen = seenOverKeyboard(window.innerHeight, vv);
      // It ends with the keyboard, not with the focus: a tap on Enviar takes the focus first, and a
      // page that moved then would take the button from under the finger.
      if (!seen) return down();
      if (!up && !el.contains(document.activeElement)) return;
      if (!up) {
        up = true;
        document.addEventListener('touchstart', start, { passive: true });
        document.addEventListener('touchmove', move, { passive: false });
      }
      root.dataset.talkKeys = seen.height < TIGHT ? 'tight' : '';
      if (inThread) root.dataset.talkAnswer = '';
      root.style.setProperty('--seen-h', `${seen.height}px`);
      root.style.setProperty('--seen-top', `${seen.top}px`);
      follow();
    };
    read();
    el.addEventListener('focusin', read);
    el.addEventListener('input', follow);
    vv.addEventListener('resize', read);
    vv.addEventListener('scroll', read);
    return () => {
      down();
      cancelAnimationFrame(frame);
      el.removeEventListener('focusin', read);
      el.removeEventListener('input', follow);
      vv.removeEventListener('resize', read);
      vv.removeEventListener('scroll', read);
    };
  }, [box, on, inThread]);
}
