// When the guide may speak (G1): only in a calm instant. Never over a dialog, an open menu or panel, an
// error, an Undo, the reader of a file, or over what the person is doing: writing (a text field with
// something in it, or typed in the last few seconds), a composition (an input method mid-word), a
// drag or a press held, a dictation (the strip over its box, voice/). It reads the page itself, so whatever opens later on is covered with no list to
// keep: any `role="dialog"`, menu or alert, any pop (the toast is one), the reader. The first note of a
// project made now (`.paperwork-card`, a card of the page) is said first: the guide shows one thing at a
// time and waits while it stands.

// What the person is doing with their hands, kept by listeners the host installs once.
export type Hands = {
  // The last key or input in a text field, in ms.
  typedAt: number;
  composing: boolean;
  pressed: boolean;
};

export const hands: Hands = { typedAt: 0, composing: false, pressed: false };

export const TYPED_QUIET_MS = 4000;

const OPEN =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="alert"], .pop, .rd-dialog, .rvp, .iv2-b-pop, .prj-gone, [data-dragging], .dragging, .action-error, .paperwork-card, .vc-box, .vc-strip';

const isField = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement &&
  (el instanceof HTMLTextAreaElement ||
    el.isContentEditable ||
    (el instanceof HTMLInputElement &&
      !['button', 'checkbox', 'radio', 'submit', 'range', 'file'].includes(el.type)));

// Why the page is not calm, or null when it is. `own`: the guide's own layer, which is never a reason.
export function blockedBy(
  doc: Document,
  now: number,
  own: Element | null,
  h: Hands = hands,
): string | null {
  if (h.composing) return 'composition';
  if (h.pressed) return 'press';
  if (now - h.typedAt < TYPED_QUIET_MS && isField(doc.activeElement)) return 'typing';
  // A text field with the focus is where the person is about to write, empty or not: the box takes
  // the focus when it opens, so the first keys would land on its button («Entendido» on a space).
  const field = doc.activeElement;
  if (isField(field) && !own?.contains(field)) return 'field';
  return openIn(doc, OPEN, own);
}

// What the person is in the middle of, which a window that comes late never opens over: a text field
// with the focus, a composition, a press held, a dialog, a menu, the reader, a drag, a dictation.
// Narrower than the guide's calm: a toast or an error line is no work of theirs, and a dialog on its
// way out (`data-leaving`) is over, with a field of it that still has the focus.
const WORK =
  '[role="dialog"]:not([data-leaving]), [role="alertdialog"], [role="menu"], [role="listbox"], .rd-dialog, .rvp, .iv2-b-pop, [data-dragging], .dragging, .vc-strip';

// `before`: what stood open where the person asked for the window (`openWork`), no reason to hold it.
export function atWork(doc: Document, h: Hands = hands, before?: ReadonlySet<Element>): boolean {
  const field = doc.activeElement;
  return (
    h.composing ||
    h.pressed ||
    (isField(field) && !field.closest('[data-leaving]')) ||
    openIn(doc, WORK, null, before) !== null
  );
}

export const openWork = (doc: Document): ReadonlySet<Element> =>
  new Set(doc.querySelectorAll(WORK));

// The first of `selector` that stands open on the page, said by its role or class.
function openIn(
  doc: Document,
  selector: string,
  own: Element | null,
  skip?: ReadonlySet<Element>,
): string | null {
  for (const el of doc.querySelectorAll(selector)) {
    if (own?.contains(el) || skip?.has(el)) continue;
    // A hidden thing (a menu kept in the page, closed) is no open one.
    if (el instanceof HTMLElement && (el.hidden || el.closest('[hidden]'))) continue;
    if (el.closest('[inert]')) continue;
    return el.getAttribute('role') ?? el.className.toString();
  }
  return null;
}

// Installs the listeners that keep `hands`; returns how to remove them.
export function watchHands(target: Document = document): () => void {
  const type = (e: Event) => {
    if (isField(e.target as Element | null)) hands.typedAt = Date.now();
  };
  const down = () => {
    hands.pressed = true;
  };
  const up = () => {
    hands.pressed = false;
  };
  const start = () => {
    hands.composing = true;
  };
  const end = () => {
    hands.composing = false;
  };
  const off: [string, EventListener, boolean][] = [
    ['keydown', type, true],
    ['input', type, true],
    ['pointerdown', down, true],
    ['pointerup', up, true],
    ['pointercancel', up, true],
    ['dragend', up, true],
    ['compositionstart', start, true],
    ['compositionend', end, true],
  ];
  for (const [name, fn, capture] of off) target.addEventListener(name, fn, capture);
  return () => {
    for (const [name, fn, capture] of off) target.removeEventListener(name, fn, capture);
    hands.pressed = false;
    hands.composing = false;
  };
}
