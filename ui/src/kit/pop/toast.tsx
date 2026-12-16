import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/i18n.ts';
import { Choreo, part } from '../../motion/choreo.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { useEscape } from '../escape.ts';
import { Icon } from '../Icon.tsx';
import { GLINT, glint } from './glint.ts';
import { layerEl } from './Pop.tsx';

// Toasts (mock:3423-3469, MOTION §3.3): one surface in one place per layout (pops.css, phone.css). On
// the desk it stands in the middle of the top bar, where only the mark is, and the mark gives way
// while it stays; on the phone, under the bar. A second message replaces the first in place (the old
// one up, the new from below) and restarts the time; a glint runs along the line on both. Paused
// while hovered, focused or opened whole. It can always be closed (the cross, Escape, a swipe on a
// finger); closing one that offers Deshacer gives up the undo and never does it. Deshacer closes it
// and undoes at once; an action (Abrirlo) closes it and acts.

export type ToastAction = { label: string; run: () => void };

export type ToastOptions = {
  msg: ReactNode;
  id?: string;
  undo?: () => void;
  action?: ToastAction;
  node?: boolean;
  // A failure: it stays until it is closed, or until the same thing is tried again and goes through
  // (`cleared(fail)`). The key names the thing that failed. It also goes when the person leaves the
  // page it is about (the route changes), unless it is about the connection (`link`): that one goes
  // when the connection returns or the queue next succeeds, whatever the page.
  fail?: string;
  link?: boolean;
  // The item's own title, which a screen reader hears with the words (the notice shows its id and
  // says no title, to stay on one line).
  title?: string;
  // News nobody asked for (an agent's question, an offer, an update, what the queue sent): it never
  // takes the place of a standing undo or failure. It waits for it to end, and is dropped if
  // `valid()` says it is not true any more, or if it is older than half a minute by then.
  news?: boolean;
  valid?: () => boolean;
};

const TITLE_GAP = 8;

// Where a toast stands so as not to lie over the page's title, and the room the page makes under the
// title for it. `box` is where the toast would stand (its own place), `title` the page's title, both
// in the viewport. Null when it does not cover the title (and has not had to move off it, `held`), or
// when it cannot move (`topAnchored` is false: the desk's toast stands in the bar and goes nowhere).
export function clearOfTitle(o: {
  box: { top: number; bottom: number };
  title: { top: number; bottom: number };
  held: boolean;
  topAnchored: boolean;
}): { top: number; room: number } | null {
  if (!o.topAnchored) return null;
  const covers = o.box.top < o.title.bottom && o.box.bottom > o.title.top && o.title.bottom > 0;
  if (!covers && !o.held) return null;
  const height = o.box.bottom - o.box.top;
  return {
    top: Math.max(o.box.top, o.title.bottom + TITLE_GAP),
    room: Math.round(height + 2 * TITLE_GAP),
  };
}

// Where the desk's toast stands in the top bar: centred on the mark, as wide as fits the same on
// both sides of it between the two pills (and left of the assistant's panel when it is open), each
// with a gap. Under 320 px (a narrow window, zoom, a long agents pill) it never reaches a pill: it
// stands just under the bar, centred, as on the phone, and the mark stays.
const BAR_GAP = 16;
const BAR_MIN = 320;
const BAR_MAX = 640;
export function roomInBar(o: {
  viewport: number;
  startEnd: number;
  endStart: number;
  centre: number;
  panelLeft: number | null;
}): { l: number; r: number; under: boolean } {
  const cap = o.panelLeft === null ? 0 : Math.max(0, o.viewport - o.panelLeft) + BAR_GAP;
  const right = Math.min(
    o.endStart - BAR_GAP,
    o.panelLeft === null ? o.viewport : o.panelLeft - BAR_GAP,
  );
  const half = Math.min(o.centre - (o.startEnd + BAR_GAP), right - o.centre);
  const width = Math.min(BAR_MAX, 2 * half);
  if (width >= BAR_MIN)
    return {
      l: Math.round(o.centre - width / 2),
      r: Math.round(o.viewport - (o.centre + width / 2)),
      under: false,
    };
  return { l: BAR_GAP, r: Math.max(BAR_GAP, cap), under: true };
}

// What on a phone page stands under the top bar and holds a way back, a choice or the title: a page
// marks its own `data-toast-clear`. Hablar's two tabs (Conversación, Historial) are named here, the
// views/hablar files being another's to change for now.
const PAGE_HEADS = '[data-toast-clear], .hb-tabs';

type Shown = ToastOptions & { seq: number; at: number };

// News older than this, when its turn comes, is not news.
const STALE_MS = 30_000;

// How long a toast stands: about five seconds for a notice that only says what happened, ten for one
// that offers a move (Deshacer, Responder), where a slow finger needs the time; and double either for
// a person on a finger or who asked for less motion (the calm). A failure stays. Hover, focus and a
// text opened whole hold it besides.
const DWELL = 5_000;
const DWELL_MOVE = 10_000;
// What is left when a hold ends: a person who looked away for a moment is not rushed.
const RESUME = 4_000;

export function dwellFor(o: Pick<ToastOptions, 'undo' | 'action' | 'fail'>, calm: boolean): number {
  if (o.fail) return Number.POSITIVE_INFINITY;
  const base = o.undo || o.action ? DWELL_MOVE : DWELL;
  return calm ? base * 2 : base;
}

export const afterHold = (left: number): number => Math.max(RESUME, left);

const isCalm = (): boolean =>
  reduced() || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);

// How long a notice that goes with a toast stands, for this person now: the one rule, for whatever
// says the same thing as its toast (the bulk tray's receipt).
export const noticeDwell = (o: Pick<ToastOptions, 'undo' | 'action'>): number =>
  dwellFor(o, isCalm());

// The key that goes to the toast's move from wherever the focus is (the toast stands at the end of
// the page, past the rail and the thread). Alt+Shift+Z: «Z» for Deshacer, and no text box or
// browser menu owns it.
export const reachesToast = (
  e: Pick<KeyboardEvent, 'code' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>,
): boolean => e.code === 'KeyZ' && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey;

// The ordinary undo key: Ctrl+Z, or Cmd+Z, with no Shift (redo) and no Alt.
export const undoesToast = (
  e: Pick<KeyboardEvent, 'key' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>,
): boolean => e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;

const inTextBox = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input, textarea, select'));

// A mouse resting on the toast holds it up; a finger never does: a tap fires mouseenter with no
// mouseleave after it, and the toast stayed over Triage's buttons for minutes (P7-4).
export const holdsOn = (pointerType: string): boolean => pointerType === 'mouse';

// A drag along the toast that sends it away: far enough sideways, and more sideways than down.
const SWIPE = 64;
export const swipesAway = (dx: number, dy: number): boolean =>
  Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5;

let seqN = 0;
// The toast on the surface now (or the last that was).
let latest: Shown | null = null;
// The seq of the last toast the host has finished closing.
let endedSeq = 0;
// What waits for the surface: news nobody asked for, and an error a newer toast covered.
let waiting: Shown[] = [];
// What a screen reader is told with no surface (a result the page already shows): `announce`.
let said: { seq: number; text: string } = { seq: 0, text: '' };
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of listeners) fn();
};

// A toast stands while it has not been closed. One with something to keep (an undo, an action, a
// failure) is not taken from the person by news they did not ask for.
const standing = (): Shown | null => (latest && latest.seq > endedSeq ? latest : null);
const keeps = (s: Shown): boolean => !!(s.undo || s.action || s.fail);

if (typeof window !== 'undefined') {
  // The person left the page: what failed there is no news there. A failure about the connection
  // stays, until the connection returns.
  window.addEventListener('hashchange', () => {
    waiting = waiting.filter((w) => !(w.fail && !w.link));
    const now = standing();
    if (now?.fail && !now.link && away !== now.seq) {
      away = now.seq;
      notify();
    }
  });
}

export function toast(o: ToastOptions): void {
  const s: Shown = { ...o, seq: ++seqN, at: Date.now() };
  const now = standing();
  if (now && away !== now.seq) {
    // News does not take the place of what the person has not read the end of.
    if (o.news && keeps(now)) {
      waiting.push(s);
      return;
    }
    // Their own new move takes the surface; a failure it covers comes back after it.
    if (now.fail && now.fail !== o.fail) waiting.unshift(now);
  }
  latest = s;
  notify();
}

// The host has closed the toast it showed: the next that waits, if it is still news, takes its turn.
export function ended(seq: number): void {
  endedSeq = Math.max(endedSeq, seq);
  const t0 = Date.now();
  while (waiting.length > 0) {
    const next = waiting.shift();
    if (!next) break;
    if (next.news && (t0 - next.at > STALE_MS || next.valid?.() === false)) continue;
    // What was already sent away (the person opened another item) does not come back.
    if (!next.news && next.valid?.() === false) continue;
    latest = next;
    notify();
    return;
  }
}

// A result the screen already shows, so no surface says it again: only the reader's live region does.
export function announce(text: string): void {
  said = { seq: said.seq + 1, text };
  for (const fn of listeners) fn();
}

// The last toast sent so far. A host that mounts later (after a page without one)
// starts past it, so it shows only what is sent from then on.
export const seenAtMount = (): number => latest?.seq ?? 0;

// An item page opened: a toast about another item (or none) goes. Its Deshacer undoes a move
// made on the page just left, and on the phone it sat over the next item's Aprobar: a tap meant
// for it undid the move before (P7-R2-1).
let away = 0;
export function itemOpened(id: string): void {
  waiting = waiting.filter((w) => !(w.fail && !w.link && w.id !== id));
  if (!latest || latest.id === id || away === latest.seq) return;
  away = latest.seq;
  notify();
}

// What a toast about an item offered to undo has happened past (an agent took the approved item on
// to Done): its Deshacer is a lie now, so the toast goes (D-a2a21a). Only the toast about this item
// that stands is sent away; another one stays.
export function retireToast(id: string): void {
  waiting = waiting.filter((w) => w.id !== id || !w.undo);
  if (!latest || latest.id !== id || away === latest.seq) return;
  away = latest.seq;
  notify();
}

// The thing a failure toast named went through when tried again: the failure goes, whether it
// stands or waits.
export function cleared(fail: string): void {
  waiting = waiting.filter((w) => w.fail !== fail);
  if (!latest || latest.fail !== fail || away === latest.seq) return;
  away = latest.seq;
  notify();
}

// The toast last sent away by an opening, by its seq.
export const sentAway = (): number => away;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

type Msg = { seq: number; msg: ReactNode; id?: string | undefined; out?: boolean };

// The phone's width: the toast has the phone's place under it and the desk's over it, and a window
// that crosses the line changes place while a toast stands.
const NARROW = '(max-width: 720px)';
const subscribeNarrow = (fn: () => void) => {
  if (typeof matchMedia !== 'function') return () => undefined;
  const mq = matchMedia(NARROW);
  mq.addEventListener('change', fn);
  return () => mq.removeEventListener('change', fn);
};
const useNarrow = (): boolean =>
  useSyncExternalStore(
    subscribeNarrow,
    () => typeof matchMedia === 'function' && matchMedia(NARROW).matches,
    () => false,
  );

export function ToastHost() {
  const next = useSyncExternalStore(
    subscribe,
    () => latest,
    () => null,
  );
  const told = useSyncExternalStore(
    subscribe,
    () => said,
    () => said,
  );
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [undo, setUndo] = useState<(() => void) | undefined>(undefined);
  const [action, setAction] = useState<ToastAction | undefined>(undefined);
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  // The text cut at two lines (it has a «ver más»), and opened whole.
  const [cut, setCut] = useState(false);
  const [whole, setWhole] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const choreo = useRef<Choreo | null>(null);
  // Sweeps the outgoing message; cleared when the host goes.
  const sweep = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(sweep.current), []);
  const seen = useRef(seenAtMount());
  // What a screen reader is told: set into a live region that is on the page before it is needed.
  const [say, setSay] = useState('');
  const dwell = useRef({ left: DWELL, t0: 0, timer: 0, due: Number.POSITIVE_INFINITY });
  const replaced = useRef(false);
  const pendingNode = useRef(false);
  // What holds the time still: a mouse over it, the keyboard's focus, the text opened whole.
  const holds = useRef({ pointer: false, focus: false, whole: false });
  const paused = useRef(false);
  // Once it starts to leave it offers nothing: no undo by a click, nor by Ctrl+Z.
  const leaving = useRef(false);
  const heard = useRef<string | undefined>(undefined);

  const close = () => {
    clearTimeout(dwell.current.timer);
    const ch = choreo.current;
    if (!ch) return;
    leaving.current = true;
    setClosing(true);
    const shown = seen.current;
    ch.go(0).then((cur) => {
      if (cur && ch.dir === 0) {
        choreo.current = null;
        holds.current = { pointer: false, focus: false, whole: false };
        paused.current = false;
        setMounted(false);
        setMsgs([]);
        setSay('');
        setWhole(false);
        setCut(false);
        ended(shown);
      }
    });
  };
  // Closed by the person: the move it offered is given up, never done.
  const dismiss = () => {
    leaving.current = true;
    setUndo(undefined);
    setAction(undefined);
    close();
  };
  const arm = () => {
    clearTimeout(dwell.current.timer);
    dwell.current.t0 = performance.now();
    if (!Number.isFinite(dwell.current.left)) {
      dwell.current.due = Number.POSITIVE_INFINITY;
      return;
    }
    dwell.current.due = dwell.current.t0 + dwell.current.left;
    dwell.current.timer = window.setTimeout(close, dwell.current.left);
  };
  const pause = () => {
    clearTimeout(dwell.current.timer);
    dwell.current.due = Number.POSITIVE_INFINITY;
    dwell.current.left = afterHold(dwell.current.left - (performance.now() - dwell.current.t0));
  };
  // The time runs only while nothing holds it.
  const sync = () => {
    const h = holds.current;
    const any = h.pointer || h.focus || h.whole;
    if (any && !paused.current) {
      paused.current = true;
      pause();
    } else if (!any && paused.current) {
      paused.current = false;
      arm();
    }
  };
  const hold = (what: 'pointer' | 'focus' | 'whole', on: boolean) => {
    holds.current[what] = on;
    sync();
  };
  // What holds this toast now, read from the page as it is: the mouse over it, the keyboard's focus
  // in it. A hold made on a toast that has gone must not outlive it (the focus Alt+Shift+Z gave, put
  // away by Escape, gave no blur), and a message that replaces another under the mouse is held.
  const readHolds = () => {
    const node = el.current;
    const is = (n: Element | null, sel: string): boolean => {
      try {
        return !!n?.matches(sel);
      } catch {
        return false;
      }
    };
    const active = document.activeElement;
    holds.current.pointer = is(node, ':hover');
    holds.current.focus =
      !!node && !!active && node.contains(active) && is(active, ':focus-visible');
    sync();
  };

  // A new toast: open the surface, or replace the message in place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new toast only
  useEffect(() => {
    if (!next || next.seq === seen.current) return;
    seen.current = next.seq;
    heard.current = next.title;
    setUndo(() => next.undo);
    setAction(next.action);
    const showing = mounted && choreo.current?.dir === 1;
    // The same words said again while they stand are the same notice: it keeps its time running
    // anew and is not set down a second time, where a screen reader would say it twice.
    const current = msgs.filter((m) => !m.out).at(-1);
    if (
      showing &&
      current &&
      typeof next.msg === 'string' &&
      current.msg === next.msg &&
      current.id === next.id
    ) {
      dwell.current.left = dwellFor(next, isCalm());
      paused.current = false;
      arm();
      readHolds();
      return;
    }
    replaced.current = showing;
    pendingNode.current = !!next.node;
    // A new message starts shut, and its time and its holds are its own.
    holds.current = { pointer: false, focus: false, whole: false };
    leaving.current = false;
    setWhole(false);
    setCut(false);
    setClosing(false);
    setMsgs((was) =>
      showing
        ? [
            ...was.filter((m) => !m.out).map((m) => ({ ...m, out: true })),
            { seq: next.seq, msg: next.msg, id: next.id },
          ]
        : [{ seq: next.seq, msg: next.msg, id: next.id }],
    );
    setMounted(true);
    dwell.current.left = dwellFor(next, isCalm());
    paused.current = false;
    arm();
  }, [next]);

  // What the surface says, handed to the live region once it is drawn: the words, whole whatever the
  // surface shows of them, and for a toast with a move the key that reaches it.
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || !msgs.length) return;
    const words = [...node.querySelectorAll('.tmsg:not(.out)')]
      .map((p) =>
        [...p.childNodes]
          .map((n) => n.textContent)
          .join(' ')
          .trim(),
      )
      .join(' ');
    const spoken = heard.current ? `${words}. ${heard.current}` : words;
    const move = action?.label ?? (undo ? t('toast.undo') : undefined);
    setSay(move ? `${spoken} ${t('toast.reach', { move })}` : spoken);
  }, [msgs, undo, action]);

  // Once the surface is drawn for a message: what holds it is read from the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each message
  useEffect(() => {
    if (mounted && msgs.length) readHolds();
  }, [msgs]);

  // A result the page shows already: said to the reader only.
  useEffect(() => {
    if (told.seq) setSay(told.text);
  }, [told]);

  // Cut at two lines? Measured on the text as drawn, again when its room changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measures again when the messages change
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || !mounted) return;
    const measure = () => {
      const p = node.querySelector<HTMLElement>('.tmsg:not(.out)');
      if (!p || whole) return;
      setCut(p.scrollHeight > p.clientHeight + 1);
    };
    measure();
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    seen?.observe(node);
    return () => seen?.disconnect();
  }, [mounted, msgs, whole]);

  // The key that reaches the toast's move from wherever the focus is.
  useEffect(() => {
    const reach = (e: KeyboardEvent) => {
      if (!reachesToast(e)) return;
      const button = el.current?.querySelector<HTMLButtonElement>('.tbtns button:not([hidden])');
      if (!button) return;
      e.preventDefault();
      button.focus();
    };
    document.addEventListener('keydown', reach);
    return () => document.removeEventListener('keydown', reach);
  }, []);

  // Ctrl+Z (Cmd+Z) undoes the move while its toast stands (D-befe9d). A text box keeps its own undo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close reads refs only
  useEffect(() => {
    if (!undo || !mounted) return;
    let spent = false;
    const press = (e: KeyboardEvent) => {
      if (spent || leaving.current || !undoesToast(e) || inTextBox(e.target)) return;
      spent = true;
      e.preventDefault();
      const f = undo;
      setUndo(undefined);
      close();
      f();
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [undo, mounted]);

  // Escape closes it when nothing above it (a dialog, a menu, the assistant's panel) takes the key.
  useEscape(mounted && !closing, 'toast', () => dismiss());

  useLayoutEffect(() => {
    const node = el.current;
    if (!node || !msgs.length) return;
    const R = reduced();
    const box = node.querySelector<HTMLElement>('.msgs');
    const ub = node.querySelector<HTMLElement>('.tbtns');
    if (!choreo.current) {
      const fades = [box, ub].flatMap((x, i) => {
        const d = i ? 164 : 130;
        return [
          part(x, { opacity: 0 }, { opacity: 1 }, 360, 'drift', d),
          part(x, { filter: 'blur(1px)' }, { filter: 'blur(0px)' }, 300, 'drift', d),
          part(
            x,
            { transform: 'translateY(-3px)' },
            { transform: 'translateY(0px)' },
            400,
            'glide',
            d,
          ),
        ];
      });
      choreo.current = new Choreo([
        part(
          node.querySelector('.pline'),
          { transform: 'scaleX(0.001)' },
          { transform: 'scaleX(1)' },
          300,
          'glide',
          0,
        ),
        part(
          node.querySelector('.psurf'),
          { clipPath: 'inset(0px -40px 100% -40px)' },
          { clipPath: 'inset(0px -40px -40px -40px)' },
          460,
          'settle',
          50,
        ),
        part(
          node.querySelector('.pin'),
          { transform: 'translateY(-8px)' },
          { transform: 'translateY(0px)' },
          460,
          'settle',
          50,
        ),
        ...fades,
        part(node, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
      ]);
      choreo.current.go(1);
      glint(node, GLINT.open);
    } else if (choreo.current.dir === 0) choreo.current.go(1);
    if (replaced.current) {
      replaced.current = false;
      const old =
        node.querySelector<HTMLElement>('.tmsg.out:last-of-type') ??
        node.querySelector<HTMLElement>('.tmsg.out');
      const nw = node.querySelector<HTMLElement>('.tmsg:not(.out)');
      if (R) {
        old?.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 160,
          easing: C.drift,
          fill: 'forwards',
        });
        nw?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
      } else {
        old?.animate(
          [
            { transform: 'translateY(0px)', filter: 'blur(0px)', opacity: 1 },
            { transform: 'translateY(-6px)', filter: 'blur(1px)', opacity: 0 },
          ],
          { duration: 260, easing: C.glide, fill: 'forwards' },
        );
        nw?.animate(
          [
            { transform: 'translateY(6px)', filter: 'blur(1px)', opacity: 0 },
            { transform: 'translateY(0px)', filter: 'blur(0px)', opacity: 1 },
          ],
          { duration: 380, delay: 90, easing: C.glide, fill: 'backwards' },
        );
        glint(node, GLINT.replace);
      }
      clearTimeout(sweep.current);
      sweep.current = window.setTimeout(() => setMsgs((was) => was.filter((m) => !m.out)), 400);
    }
    if (pendingNode.current && !R) {
      pendingNode.current = false;
      const n = node.querySelector<HTMLElement>('.tnode');
      const W = node.offsetWidth;
      n?.animate(
        [
          { transform: 'translateX(0px)', opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { transform: `translateX(${W - 12}px)`, opacity: 1, offset: 0.85 },
          { transform: `translateX(${W - 12}px)`, opacity: 0 },
        ],
        { duration: 760, delay: 120, easing: C.ink, fill: 'both' },
      );
    }
  }, [msgs]);

  useEffect(() => () => clearTimeout(dwell.current.timer), []);
  // A host that goes takes its surface with it: what stood there is over, and what waited for it
  // has no surface to wait for.
  useEffect(
    () => () => {
      endedSeq = Math.max(endedSeq, latest?.seq ?? 0);
      waiting = [];
    },
    [],
  );

  // The desk's toast stands in the middle of the top bar, centred on the mark, where only it is: while
  // it stays the mark gives way (shell.css). It is as wide as fits the same on both sides of the
  // mark between the pills (and the assistant's panel, when open); where that is under 320 px it
  // stands just under the bar, centred, and the mark stays. Measured again when a pill changes its
  // width, when the window resizes, when the panel opens and when the window crosses the phone's.
  const narrow = useNarrow();
  // biome-ignore lint/correctness/useExhaustiveDependencies: it measures again when the message changes
  useEffect(() => {
    const node = el.current;
    if (!mounted || closing || !node) return;
    const root = document.documentElement;
    if (narrow) {
      root.setAttribute('data-toast', 'phone');
      return () => root.removeAttribute('data-toast');
    }
    const place = () => {
      const edge = (side: 'start' | 'end') => {
        const rects = [...document.querySelectorAll<HTMLElement>(`.topbar .tb-${side} > *`)].map(
          (n) => n.getBoundingClientRect(),
        );
        return side === 'start'
          ? Math.max(0, ...rects.map((r) => r.right))
          : Math.min(window.innerWidth, ...rects.map((r) => r.left));
      };
      const mark = document.querySelector('.topbar .brand')?.getBoundingClientRect();
      // The panel's width as it stands once open (it slides in, so its box is not the place yet).
      const width = Number.parseFloat(getComputedStyle(root).getPropertyValue('--ap-w')) || 520;
      const panel = root.hasAttribute('data-panel')
        ? window.innerWidth - Math.min(width, window.innerWidth)
        : null;
      const room = roomInBar({
        viewport: window.innerWidth,
        startEnd: edge('start'),
        endStart: edge('end'),
        centre: mark ? mark.left + mark.width / 2 : window.innerWidth / 2,
        panelLeft: panel,
      });
      node.style.setProperty('--toast-l', `${room.l}px`);
      node.style.setProperty('--toast-r', `${room.r}px`);
      node.setAttribute('data-place', room.under ? 'under' : 'bar');
      root.setAttribute('data-toast', room.under ? 'under' : 'bar');
    };
    place();
    window.addEventListener('resize', place);
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    // Each pill and the mark: one that changes its width (the agents pill says more) moves the room.
    for (const n of document.querySelectorAll(
      '.topbar, .topbar .tb-start > *, .topbar .tb-end > *',
    ))
      seen?.observe(n);
    // The panel opening or closing while the toast stands.
    const panelSeen = typeof MutationObserver === 'undefined' ? null : new MutationObserver(place);
    panelSeen?.observe(root, { attributes: true, attributeFilter: ['data-panel'] });
    return () => {
      window.removeEventListener('resize', place);
      seen?.disconnect();
      panelSeen?.disconnect();
      node.style.removeProperty('--toast-l');
      node.style.removeProperty('--toast-r');
      node.removeAttribute('data-place');
      root.removeAttribute('data-toast');
    };
  }, [mounted, closing, msgs, narrow]);

  // On the phone a toast stands under the bar, and a page whose title it would cover (Triage, the
  // item's headline: D-07274b, D-e3d582, D-4e8928) marks it `data-toast-clear`: the toast then
  // stands under the title instead and the page makes the room (`--toast-title-room`, the margin
  // under the title), so it covers neither the title nor, when the title is in view, what comes
  // after. The room stays while the toast does: content that moved back as the title scrolled off
  // would jump under the finger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it places again when the message changes (its height does)
  useEffect(() => {
    const node = el.current;
    const root = document.documentElement;
    if (!mounted || !node || !narrow) return;
    let held = false;
    let frame = 0;
    const place = () => {
      frame = 0;
      // The page in front: a page pushed over another (the item over its board) comes later.
      const title = [...document.querySelectorAll<HTMLElement>(PAGE_HEADS)]
        .reverse()
        .find((n) => n.checkVisibility?.() ?? true);
      node.style.removeProperty('top');
      if (!title) {
        held = false;
        root.style.removeProperty('--toast-title-room');
        return;
      }
      const box = node.getBoundingClientRect();
      const head = title.getBoundingClientRect();
      const at = clearOfTitle({ box, title: head, held, topAnchored: true });
      if (!at) return;
      held = true;
      node.style.top = `${at.top}px`;
      root.style.setProperty('--toast-title-room', `${at.room}px`);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    document.addEventListener('scroll', soon, { capture: true, passive: true });
    window.addEventListener('resize', soon);
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    seen?.observe(node);
    // A page that goes while the toast stays (the item after an approval, back to its board) leaves
    // its title for the next page's: the toast looks again.
    const look = window.setInterval(soon, 300);
    return () => {
      window.clearInterval(look);
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', soon, { capture: true });
      window.removeEventListener('resize', soon);
      seen?.disconnect();
      node.style.removeProperty('top');
      root.style.removeProperty('--toast-title-room');
    };
  }, [mounted, msgs, narrow]);

  // A page that was in the background (a phone locked, a hidden tab) throttles its timers: its
  // toast sat there an hour over Te toca (field study 4). Back in view, a toast past its time goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close reads refs only
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && performance.now() > dwell.current.due) close();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  const gone = useSyncExternalStore(subscribe, sentAway, () => 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when an opening sends one away only
  useEffect(() => {
    if (gone && gone === seen.current) close();
  }, [gone]);

  // A finger drags the toast sideways to send it away; short of that it comes back.
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('button')) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const node = el.current;
    if (!d || !node || d.id !== e.pointerId || reduced()) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 8) {
      node.style.transition = 'none';
      node.style.transform = `translateX(${dx}px)`;
      node.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / 220));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    const node = el.current;
    if (!d || !node || d.id !== e.pointerId) return;
    const swiped = swipesAway(e.clientX - d.x, e.clientY - d.y);
    node.style.transition = '';
    node.style.removeProperty('transform');
    node.style.removeProperty('opacity');
    if (swiped) dismiss();
  };

  // The reader's own region stands on the page always, empty until a toast comes (a region made with
  // its words already in it is not announced); the surface it mirrors does not speak twice.
  const announcer = (
    <p className="visually-hidden" role="status" aria-live="polite" data-toast-say="">
      {say}
    </p>
  );
  if (!mounted) return announcer;
  const surface = (
    <div
      ref={el}
      className="pop e-top toast"
      role="status"
      aria-live="off"
      onPointerEnter={(e) => holdsOn(e.pointerType) && hold('pointer', true)}
      onPointerLeave={(e) => holdsOn(e.pointerType) && hold('pointer', false)}
      // Only a keyboard's focus holds it: a tap focuses Deshacer too.
      onFocus={(e) => e.target.matches(':focus-visible') && hold('focus', true)}
      onBlur={() => hold('focus', false)}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <i className="pline">
        <i className="glint" />
      </i>
      <div className="psurf">
        <div className="pin">
          <span className="msgs">
            {msgs.map((m) => (
              <p
                key={m.seq}
                className={[m.out ? 'tmsg out' : 'tmsg', whole && !m.out ? 'whole' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                {m.id ? <span className="id">{m.id}</span> : null}
                {m.msg}
              </p>
            ))}
            {cut || whole ? (
              <button
                type="button"
                className="tmore"
                aria-expanded={whole}
                onClick={() => {
                  setWhole(!whole);
                  hold('whole', !whole);
                }}
              >
                {t(whole ? 'toast.less' : 'toast.more')}
              </button>
            ) : null}
          </span>
          <span className="tbtns">
            <button
              type="button"
              className="btn quiet sm"
              data-act=""
              hidden={!action}
              onClick={() => {
                if (leaving.current) return;
                const f = action?.run;
                close();
                f?.();
              }}
            >
              {action?.label}
            </button>
            <button
              type="button"
              className="btn quiet sm"
              data-undo=""
              hidden={!undo}
              onClick={() => {
                if (leaving.current) return;
                const f = undo;
                close();
                f?.();
              }}
            >
              {t('toast.undo')}
            </button>
            <button
              type="button"
              className="tclose"
              data-close=""
              aria-label={t('toast.close')}
              onClick={dismiss}
            >
              <Icon name="close" />
            </button>
          </span>
        </div>
      </div>
      <i className="tnode" aria-hidden="true">
        <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden="true">
          <circle r="4" fill="var(--you)" />
        </svg>
      </i>
    </div>
  );
  const layer = layerEl();
  return (
    <>
      {announcer}
      {layer ? createPortal(surface, layer) : surface}
    </>
  );
}
