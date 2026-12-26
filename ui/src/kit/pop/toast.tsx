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
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { PHONE_QUERY } from '../../styles/phone-media.ts';
import { useEscape } from '../escape.ts';
import { Icon } from '../Icon.tsx';
import { type Place, Stage } from './toast-stage.ts';

// Toasts (MOTION §3.3): one capsule in one place per layout (pops.css, phone.css), born from the
// mark's O on the desk and from a small ring under the bar where there is no mark (toast-stage.ts).
// A second message replaces the first in place (the old words up, the new from below, the capsule
// changing size) and restarts the time, which counts from when the capsule is open. Paused while
// hovered, focused or opened whole. It can always be closed (the cross, Escape, a swipe on a
// finger); closing one that offers Deshacer gives up the undo and never does it. Deshacer closes it
// and undoes at once; an action (Abrirlo) closes it and acts.

export type ToastAction = { label: string; run: () => void };

export type ToastOptions = {
  msg: ReactNode;
  id?: string;
  undo?: () => void;
  action?: ToastAction;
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
  // Said once when this notice is over: closed, taken by another, or dropped without being shown
  // (what the update's row waits for before it stands where the capsule was).
  over?: () => void;
};

const HEAD_GAP = 12;

// The phone's toast has one place, under the top bar, on every page. What a page holds there and the
// person needs (a way back, the title, a choice) comes down by this many pixels, so the toast covers
// none of it and never goes to another place. None when the toast does not lie over it (a head lower
// on the page, or scrolled off).
export function roomOver(
  box: { top: number; bottom: number },
  head: { top: number; bottom: number },
) {
  const covers = box.top < head.bottom && box.bottom + HEAD_GAP > head.top && head.bottom > 0;
  return covers ? Math.ceil(box.bottom + HEAD_GAP - head.top) : 0;
}

// Where the desk's toast stands in the top bar: centred on the mark, as wide as fits the same on
// both sides of it between the two pills, each with a gap. Under 320 px (a narrow window, zoom, a
// long agents pill) it never reaches a pill: it stands just under the bar, centred, as on the phone,
// and the mark stays.
const BAR_GAP = 16;
const BAR_MIN = 320;
const BAR_MAX = 640;
export function roomInBar(o: {
  viewport: number;
  startEnd: number;
  endStart: number;
  centre: number;
}): { l: number; r: number; under: boolean } {
  const half = Math.min(o.centre - (o.startEnd + BAR_GAP), o.endStart - BAR_GAP - o.centre);
  const width = Math.min(BAR_MAX, 2 * half);
  if (width >= BAR_MIN)
    return {
      l: Math.round(o.centre - width / 2),
      r: Math.round(o.viewport - (o.centre + width / 2)),
      under: false,
    };
  return { l: BAR_GAP, r: BAR_GAP, under: true };
}

// With the assistant's panel open the toast is born inside it, with the phone's 12 px at each side,
// at the top of its thread: under the header and whatever else stands over the thread (the strip of
// what waits, the lanes' names), so it covers none of the panel's controls and moves nothing.
const PANEL_SIDE = 12;
const PANEL_UNDER = 8;
function roomInPanel(thread: Element): { l: number; r: number; top: number } {
  const asked = getComputedStyle(document.documentElement).getPropertyValue('--ap-w');
  // The panel's width as it stands once open (it slides in, so its box is not the place yet).
  const width = Math.min(Number.parseFloat(asked) || 520, window.innerWidth);
  return {
    l: Math.round(window.innerWidth - width + PANEL_SIDE),
    r: PANEL_SIDE,
    top: Math.round(thread.getBoundingClientRect().top + PANEL_UNDER),
  };
}

// What on a phone page stands under the top bar and holds a way back, a choice or the title: a page
// marks its own `data-toast-clear`. Hablar's two tabs (Conversación, Historial) are named here, the
// views/hablar files being another's to change for now.
const PAGE_HEADS = '[data-toast-clear], .hb-tabs';

// A move that takes the person to another page (an approval from the item's page goes back to
// Te toca) raises its notice a moment before the route changes, and the page that goes stays, fading,
// until the next one stands. A notice born then would stand under the head of the page that goes and
// jump to the bar when it is gone. So on the phone, where a page's head decides the place, it waits:
// up to HASH_WAIT for the route to change and, if it does, until the heads the old page held are gone,
// at the longest PAGE_MAX after the change. With no change it is born HASH_WAIT after it was asked.
const HASH_WAIT = 100;
const PAGE_POLL = 50;
const PAGE_MAX = 1200;

function awaitPage(go: () => void, placeNow: () => void): () => void {
  const heads = (): HTMLElement[] =>
    [...document.querySelectorAll<HTMLElement>(PAGE_HEADS)].filter(
      (n) => n.checkVisibility?.() ?? true,
    );
  const before = heads();
  let timer = 0;
  let poll = 0;
  let over = false;
  const stop = () => {
    over = true;
    window.removeEventListener('hashchange', changed);
    clearTimeout(timer);
    clearTimeout(poll);
  };
  const fire = () => {
    if (over) return;
    stop();
    placeNow();
    go();
  };
  function changed() {
    window.removeEventListener('hashchange', changed);
    clearTimeout(timer);
    const gone = () => before.every((n) => !n.isConnected || !(n.checkVisibility?.() ?? true));
    if (gone()) return fire();
    const look = () => {
      if (over) return;
      if (gone()) fire();
      else poll = window.setTimeout(look, PAGE_POLL);
    };
    poll = window.setTimeout(look, PAGE_POLL);
    timer = window.setTimeout(fire, PAGE_MAX);
  }
  window.addEventListener('hashchange', changed);
  timer = window.setTimeout(fire, HASH_WAIT);
  return stop;
}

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
// A page change this soon after a tap is that tap's.
const OWN_MOVE_MS = 250;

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
    else now.over?.();
  }
  latest = s;
  notify();
}

// The host has closed the toast it showed: the next that waits, if it is still news, takes its turn.
export function ended(seq: number): void {
  endedSeq = Math.max(endedSeq, seq);
  if (latest && latest.seq <= seq) latest.over?.();
  const t0 = Date.now();
  while (waiting.length > 0) {
    const next = waiting.shift();
    if (!next) break;
    if (next.news && (t0 - next.at > STALE_MS || next.valid?.() === false)) {
      next.over?.();
      continue;
    }
    // What was already sent away (the person opened another item) does not come back.
    if (!next.news && next.valid?.() === false) {
      next.over?.();
      continue;
    }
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
const watching = (query: string) => (fn: () => void) => {
  if (typeof matchMedia !== 'function') return () => undefined;
  const mq = matchMedia(query);
  mq.addEventListener('change', fn);
  return () => mq.removeEventListener('change', fn);
};
const subscribeNarrow = watching(NARROW);
const subscribePhone = watching(PHONE_QUERY);
const matching = (query: string) => () =>
  typeof matchMedia === 'function' && matchMedia(query).matches;
const useNarrow = (): boolean =>
  useSyncExternalStore(subscribeNarrow, matching(NARROW), () => false);
// The phone's page, on its side too (wider than the toast's own narrow place): its head makes room.
const usePhonePage = (): boolean =>
  useSyncExternalStore(subscribePhone, matching(PHONE_QUERY), () => false);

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
  // An error wears the warn colour on its border.
  const [failing, setFailing] = useState(false);
  const [closing, setClosing] = useState(false);
  // The text cut at two lines (it has a «ver más»), and opened whole.
  const [cut, setCut] = useState(false);
  const [whole, setWhole] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const narrow = useNarrow();
  const phone = usePhonePage();
  // Sweeps the outgoing message; cleared when the host goes.
  const sweep = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(sweep.current), []);
  const seen = useRef(seenAtMount());
  // What a screen reader is told: set into a live region that is on the page before it is needed.
  const [say, setSay] = useState('');
  const dwell = useRef({
    left: DWELL,
    t0: 0,
    timer: 0,
    due: Number.POSITIVE_INFINITY,
    armed: false,
  });
  // When the person last tapped outside the toast that stands.
  const tapped = useRef<number | null>(null);
  const replaced = useRef(false);
  const pendingArm = useRef(false);
  // Looks at the page's head again and places the notice under it (the phone's).
  const headRoom = useRef<(() => void) | null>(null);
  // What holds the time still: a mouse over it, the keyboard's focus, the text opened whole.
  const holds = useRef({ pointer: false, focus: false, whole: false });
  const paused = useRef(false);
  // Once it starts to leave it offers nothing: no undo by a click, nor by Ctrl+Z.
  const leaving = useRef(false);
  const heard = useRef<string | undefined>(undefined);

  const close = () => {
    clearTimeout(dwell.current.timer);
    const st = stage.current;
    if (!st || st.phase === 'out') return;
    leaving.current = true;
    setClosing(true);
    const shown = seen.current;
    // `done` is called only if nothing brought the notice back meanwhile (the stage drops it then).
    st.close(() => {
      st.destroy();
      stage.current = null;
      holds.current = { pointer: false, focus: false, whole: false };
      paused.current = false;
      setMounted(false);
      setMsgs([]);
      setSay('');
      setWhole(false);
      setCut(false);
      ended(shown);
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
    dwell.current.armed = true;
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
  // On the phone the toast stands over the page: once the person is on another one, it keeps only
  // what a late look at its undo needs. The page change that follows the move itself comes before
  // it opens (awaitPage), and counts for nothing.
  const moveOn = () => {
    if (!dwell.current.armed || !Number.isFinite(dwell.current.left)) return;
    const running = !paused.current;
    const left = running ? dwell.current.due - performance.now() : dwell.current.left;
    if (left <= RESUME) return;
    dwell.current.left = RESUME;
    if (running) arm();
  };
  // The time runs only while nothing holds it.
  // Before the capsule is open there is no time running to hold: the holds are read when it arms.
  const sync = () => {
    if (!dwell.current.armed) return;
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
    setFailing(!!next.fail);
    const phase = stage.current?.phase;
    const showing = mounted && (phase === 'in' || phase === 'open');
    // Its time is counted from when the capsule is open: not before, and not from a notice that
    // went before it.
    clearTimeout(dwell.current.timer);
    dwell.current.due = Number.POSITIVE_INFINITY;
    dwell.current.armed = false;
    // A tap made before this notice (the one that raised it) is not the person moving on.
    tapped.current = null;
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
      stage.current?.whenOpen(() => {
        arm();
        readHolds();
      });
      return;
    }
    replaced.current = showing;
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
    // Armed by the layout effect below, once the capsule is open.
    pendingArm.current = true;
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
    // The words reflow when a font arrives or the room changes: the cut is judged again, and the
    // capsule follows the size.
    const seen =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            measure();
            stage.current?.check();
          });
    const tin = node.querySelector('.tin');
    if (tin) seen?.observe(tin);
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
  // it stays the mark is born into it (toast-stage.ts). The room is as wide as fits the same on both
  // sides of the mark between the pills; where that is under 320 px the notice stands just under the
  // bar, centred, and the mark stays. While the assistant's panel is open it stands inside the panel
  // instead. Measured again when a pill changes its width, when the window resizes, when the panel
  // opens, closes or is resized and when the window crosses the phone's. The room stays while the
  // notice leaves (the capsule closes where it stood). A layout effect: the first measure is made
  // before the capsule is drawn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it measures again when the message changes
  useLayoutEffect(() => {
    const node = el.current;
    if (!mounted || !node) return;
    const root = document.documentElement;
    const tell = (place: string) => {
      if (!leaving.current) root.setAttribute('data-toast', place);
    };
    if (narrow) {
      node.setAttribute('data-place', 'phone');
      tell('phone');
      stage.current?.setMode('under');
      return () => {
        node.removeAttribute('data-place');
        root.removeAttribute('data-toast');
      };
    }
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place());
    const place = () => {
      // A review covers the whole window, bar included: the toast stands under the review's own bar
      // (pops.css), never over its buttons.
      if (document.querySelector('.rv:not(.rv-phone)')) {
        node.style.removeProperty('--toast-l');
        node.style.removeProperty('--toast-r');
        node.style.removeProperty('--toast-top');
        node.setAttribute('data-place', 'under');
        tell('under');
        stage.current?.setMode('under');
        return;
      }
      const thread = root.hasAttribute('data-panel')
        ? document.querySelector('.ap .hb-chat')
        : null;
      if (thread) {
        const room = roomInPanel(thread);
        node.style.setProperty('--toast-l', `${room.l}px`);
        node.style.setProperty('--toast-r', `${room.r}px`);
        node.style.setProperty('--toast-top', `${room.top}px`);
        node.setAttribute('data-place', 'panel');
        tell('panel');
        stage.current?.setMode('under');
        // What comes to stand over the thread takes its height from the thread's.
        seen?.observe(thread);
        return;
      }
      node.style.removeProperty('--toast-top');
      const edge = (side: 'start' | 'end') => {
        const rects = [...document.querySelectorAll<HTMLElement>(`.topbar .tb-${side} > *`)].map(
          (n) => n.getBoundingClientRect(),
        );
        return side === 'start'
          ? Math.max(0, ...rects.map((r) => r.right))
          : Math.min(window.innerWidth, ...rects.map((r) => r.left));
      };
      const mark = document.querySelector('.topbar .brand')?.getBoundingClientRect();
      const room = roomInBar({
        viewport: window.innerWidth,
        startEnd: edge('start'),
        endStart: edge('end'),
        centre: mark ? mark.left + mark.width / 2 : window.innerWidth / 2,
      });
      node.style.setProperty('--toast-l', `${room.l}px`);
      node.style.setProperty('--toast-r', `${room.r}px`);
      node.setAttribute('data-place', room.under ? 'under' : 'bar');
      tell(room.under ? 'under' : 'bar');
      stage.current?.setMode(room.under ? 'under' : 'bar');
    };
    place();
    window.addEventListener('resize', place);
    // Each pill and the mark: one that changes its width (the agents pill says more) moves the room.
    for (const n of document.querySelectorAll(
      '.topbar, .topbar .tb-start > *, .topbar .tb-end > *',
    ))
      seen?.observe(n);
    // The panel opening, closing or being dragged to another width (--ap-w) while the toast stands.
    const panelSeen = typeof MutationObserver === 'undefined' ? null : new MutationObserver(place);
    panelSeen?.observe(root, { attributes: true, attributeFilter: ['data-panel', 'style'] });
    // A review opening or closing: it is put at the end of the body and taken from it.
    const reviewSeen = typeof MutationObserver === 'undefined' ? null : new MutationObserver(place);
    reviewSeen?.observe(document.body, { childList: true });
    return () => {
      reviewSeen?.disconnect();
      window.removeEventListener('resize', place);
      seen?.disconnect();
      panelSeen?.disconnect();
      node.style.removeProperty('--toast-l');
      node.style.removeProperty('--toast-r');
      node.style.removeProperty('--toast-top');
      node.removeAttribute('data-place');
      root.removeAttribute('data-toast');
    };
  }, [mounted, msgs, narrow]);

  // Closing ends the notice's claim on the bar at once (the mark's own return is the stage's).
  useLayoutEffect(() => {
    if (closing) document.documentElement.removeAttribute('data-toast');
  }, [closing]);

  // The capsule: born when the first message comes, kept through the next ones, closed by the stage.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each message only
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || !msgs.length) return;
    const st = stage.current ?? new Stage(node);
    stage.current = st;
    // Only the bar has the mark to be born from: under it, in the panel and on the phone it is not.
    const place: Place = node.getAttribute('data-place') === 'bar' ? 'bar' : 'under';
    // Only a new toast opens or brings back the capsule; what else changes the messages (the old
    // words swept away) only lets it follow its size.
    if (pendingArm.current) {
      pendingArm.current = false;
      if (st.phase === 'idle')
        st.open(place, narrow ? (go) => awaitPage(go, () => headRoom.current?.()) : undefined);
      else if (st.phase === 'out') st.revive(place);
      else st.retarget();
      st.whenOpen(() => {
        arm();
        readHolds();
      });
    } else if (st.phase !== 'idle') st.retarget();
    if (replaced.current) {
      replaced.current = false;
      const old =
        node.querySelector<HTMLElement>('.tmsg.out:last-of-type') ??
        node.querySelector<HTMLElement>('.tmsg.out');
      const nw = node.querySelector<HTMLElement>('.tmsg:not(.out)');
      if (reduced()) {
        old?.animate?.([{ opacity: 1 }, { opacity: 0 }], {
          duration: 160,
          easing: C.drift,
          fill: 'forwards',
        });
        nw?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
      } else {
        old?.animate?.(
          [
            { transform: 'translateY(0px)', opacity: 1 },
            { transform: 'translateY(-5px)', opacity: 0 },
          ],
          { duration: 200, easing: C.drift, fill: 'forwards' },
        );
        nw?.animate?.(
          [
            { transform: 'translateY(6px)', opacity: 0 },
            { transform: 'translateY(0px)', opacity: 1 },
          ],
          { duration: 420, delay: 170, easing: C.drift, fill: 'backwards' },
        );
      }
      clearTimeout(sweep.current);
      sweep.current = window.setTimeout(() => setMsgs((was) => was.filter((m) => !m.out)), 400);
    }
  }, [msgs]);

  // «ver más», Deshacer or an action that comes or goes: the capsule follows the size of what it holds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the things that change the size
  useLayoutEffect(() => {
    stage.current?.retarget();
  }, [cut, whole, undo, action]);

  // A host that goes: nothing of the mark is left held away.
  useEffect(
    () => () => {
      stage.current?.destroy();
      stage.current = null;
    },
    [],
  );

  // On the phone the page in front makes room for the toast over its head (`data-toast-clear`:
  // Triage's, the item's headline, a board's steps; Hablar's tabs): the head comes down by
  // `--toast-room` and the toast keeps its one place under the bar. The room stays while the toast
  // does: content that moved back as the page scrolled would jump under the finger.
  const room = useRef<{ head: HTMLElement; px: number; tall: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it looks again when the message changes (its height does)
  useEffect(() => {
    const node = el.current;
    const root = document.documentElement;
    if (!mounted || !node || !phone) return;
    let frame = 0;
    // `born`: it is about to be. Before that the page in front may be one that goes, and it would
    // come down for nothing; once it closes the page is on its way back up.
    const place = (born = node.hasAttribute('data-born')) => {
      frame = 0;
      if (!born || leaving.current) return;
      // The page in front: a page pushed over another (the item over its board) comes later.
      const heads = [...document.querySelectorAll<HTMLElement>(PAGE_HEADS)].filter((n) => {
        // A head kept for a reader alone, clipped to a pixel (a phone on its side), is not seen.
        const { height } = n.getBoundingClientRect();
        return (n.checkVisibility?.() ?? true) && !(height > 0 && height <= 1);
      });
      // A title says more than the tabs under it: they come down with it.
      const titles = heads.filter((n) => n.hasAttribute('data-toast-clear'));
      const head = (titles.length ? titles : heads).at(-1);
      // The capsule's own height once open (the box holds none: it stands over the page).
      const tall = (node.querySelector<HTMLElement>('.tin')?.offsetHeight ?? 42) + 2;
      const was = room.current;
      if (was && was.head === head) {
        // It made room already: only what the toast has grown or shrunk since.
        if (was.tall === tall) return;
        room.current = { head, px: Math.max(0, was.px + tall - was.tall), tall };
      } else {
        const { top } = node.getBoundingClientRect();
        let px = 0;
        if (head) {
          // Where it stands with no room made: a head still on its way back from the last toast's is
          // read at its own place.
          head.style.transition = 'none';
          root.style.removeProperty('--toast-room');
          px = roomOver({ top, bottom: top + tall }, head.getBoundingClientRect());
          head.style.transition = '';
        }
        room.current = head && px > 0 ? { head, px, tall } : null;
      }
      if (room.current) root.style.setProperty('--toast-room', `${room.current.px}px`);
      else root.style.removeProperty('--toast-room');
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(() => place());
    };
    place();
    headRoom.current = () => place(true);
    window.addEventListener('resize', soon);
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    const tin = node.querySelector('.tin');
    if (tin) seen?.observe(tin);
    // A page that goes while the toast stays (the item after an approval, back to its board) leaves
    // its head for the next page's: the toast looks again.
    const look = window.setInterval(soon, 300);
    return () => {
      headRoom.current = null;
      window.clearInterval(look);
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', soon);
      seen?.disconnect();
    };
  }, [mounted, msgs, phone]);

  // The toast goes (or is the desk's now): the page goes back up with it.
  useEffect(() => {
    if (!mounted || !phone || closing) return;
    return () => {
      room.current = null;
      document.documentElement.style.removeProperty('--toast-room');
    };
  }, [mounted, phone, closing]);

  // Only a page change right after a tap the person made since the toast stood is theirs: the move
  // the toast is about changes the page too, sometimes late, and then the undo keeps its whole time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: moveOn reads refs only
  useEffect(() => {
    if (!mounted || !phone) return;
    const tap = (e: Event) => {
      if (dwell.current.armed && !el.current?.contains(e.target as Node))
        tapped.current = performance.now();
    };
    const moved = () => {
      if (tapped.current !== null && performance.now() - tapped.current < OWN_MOVE_MS) moveOn();
      tapped.current = null;
    };
    window.addEventListener('click', tap, true);
    window.addEventListener('hashchange', moved);
    return () => {
      window.removeEventListener('click', tap, true);
      window.removeEventListener('hashchange', moved);
    };
  }, [mounted, phone]);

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
      className="pop toast"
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
      <div className={failing ? 'tcap err' : 'tcap'}>
        <div className="tin">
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
    </div>
  );
  // On the body, not in the layer of pops and dialogs: a review stands over that whole layer, and
  // what a toast says (a failed save, an Undo) must be seen over the review too (pops.css).
  return (
    <>
      {announcer}
      {createPortal(surface, document.body)}
    </>
  );
}
