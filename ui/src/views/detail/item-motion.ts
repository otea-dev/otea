import { useLayoutEffect, useRef } from 'react';
import { arrivedSince, type Seen } from '../../motion/arrivals.ts';
import { C } from '../../motion/curves.ts';
import { type Box, gather, type Point } from '../../motion/gather.ts';
import { pageHidden } from '../../motion/line.ts';
import { reduced } from '../../motion/reduced.ts';
import { resolveIn, sweepIn } from '../../motion/sweep-in.ts';
import type { ItemEvent, ItemView } from '../../types.ts';

// What moves on an open item page, from its data alone: what an agent added resolves where it
// stands (one sweep when several blocks come together), and a decision answered here gathers into a
// dot that goes to its place.

// ---- the decision answered on this page ----

type Held = {
  item: string;
  root: HTMLElement;
  card: HTMLElement;
  box: Box;
  // The question answered; none for the old way, answered by sending the item back.
  question: number | undefined;
  // The item's last event when it was answered.
  after: number;
  at: number;
};

// Past this, the answer that comes is no longer what the person is looking at.
const HELD_MS = 15_000;
let held: Held | null = null;

const lastOf = (events: readonly ItemEvent[]) => events.reduce((max, e) => Math.max(max, e.id), 0);

// Called as the answer is sent: a copy of the decision is kept, and played once the data says it
// was answered. Nothing moves before that.
export function holdDecision(
  item: ItemView,
  section: HTMLElement | null,
  answered: { question?: number | undefined; option?: number | undefined },
): void {
  held = null;
  const root = section?.closest<HTMLElement>('.d-grid, .p-item');
  if (!section || !root) return;
  const card = section.cloneNode(true) as HTMLElement;
  // The copy answers to none of the page's own queries.
  for (const el of [card, ...card.querySelectorAll('*')])
    for (const name of ['id', 'data-key', 'data-guide', 'data-move', 'data-c', 'data-i'])
      el.removeAttribute(name);
  if (answered.option !== undefined)
    card.querySelectorAll<HTMLElement>('.opts.stack > .opt').forEach((option, i) => {
      if (i + 1 !== answered.option) option.style.opacity = '0.35';
    });
  const at = section.getBoundingClientRect();
  const from = root.getBoundingClientRect();
  held = {
    item: item.id,
    root,
    card,
    box: {
      x: at.left - from.left - 14,
      y: at.top - from.top - 12,
      w: at.width + 28,
      h: at.height + 24,
    },
    question: answered.question,
    after: lastOf(item.events),
    at: Date.now(),
  };
}

export function dropDecision(): void {
  held = null;
}

export const decisionHeld = (item: string): boolean =>
  held?.item === item && Date.now() - held.at < HELD_MS && !reduced() && !pageHidden();

// The question's block is leaving the page with the focus inside: it goes on to what says the answer
// (its card, or the decision on the phone), else to the item's title, never to the document's start.
export function keepFocusFrom(block: HTMLElement): void {
  if (!block.contains(document.activeElement)) return;
  const root = block.closest<HTMLElement>('.d-grid, .p-item');
  // Once the page is drawn without it.
  queueMicrotask(() => {
    const at = document.activeElement;
    if (!root?.isConnected || (at && at !== document.body)) return;
    const to =
      root.querySelector<HTMLElement>('[data-key="answer"], .decisions') ??
      root.querySelector<HTMLElement>('.headline');
    if (!to) return;
    to.tabIndex = -1;
    to.focus({ preventScroll: true });
  });
}

function answerOf(h: Held, events: readonly ItemEvent[]): ItemEvent | undefined {
  return events.find(
    (e) =>
      e.id > h.after &&
      e.actor.kind === 'human' &&
      (h.question === undefined
        ? e.type === 'transitioned'
        : e.type === 'question_answered' && e.data.question === h.question),
  );
}

const historyFold = (root: HTMLElement) =>
  root.querySelector<HTMLDetailsElement>('details.iv2-fold[data-key="history"]');

const countOf = (root: HTMLElement) => {
  const fold = historyFold(root);
  return fold?.querySelector<HTMLElement>(':scope > summary .iv2-fold-s') ?? null;
};

// Where the window shows the page: under the sheet's top bar, above the decision's bar.
function seenBand(): { top: number; bottom: number } {
  const head = document.querySelector('.sheet-bar')?.getBoundingClientRect();
  const bar = document.querySelector('.d-decide .iv2-bar, .p-dock')?.getBoundingClientRect();
  const bottom = bar && bar.height > 0 ? Math.min(window.innerHeight, bar.top) : window.innerHeight;
  return { top: Math.max(0, head?.bottom ?? 0), bottom };
}

// The answer's place: its dot in History when that is open and in sight, else where History's fold
// stands. The phone's page has no History: there it is the decision the person reads as theirs.
function placeOf(root: HTMLElement, event: number): Point | null {
  const band = seenBand();
  const fold = historyFold(root);
  const dot = fold?.open ? fold.querySelector(`li[data-ev="${event}"] .dt`) : null;
  const dotAt = dot?.getBoundingClientRect();
  const inSight = !!dotAt && dotAt.top >= band.top && dotAt.bottom <= band.bottom;
  const el = inSight
    ? dot
    : fold
      ? (countOf(root) ?? fold.querySelector(':scope > summary'))
      : root.querySelector('.decisions li:last-child .decisions-a');
  if (!el) return null;
  const at = el.getBoundingClientRect();
  const from = root.getBoundingClientRect();
  // Beside words, never over them.
  const x = inSight ? at.left + at.width / 2 : at.left - 9;
  const y = Math.max(band.top + 8, Math.min(band.bottom - 8, at.top + Math.min(at.height, 24) / 2));
  return { x: x - from.left, y: y - from.top };
}

function playDecision(h: Held, event: number): () => void {
  if (pageHidden() || !h.root.isConnected) return () => {};
  const count = () => countOf(h.root);
  if (reduced()) {
    // The block is already replaced (a short fade of its own): the count says where it went.
    const a = count()?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 160,
      easing: C.drift,
    });
    return () => a?.cancel();
  }
  let pulse: Animation | undefined;
  const stop = gather({
    host: h.root,
    card: h.card,
    box: h.box,
    target: () => placeOf(h.root, event),
    landed: () => {
      pulse = count()?.animate(
        [
          { opacity: 0.1, translate: '0 5px' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 260, easing: C.glide },
      );
    },
  });
  return () => {
    stop();
    pulse?.cancel();
  };
}

// ---- what arrived ----

const idsOf = (el: Element) => (el.getAttribute('data-ev-ids') ?? '').split(' ').map(Number);

// The blocks of the page that hold what an agent added (never what the person typed or attached).
function blocksOf(root: HTMLElement, item: string, arrived: readonly ItemEvent[]): HTMLElement[] {
  const added = arrived.filter((e) => e.actor.kind !== 'human');
  const files = new Set(
    added.flatMap((e) => (e.type === 'evidence_added' ? [Number(e.data.evidenceId)] : [])),
  );
  const all = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  const found: HTMLElement[] = [];
  for (const e of added) {
    if (e.type === 'updated')
      for (const field of Object.keys((e.data.changes as object | undefined) ?? {}))
        found.push(...all(`[data-key="f:${CSS.escape(field)}"]`));
    if (e.type === 'relation_added') {
      const other = e.data.from === item ? e.data.to : e.data.from;
      found.push(...all(`[data-link~="${CSS.escape(String(other))}"]`));
    }
  }
  // A card whose every file is new is one block; a new file in a card already there is its own.
  for (const id of files) {
    const holders = all(`[data-ev-ids~="${id}"]`);
    const whole = holders.find((el) => idsOf(el).every((x) => files.has(x)));
    const one = whole ?? holders.at(-1);
    if (one) found.push(one);
  }
  // What a closed fold holds is seen as its summary.
  const shown = found.map((el) => {
    let fold = el.closest('details:not([open])');
    if (!fold || el.closest('summary')) return el;
    while (fold.parentElement?.closest('details:not([open])'))
      fold = fold.parentElement.closest('details:not([open])') as Element;
    const summary = fold.querySelector<HTMLElement>(':scope > summary');
    return summary?.querySelector<HTMLElement>('small') ?? summary ?? el;
  });
  const unique = [...new Set(shown)];
  return unique
    .filter((el) => !unique.some((other) => other !== el && other.contains(el)))
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

const inView = (el: Element) => {
  const at = el.getBoundingClientRect();
  const band = seenBand();
  return at.top <= band.bottom && at.bottom >= band.top;
};

// One line down what arrived, over a span laid on just those blocks: the page between the first and
// the last is all it crosses.
function sweepAcross(page: HTMLElement, blocks: readonly HTMLElement[]): () => void {
  const from = page.getBoundingClientRect();
  const rects = blocks.map((b) => b.getBoundingClientRect());
  const left = Math.min(...rects.map((r) => r.left));
  const band = seenBand();
  const top = Math.max(band.top, Math.min(...rects.map((r) => r.top)));
  const bottom = Math.min(band.bottom, Math.max(...rects.map((r) => r.bottom)));
  const span = document.createElement('div');
  span.className = 'o-span';
  span.setAttribute('aria-hidden', 'true');
  Object.assign(span.style, {
    position: 'absolute',
    pointerEvents: 'none',
    left: `${left - from.left}px`,
    top: `${top - from.top}px`,
    width: `${Math.max(...rects.map((r) => r.right)) - left}px`,
    height: `${bottom - top}px`,
  });
  page.appendChild(span);
  const stop = sweepIn(span, blocks, () => span.remove());
  return () => {
    stop();
    span.remove();
  };
}

export function useItemMotion(
  item: ItemView,
  offline: boolean,
  root: () => HTMLElement | null,
): void {
  const seen = useRef<Seen | null>(null);
  const stopDecision = useRef<() => void>(undefined);
  const stopBlocks = useRef<() => void>(undefined);
  // Another item, or the page leaving: nothing of this one goes on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per item
  useLayoutEffect(
    () => () => {
      stopDecision.current?.();
      stopBlocks.current?.();
      dropDecision();
    },
    [item.id],
  );
  useLayoutEffect(() => {
    const look = arrivedSince(seen.current, { id: item.id, events: item.events, offline });
    seen.current = look.seen;
    if (held?.item === item.id) {
      const answer = answerOf(held, item.events);
      if (answer) {
        const h = held;
        held = null;
        // A second answer ends the first where it is and starts its own.
        stopDecision.current?.();
        stopDecision.current = Date.now() - h.at < HELD_MS ? playDecision(h, answer.id) : undefined;
      }
    }
    const page = root();
    if (!page || look.arrived.length === 0) return;
    // What is off the window is simply there when the person gets to it.
    const blocks = blocksOf(page, item.id, look.arrived).filter(inView);
    const [first] = blocks;
    if (!first) return;
    stopBlocks.current?.();
    stopBlocks.current = blocks.length > 1 ? sweepAcross(page, blocks) : resolveIn(first);
  });
}
