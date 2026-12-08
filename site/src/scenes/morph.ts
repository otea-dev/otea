// Brings a part of a captured screen to the next one the way the desk does it: what stays is kept (so
// what the desk animates in place can be), a count rolls (the app's own roll, held to the handoff's
// half), a text that the app swaps (Swap) swaps, what is new arrives as the handoff's entering rows
// do, and what left goes. The desk is React; this is the same changes made on captured markup.
import { afterHalf } from '../../../ui/src/motion/bus.ts';
import { C } from '../../../ui/src/motion/curves.ts';
import { reduced } from '../../../ui/src/motion/reduced.ts';
import { rollTo } from '../../../ui/src/motion/roll.ts';

// Elements whose class says their state (the pairing lane's «ask» → «paired»): the same element before and
// after, so the app's own transitions run on it. The caller says which, for the screens that need it.
let soft: string | null = null;
export function morphSoft<T>(selector: string, fn: () => T): T {
  soft = selector;
  try {
    return fn();
  } finally {
    soft = null;
  }
}

const keyOf = (n: Node): string => {
  if (n.nodeType !== 1) return '#text';
  const e = n as Element;
  if (soft && e.matches(soft)) return `${e.tagName}|soft`;
  return `${e.tagName}|${e.getAttribute('data-k') ?? e.id ?? e.getAttribute('class') ?? ''}`;
};

const same = (a: Node, b: Node) => a.nodeType === b.nodeType && keyOf(a) === keyOf(b);

function syncAttrs(a: Element, b: Element) {
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) {
    if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  }
}

// What arrives by its own gesture (the app's notes form opens with its own parts) is not given the
// general arrival; the caller says which.
let ownEntry: ((el: Element) => boolean) | null = null;
export function morphWith<T>(own: (el: Element) => boolean, fn: () => T): T {
  ownEntry = own;
  try {
    return fn();
  } finally {
    ownEntry = null;
  }
}

// What an element new to the screen does: the same arrival as a row entering a handoff.
function enter(el: Node) {
  if (el.nodeType !== 1 || ownEntry?.(el as Element)) return;
  (el as Element).animate(
    [
      { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(1px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0px)' },
    ],
    { duration: 380, delay: 60, easing: C.glide, fill: 'backwards' },
  );
}

// Swap (ui/src/kit/Swap.tsx): the old words go up and out under the new, which arrive from below.
function swapText(host: HTMLElement, inner: HTMLElement, html: string) {
  const old = document.createElement('span');
  old.innerHTML = inner.innerHTML;
  old.setAttribute('aria-hidden', 'true');
  Object.assign(old.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    right: '0',
    pointerEvents: 'none',
    display: 'block',
  });
  host.appendChild(old);
  old
    .animate(
      [
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' },
        { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(1px)' },
      ],
      { duration: 220, easing: C.glide, fill: 'both' },
    )
    .finished.then(
      () => old.remove(),
      () => old.remove(),
    );
  inner.innerHTML = html;
  inner.animate(
    [
      { opacity: 0, transform: 'translateY(4px)', filter: 'blur(1px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0px)' },
    ],
    { duration: 380, delay: 60, easing: C.glide, fill: 'backwards' },
  );
}

// The moves' box (ui/src/views/detail/Acts.tsx, ActsBox): the old moves go up and out, the new come
// up from below, the box's height glides, and what is under it follows.
function actsSwap(box: HTMLElement, next: Element) {
  const cur = box.firstElementChild as HTMLElement | null;
  const nCur = next.firstElementChild;
  if (!cur || !nCur) return;
  const h0 = box.offsetHeight;
  const old = document.createElement('div');
  old.innerHTML = cur.innerHTML;
  old.setAttribute('aria-hidden', 'true');
  old.setAttribute('inert', '');
  Object.assign(old.style, {
    position: 'absolute',
    left: '0',
    right: '0',
    top: '0',
    pointerEvents: 'none',
  });
  cur.innerHTML = nCur.innerHTML;
  box.setAttribute('data-k', next.getAttribute('data-k') ?? '');
  if (reduced()) return;
  box.appendChild(old);
  old
    .animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-4px)' },
      ],
      { duration: 260, easing: C.glide, fill: 'forwards' },
    )
    .finished.then(
      () => old.remove(),
      () => old.remove(),
    );
  cur.animate(
    [
      { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0px)' },
    ],
    { duration: 380, delay: 60, easing: C.glide, fill: 'backwards' },
  );
  const h1 = box.offsetHeight;
  if (Math.abs(h1 - h0) > 1) {
    box.animate([{ height: `${h0}px` }, { height: `${h1}px` }], {
      duration: 440,
      easing: C.settle,
    });
    const sheet = box.closest('.sheet-in');
    const below = [
      sheet?.querySelector('.d-said'),
      sheet?.querySelector('.d-details'),
      sheet?.querySelector('.d-main'),
    ].filter((x): x is Element => !!x && getComputedStyle(x).gridColumnStart !== '2');
    for (const x of below)
      x.animate([{ transform: `translateY(${h0 - h1}px)` }, { transform: 'none' }], {
        duration: 440,
        easing: C.settle,
      });
  }
}

function morphNode(a: Node, b: Node) {
  if (a.nodeType === 3) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  if (a.nodeType !== 1) return;
  const x = a as Element;
  const y = b as Element;
  // a canvas is drawn by someone else (the orb loop): its size and its pixels are not the markup's
  if (x.tagName === 'CANVAS') return;
  // a count rolls: only the digits that change, when the handoff in flight is half-way
  if (x.matches('.n') && x.querySelector('.nv') && y.querySelector('.nv')) {
    const to = (y.querySelector('.nv') as Element).textContent ?? '';
    afterHalf(() => rollTo(x as HTMLElement, to));
    syncAttrs(x, y);
    return;
  }
  if (
    x.matches('.acts[data-k]') &&
    x.getAttribute('data-k') !== y.getAttribute('data-k') &&
    x instanceof HTMLElement
  ) {
    actsSwap(x, y);
    return;
  }
  syncAttrs(x, y);
  // Swap's own markup: the host holds one .swin, and a change of its words swaps them
  const inner = x.querySelector(':scope > .swin');
  const nInner = y.querySelector(':scope > .swin');
  if (inner && nInner && x instanceof HTMLElement) {
    if (inner.innerHTML !== nInner.innerHTML) swapText(x, inner as HTMLElement, nInner.innerHTML);
    return;
  }
  morphChildren(x, y);
}

export function morphChildren(a: Element, b: Element) {
  const oa = [...a.childNodes];
  const ob = [...b.childNodes];
  let i = 0;
  for (const nb of ob) {
    let j = i;
    while (j < oa.length && !same(oa[j] as Node, nb)) j++;
    if (j < oa.length) {
      for (let k = i; k < j; k++) (oa[k] as Node).parentNode?.removeChild(oa[k] as Node);
      morphNode(oa[j] as Node, nb);
      i = j + 1;
    } else {
      const c = nb.cloneNode(true);
      a.insertBefore(c, oa[i] ?? null);
      enter(c);
    }
  }
  for (let k = i; k < oa.length; k++) (oa[k] as Node).parentNode?.removeChild(oa[k] as Node);
}

// Parses markup the capture wrote into a detached element to morph toward.
export function fragmentOf(html: string): Element {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}
