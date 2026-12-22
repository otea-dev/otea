// Dictation's hand in a text box while it listens: the words go straight into it as they are heard,
// through the browser's own editing where it allows (so Ctrl+Z takes them back a phrase at a time),
// else by changing the box's text. What is still provisional is underlined by a layer drawn over
// the box with the same metrics, there only while there is something to underline. The person goes
// on writing in the box meanwhile (ink.ts).
import { editBetween, edited, heard, type Ink, moved, openInk, saidBy, touched } from './ink.ts';
import type { Part } from './live.ts';

export type Change = (was: string) => string;

export interface Host {
  field(): HTMLTextAreaElement | null;
  // Whether the words may go into the field now: its box, in sight.
  here(): boolean;
  // Whether the field still draws that box, in sight or not.
  same(): boolean;
  change(change: Change): void;
  // It ended with its box gone: what that box held, what it should, and the words.
  keep(words: string, was: string, now: string): void;
}

export interface Writer {
  hear(parts: Part[]): void;
  // What is in the box is being sent: only the words that are not there yet are written after it.
  release(): void;
  close(): void;
}

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

// The person went on to write somewhere else: that field keeps the focus, and nothing is typed in
// it.
const writingElsewhere = (box: HTMLTextAreaElement) => {
  const at = document.activeElement;
  return at !== box && at !== null && at.matches('input, textarea, select, [contenteditable]');
};

// What a layer must share with a text box for its words to stand where the box's do.
const SAME = [
  'box-sizing',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-variant',
  'font-variation-settings',
  'font-feature-settings',
  'font-kerning',
  'font-optical-sizing',
  'text-rendering',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-transform',
  'text-indent',
  'text-align',
  'direction',
  'unicode-bidi',
  'white-space',
  'overflow-wrap',
  'word-break',
  'line-break',
  'hyphens',
  'tab-size',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
];

function underline(el: HTMLTextAreaElement) {
  const layer = document.createElement('div');
  layer.className = 'vc-mirror';
  layer.setAttribute('aria-hidden', 'true');
  const before = document.createTextNode('');
  const soft = document.createElement('span');
  const after = document.createTextNode('');
  layer.append(before, soft, after);
  el.after(layer);
  let at = { left: 0, top: 0 };

  const place = () => {
    const style = getComputedStyle(el);
    for (const name of SAME) layer.style.setProperty(name, style.getPropertyValue(name));
    layer.style.borderStyle = 'solid';
    const box = el.getBoundingClientRect();
    const sides =
      (Number.parseFloat(style.borderLeftWidth) || 0) +
      (Number.parseFloat(style.borderRightWidth) || 0);
    // A scroll bar takes room from the words.
    const bar = Math.max(0, el.offsetWidth - el.clientWidth - sides);
    layer.style.width = `${box.width - bar}px`;
    layer.style.height = `${box.height}px`;
    const now = layer.getBoundingClientRect();
    const left = box.left + (style.direction === 'rtl' ? bar : 0);
    at = { left: at.left + left - now.left, top: at.top + box.top - now.top };
    layer.style.left = `${at.left}px`;
    layer.style.top = `${at.top}px`;
    layer.scrollTop = el.scrollTop;
  };

  return {
    show(start: number, to: number) {
      // The space added before the words is not underlined.
      const from =
        start + (el.value.slice(start, to).length - el.value.slice(start, to).trimStart().length);
      before.textContent = el.value.slice(0, from);
      soft.textContent = el.value.slice(from, to);
      // A last line of nothing takes its room in a box, and none in a layer without this.
      after.textContent = `${el.value.slice(to)}\u200b`;
      place();
    },
    place,
    remove: () => layer.remove(),
  };
}

export function openWriter(
  host: Host,
  spot: { value: string; start: number; end: number },
): Writer {
  const el = host.field();
  let ink: Ink = openInk(spot.value, spot.start, spot.end);
  let latest: Part[] | null = null;
  let composing = false;
  let closing = false;
  let closed = false;
  let writing = false;
  // The last edit of ours that only rewrote provisional words, to be taken back by the next: a
  // phrase is then one step of the browser's undo.
  let soft: { before: string; after: string } | null = null;
  let mirror: ReturnType<typeof underline> | null = null;
  let frame = 0;

  const unmirror = () => {
    cancelAnimationFrame(frame);
    mirror?.remove();
    mirror = null;
  };
  const follow = () => {
    // Gone, or drawing another box: the underline was this one's.
    if (!el?.isConnected || !host.same()) return unmirror();
    mirror?.place();
    frame = requestAnimationFrame(follow);
  };
  const paint = () => {
    if (!el || !ink.tail || el.value !== ink.value || !host.here()) return unmirror();
    if (!mirror) {
      mirror = underline(el);
      frame = requestAnimationFrame(follow);
    }
    mirror.show(...ink.tail);
  };

  // The box's text as it is now, the person's changes taken in. The same element may be drawing
  // another box, and what is written there is not this one's.
  const read = () => {
    if (!el || !host.here() || el.value === ink.value) return;
    ink = edited(ink, el.value, el.selectionEnd);
    soft = null;
  };

  const replace = (box: HTMLTextAreaElement, next: string) => {
    const edit = editBetween(box.value, next);
    box.setSelectionRange(edit.from, edit.oldTo);
    const put = next.slice(edit.from, edit.newTo);
    if (put === '') document.execCommand('delete');
    else document.execCommand('insertText', false, put);
  };

  const write = (box: HTMLTextAreaElement, next: string, provisional: boolean) => {
    const was = box.value;
    if (was === next) return;
    const atEnd = box.selectionEnd === was.length;
    const edit = editBetween(was, next);
    const caret = [moved(box.selectionStart, edit), moved(box.selectionEnd, edit)] as const;
    // On a phone there is no Ctrl+Z; elsewhere the browser types wherever the focus is, so only
    // when that is the box.
    const native =
      !touch() && typeof document.execCommand === 'function' && document.activeElement === box;
    writing = true;
    if (native) {
      if (soft && soft.after === was) {
        document.execCommand('undo');
        if (box.value !== soft.before) document.execCommand('redo');
      }
      const before = box.value;
      if (before !== next) replace(box, next);
      soft = provisional && box.value === next ? { before, after: next } : null;
    }
    if (box.value !== next) {
      soft = null;
      box.value = next;
      host.change(() => next);
    }
    box.setSelectionRange(...caret);
    if (atEnd) box.scrollTop = box.scrollHeight;
    writing = false;
  };

  const flush = () => {
    if (closed || composing || !latest || !el || host.field() !== el || !host.here()) return;
    read();
    const made = heard(ink, latest);
    ink = made.ink;
    for (const each of made.writes) write(el, each.value, each.provisional);
    paint();
  };

  const onInput = () => {
    if (writing) return;
    read();
    paint();
  };
  const onSelect = () => {
    if (writing || composing || !el || document.activeElement !== el || !host.here()) return;
    read();
    const next = touched(ink, el.selectionStart, el.selectionEnd);
    if (next === ink) return;
    ink = next;
    soft = null;
    paint();
  };
  const onStart = () => {
    composing = true;
  };
  const onEnd = () => {
    composing = false;
    // Some browsers hand the composed text over after saying it ended.
    setTimeout(() => {
      flush();
      if (closing) close();
    });
  };
  const onScroll = () => mirror?.place();

  el?.addEventListener('input', onInput);
  el?.addEventListener('compositionstart', onStart);
  el?.addEventListener('compositionend', onEnd);
  el?.addEventListener('scroll', onScroll);
  document.addEventListener('selectionchange', onSelect);

  function close() {
    if (closed) return;
    const here = !!el && host.field() === el && host.here();
    if (here && composing) {
      closing = true;
      return;
    }
    if (!here) {
      const after = latest ? heard(ink, latest).ink : ink;
      const words = saidBy(after);
      if (words !== '') host.keep(words, ink.value, after.value);
    }
    closed = true;
    unmirror();
    el?.removeEventListener('input', onInput);
    el?.removeEventListener('compositionstart', onStart);
    el?.removeEventListener('compositionend', onEnd);
    el?.removeEventListener('scroll', onScroll);
    document.removeEventListener('selectionchange', onSelect);
  }

  // The caret where the words go, to be seen and typed at. A phone's keyboard stays as it was.
  if (el && !touch() && !writingElsewhere(el)) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el) el.setSelectionRange(spot.start, spot.end);
  }

  return {
    hear(parts) {
      latest = parts;
      flush();
    },
    release() {
      if (closed) return;
      read();
      // With the box elsewhere, what the element holds is not its text.
      const value = host.here() ? (el?.value ?? '') : ink.value;
      // All of it is the person's now, what they touched and what was still provisional: heard
      // again, it is not written again.
      ink = {
        ...openInk(value, value.length, value.length),
        done: ink.done,
        taken: [...ink.taken, ...ink.shown],
      };
      latest = null;
      soft = null;
      unmirror();
    },
    close,
  };
}
