import {
  isClosed,
  type Linked,
  type Missing,
  openWaits,
  positionOf,
  stateOf,
  waysOf,
} from '../../src/core/board/engine.ts';
import { amendedNoteOf, withoutUndone } from '../../src/core/board/history.ts';
import { mergeRoundIn } from '../../src/core/board/merge-round.ts';
import { type BoardDefinition, DONE, isEvidence, stepById } from '../../src/core/board/model.ts';
import type { Waits } from './actions.ts';
import { moveBlock, moveVariants } from './actions.ts';
import type { FeedEvent } from './activity.ts';
import { handedNote, type TocaContext, tocaSection } from './derive/toca.ts';
import { byViewport } from './evidence.ts';
import { clamp, sstep } from './motion/curves.ts';
import { roundOf, roundsOf } from './rounds.ts';
import type { Evidence, Item, ItemEvent, ItemView, Move, State } from './types.ts';
import { heldForDraft, otherMoves, planMoves } from './views/detail/moves.ts';

// Triaje (SPEC §10.4, mock:3995-4036): the reviews, one card at a time. Aprobar is the primary move,
// Devolver… sends the item back to an agent with notes, Después leaves it for the end of the pass.
// The card follows the pointer or the finger: let go past the threshold to the right it approves,
// to the left it sends back; short of it, it springs home. The buttons do the same without a drag.

export type Direction = 'right' | 'left';

// forward: the primary move (the one that hands the turn on). back: the first other move that hands the
// item to an agent. Either may be missing. blocked: moves that wait for open children or blockers, shown disabled
// with why, never swiped.
// pick: the approval of a decision's review, made only by picking one of its options on its page
// (never by a swipe or a press here): it stands where forward would.
// more: the other moves the item's page offers as «Mover a …» (otherMoves), never swiped, such as
// a Decisión at Diseñar closing in Hecho beside going on to Planificar (P7-R3-2).
export type TriagePlan = {
  forward?: Move;
  pick?: Move;
  back?: Move;
  more?: Move[];
  blocked?: Array<{ move: Move; note: string }>;
};

// gate: what a board refuses before it is tried, the approvals (by where they lead) and why.
export type Gate = { to: readonly string[]; note: string };

// picks: the states the approvals that carry a pick lead to (core pickAt), when the review asks for one.
// draftWaits: the board an agent drafts on this Pedido waits to be published (draftWaitsOf).
export function triagePlan(
  moves: readonly Move[],
  waits?: Waits,
  gate?: Gate,
  picks?: readonly string[],
  o: { draftWaits?: boolean } = {},
): TriagePlan {
  const blocked = moves.flatMap((move) => {
    const note = gate?.to.includes(move.to) ? gate.note : moveBlock(move, waits);
    return note === undefined ? [] : [{ move, note }];
  });
  const free = moves.filter((move) => !blocked.some((entry) => entry.move === move));
  const top = free[moveVariants(free, waits).indexOf('primary')];
  // As on the item page, a close the draft holds back is offered nowhere, not even as the primary.
  const primary = top && heldForDraft(top, o.draftWaits) ? undefined : top;
  const picked = primary && picks?.includes(primary.to) ? primary : undefined;
  const forward = picked ? undefined : primary;
  const back = free.find((move) => move !== top && move.turn === 'agent');
  // The item page's rule, over the moves that are free here: an approval that carries the pick is
  // made on the page, with it.
  const more = otherMoves(
    planMoves(free, {
      own: false,
      word: (state) => state,
      ...(waits ? { waits } : {}),
      ...(o.draftWaits ? { draftWaits: true } : {}),
    }),
  )
    .map(({ move }) => move)
    .filter((move) => move !== back && !picks?.includes(move.to));
  return {
    ...(forward ? { forward } : {}),
    ...(picked ? { pick: picked } : {}),
    ...(back ? { back } : {}),
    ...(more.length > 0 ? { more } : {}),
    ...(blocked.length > 0 ? { blocked } : {}),
  };
}

// How far a pointer travels before it counts as a drag or a scroll.
export const SLOP = 10;
// Pixels per millisecond: a release this fast commits a shorter drag.
const FLICK_SPEED = 0.5;
const FLICK_DISTANCE = 40;

export function dragIntent(dx: number, dy: number): 'pending' | 'drag' | 'scroll' {
  if (Math.hypot(dx, dy) < SLOP) return 'pending';
  return Math.abs(dx) > Math.abs(dy) ? 'drag' : 'scroll';
}

export function swipeThreshold(width: number): number {
  return Math.min(160, Math.max(80, Math.round(width * 0.3)));
}

const sideOf = (dx: number): Direction => (dx > 0 ? 'right' : 'left');

// Where a released card goes: off to one side, or (undefined) back to the middle.
export function releaseDirection({
  dx,
  vx,
  width,
}: {
  dx: number;
  vx: number;
  width: number;
}): Direction | undefined {
  if (Math.abs(dx) >= swipeThreshold(width)) return sideOf(dx);
  const flick = Math.abs(vx) >= FLICK_SPEED && Math.abs(dx) >= FLICK_DISTANCE;
  if (flick && Math.sign(vx) === Math.sign(dx)) return sideOf(dx);
  return undefined;
}

export function dragProgress(dx: number, width: number): number {
  return Math.min(1, Math.abs(dx) / swipeThreshold(width));
}

// The reviews a pass goes through: what an agent handed you to review (Te toca's Revisiones), the
// one waiting longest first.
export function triageQueue(items: readonly Item[], ctx: TocaContext): string[] {
  return items
    .filter((it) => tocaSection(it, ctx) === 'revisiones')
    .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
    .map((it) => it.id);
}

// A pass: the cards in the order met, the one on top, and how many were decided. gone: the decided
// cards seen leaving the reviews; one that comes back (Deshacer, or a failed move) returns on top.
// out: the decided cards, in the order decided, each on the pile its move put it on.
export type TriState = {
  q: string[];
  // The cards in the order they came, which Later never changes: what the counter reads.
  order: string[];
  i: number;
  decided: number;
  gone: string[];
  out: PileEntry[];
};
export type TriKind = 'approve' | 'send' | 'later';

// The piles beside the card: what this pass approved, and what it sent back. A thrown card lands
// on the pile of its side (right approves, left sends back); Later goes on none.
export type Pile = 'approved' | 'sent';
export type PileEntry = { id: string; pile: Pile; to: string };

export const pileOf = (kind: TriKind): Pile | undefined =>
  kind === 'approve' ? 'approved' : kind === 'send' ? 'sent' : undefined;
export const pileSide = (pile: Pile): Direction => (pile === 'approved' ? 'right' : 'left');

// One pile, the card decided last on top.
export const triPile = (s: TriState, pile: Pile): PileEntry[] =>
  s.out.filter((e) => e.pile === pile).reverse();

// A tall pile shows its newest cards whole; the rest are counted under them.
export function pileView(
  entries: readonly PileEntry[],
  max: number,
): { shown: PileEntry[]; more: number } {
  return { shown: entries.slice(0, max), more: Math.max(0, entries.length - max) };
}

// Where a thrown card lands on its pile, from where it rests: moved so the centres line up and its
// top meets the pile's top, brought down to the pile's width (never grown). The card turns about
// its centre.
export type Box = { left: number; top: number; width: number; height: number };
export function pileLanding(card: Box, pile: Box): { x: number; y: number; scale: number } {
  const scale = Math.min(1, pile.width / card.width);
  const x = pile.left + pile.width / 2 - (card.left + card.width / 2);
  const y = pile.top - card.top - (card.height / 2) * (1 - scale);
  return { x, y, scale };
}

export const triStart = (ids: readonly string[]): TriState => ({
  q: [...ids],
  order: [...ids],
  i: 0,
  decided: 0,
  gone: [],
  out: [],
});
export const triCurrent = (s: TriState): string | undefined => s.q[s.i];

// «at of n» for the card on top: its place among the cards of the pass in the order they came
// (D-c059c9). Later puts a card at the end of the line, and the counter must still move on.
export function triPlace(s: TriState): { at: number; n: number } {
  const here = new Set(s.q);
  const cur = s.q[s.i];
  const at = cur === undefined ? 0 : s.order.filter((id) => here.has(id)).indexOf(cur) + 1;
  return { at: Math.max(at, 1), n: s.q.length };
}
export const triNext = (s: TriState): string | undefined => s.q[s.i + 1];

// A decided card back on top of the pass, undecided again.
export function triReturn(s: TriState, id: string): TriState {
  const at = s.q.indexOf(id);
  if (at < 0 || at >= s.i) return s;
  const q = s.q.filter((each) => each !== id);
  q.splice(s.i - 1, 0, id);
  return {
    ...s,
    q,
    i: s.i - 1,
    decided: s.decided - 1,
    gone: s.gone.filter((g) => g !== id),
    out: s.out.filter((e) => e.id !== id),
  };
}

// The reviews changed under the pass: a new one joins the end, one still to come that left the
// reviews (somebody moved it) drops out. What was already decided stays, for the count; a decided
// card seen gone that is a review again (its move taken back) returns on top. A decided card still
// listed while its move lands is not one: it never left.
export function triSync(s: TriState, waiting: readonly string[]): TriState {
  const now = new Set(waiting);
  const decided = s.q.slice(0, s.i);
  const gone = [
    ...s.gone.filter((id) => !now.has(id)),
    ...decided.filter((id) => !now.has(id) && !s.gone.includes(id)),
  ];
  const back = s.gone.filter((id) => now.has(id));
  const kept = s.q.filter((id, at) => at < s.i || now.has(id));
  const added = waiting.filter((id) => !s.q.includes(id));
  const same =
    kept.length === s.q.length &&
    added.length === 0 &&
    back.length === 0 &&
    gone.length === s.gone.length;
  if (same) return s;
  let next: TriState = {
    ...s,
    q: [...kept, ...added],
    order: [...s.order, ...added.filter((id) => !s.order.includes(id))],
    gone: [...gone, ...back],
  };
  for (const id of back) next = triReturn(next, id);
  return next;
}

// A decision: approved or sent back, the card goes on its pile with the step it went to (to).
export function triDecide(s: TriState, kind: TriKind, to = ''): TriState {
  const pile = pileOf(kind);
  const id = s.q[s.i];
  if (pile) {
    const out = id === undefined ? s.out : [...s.out, { id, pile, to }];
    return { ...s, i: s.i + 1, decided: s.decided + 1, out };
  }
  const q = [...s.q];
  const [current] = q.splice(s.i, 1);
  if (current !== undefined) q.push(current);
  return { ...s, q };
}

// Whether the person sent the item back for the round the handoff to `state` closes: the move just
// before that handoff is theirs (not an agent relaying them, which Otea cannot check). A later round
// can also begin with an agent taking an approved item back (its merge clashed with a change that
// landed first): nobody sent notes then, and the card must not say they did (truth audit D-730bcb).
// A move the person took back with Deshacer never happened.
function sentBackBefore(
  events: readonly Pick<ItemEvent, 'id' | 'type' | 'actor' | 'data'>[],
  state: string,
): boolean {
  const moves = withoutUndone([...events].sort((a, b) => a.id - b.id)).filter(
    (e) => e.type === 'transitioned',
  );
  const at = moves.findLastIndex((e) => e.data.to === state);
  const before = at > 0 ? moves[at - 1] : undefined;
  return before?.actor.kind === 'human' && typeof before.data.via !== 'string';
}

// A card still to come that you decided somewhere else (the item's page, its reader): it is a
// decision of the pass all the same, on the pile of its move, so the end says as many as you made
// (D-324ead). It goes where the decided cards are, ahead of the card on top.
export function triDecideAway(
  s: TriState,
  id: string,
  kind: 'approve' | 'send',
  to: string,
): TriState {
  const at = s.q.indexOf(id);
  const pile = pileOf(kind);
  if (at < s.i || !pile) return s;
  const q = s.q.filter((each) => each !== id);
  q.splice(s.i, 0, id);
  return { ...s, q, i: s.i + 1, decided: s.decided + 1, out: [...s.out, { id, pile, to }] };
}

// Whether the person moved the item to the state it is in now: its newest move there is theirs, not
// an agent's and not one an agent relayed for them (which Otea cannot check).
export function movedByYou(item: Pick<Item, 'id' | 'state'>, feed: readonly FeedEvent[]): boolean {
  const last = feed.findLast(
    (e) => e.itemId === item.id && e.type === 'transitioned' && e.data.to === item.state,
  );
  return last?.actor.kind === 'human' && typeof last.data.via !== 'string';
}

// What a card says under its title: who hands it to you, in which round, and what it said.
// With the item's own history read (view), the handoff is read there: the feed may not reach it,
// and a board keeps the handoff's words as its note.
export function cardWords(
  item: Item,
  feed: readonly FeedEvent[],
  view?: Pick<ItemView, 'state' | 'events'>,
): {
  agent: string | null;
  say: string;
  round: number;
  notes?: true;
  merge?: true;
  unchecked?: true;
} {
  const handed = view
    ? handoffOf(view)
    : (() => {
        const note = handedNote(item, feed);
        return note ? { agent: note.agent, note: note.reason.trim() } : null;
      })();
  // A round that only merges main into approved work: nobody sent anything back (D-9b5288).
  // The feed's own events read it too while the item's history is not read yet. `unchecked`: only
  // the agent's return said it came back to merge, Otea did not check what else the round holds
  // (the one reading of it, `mergeRoundIn`), so the card never says «only».
  const events = view?.events ?? feed.filter((e) => e.itemId === item.id);
  const state = view?.state ?? item.state;
  const round = handed ? mergeRoundIn(events, state) : null;
  return {
    agent: handed?.agent ?? null,
    say: handed?.note ?? '',
    round: roundOf(item, feed),
    ...(handed && sentBackBefore(events, state) ? { notes: true as const } : {}),
    ...(round ? { merge: true as const } : {}),
    ...(round && round.files === null ? { unchecked: true as const } : {}),
  };
}

// ---- what a card shows of the round under review ----

type Said = { data: Record<string, unknown> };
// What a move said: its note (a board's handoff), else its reason.
const wordsOf = ({ data }: Said): string => {
  const said = typeof data.note === 'string' && data.note.trim() ? data.note : data.reason;
  return typeof said === 'string' ? said.trim() : '';
};

// The agent move that brought the item into its state, and what it said; null when an agent did
// not hand it in itself (you moved it, or it was relayed).
export function handoffOf(
  view: Pick<ItemView, 'state' | 'events'>,
): { agent: string; note: string } | null {
  const last = view.events.findLast((e) => e.type === 'transitioned' && e.data.to === view.state);
  if (last?.actor.kind !== 'agent' || typeof last.data.via === 'string') return null;
  // The note the agent corrected after handing in replaces the first (D-d4b0cf).
  return {
    agent: last.actor.name,
    note: amendedNoteOf(view.events, last)?.note ?? wordsOf(last),
  };
}

// The files of the round under review, the ones the server's count of what was not seen reads (the
// line beside Aprobar): the newest round's, whichever parts they are in, so a card never warns of a
// file it did not show. With no round an agent handed in, what came since the step was entered; off
// a review every file.
export function roundEvidence(
  view: Pick<ItemView, 'state' | 'createdAt' | 'events' | 'evidence'>,
  def?: BoardDefinition,
  states: readonly State[] = [],
): Evidence[] {
  const at = positionOf(view.state);
  if (isClosed(at) || at.phase === 'doing') return [...view.evidence];
  const newest = roundsOf(
    view.events,
    view.evidence,
    states,
    def ? { def, step: at.step } : undefined,
  ).at(-1);
  if (newest) return newest.evidence;
  const doing = stateOf({ step: at.step, phase: 'doing' });
  const entered = view.events.findLast(
    (e) =>
      (e.type === 'transitioned' && e.data.to === doing) ||
      (e.type === 'created' && e.data.state === doing),
  );
  const since = entered?.at ?? view.createdAt;
  return view.evidence.filter((e) => e.createdAt >= since);
}

const newestFirst = (evidence: readonly Evidence[]): Evidence[] =>
  [...evidence].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);

// The images a card shows: the newest before and after when there are, else the newest two. A
// before and an after are of one viewport (the phone's first): a phone's before beside a desk's
// after judges nothing (D-77eaf0). Only when no viewport holds both sides is each side's newest read.
export function cardFigures(evidence: readonly Evidence[]): Evidence[] {
  const images = newestFirst(evidence.filter((e) => e.contentType.startsWith('image/')));
  for (const { files } of byViewport(images)) {
    const own = files.find((e) => e.role === 'before');
    const then = files.find((e) => e.role === 'after');
    if (own && then) return [own, then];
  }
  const before = images.find((e) => e.role === 'before');
  const after = images.find((e) => e.role === 'after');
  if (before || after) return [before, after].filter((e): e is Evidence => e !== undefined);
  return images.slice(0, 2);
}

// What a card draws of the round's files: the pictures, and the names of every other one, a picture
// past the two included. The same bytes attached twice are one, as the line beside Aprobar counts
// them (distinctFiles); a before and an after that came out the same are still both drawn.
export function cardFiles(round: readonly Evidence[]): { figures: Evidence[]; files: Evidence[] } {
  const bytes = (e: Evidence) => e.sha256 || String(e.id);
  const once = (list: readonly Evidence[], of: (e: Evidence) => string) =>
    [...new Map(list.toReversed().map((e) => [of(e), e])).values()].toReversed();
  const figures = cardFigures(once(round, (e) => `${e.role}:${bytes(e)}`));
  const drawn = new Set(figures.map(bytes));
  return { figures, files: once(round, bytes).filter((e) => !drawn.has(bytes(e))) };
}

// The fields the step under review hands in that hold a value, by the board's names, each value
// in its words (word: a choice's name, yes or no).
export function deliveredFields(
  def: BoardDefinition,
  view: { state: string; fields: Readonly<Record<string, string>> },
  word: (field: string, value: string) => string,
): { ref: string; name: string; value: string }[] {
  const at = positionOf(view.state);
  const step = isClosed(at) ? undefined : stepById(def, at.step);
  return fieldsSaid(
    def,
    view,
    (step?.hand ?? []).map(({ ref }) => ref),
    word,
  );
}

// The kinds of field a request is written in; a yes or no, a level or a date is data about the item.
const ASKED: ReadonlySet<string> = new Set(['long', 'text', 'url']);

// What was asked: the written fields of the board's creation form that hold a value (the title is
// the card's own), in the form's order. Approve is pressed with them in front.
export function askedFields(
  def: BoardDefinition,
  view: { state: string; fields: Readonly<Record<string, string>> },
  word: (field: string, value: string) => string,
): { ref: string; name: string; value: string }[] {
  const at = positionOf(view.state);
  const step = isClosed(at) ? undefined : stepById(def, at.step);
  const handed = new Set(step?.hand.map(({ ref }) => ref));
  return fieldsSaid(
    def,
    view,
    def.form
      .map(({ ref }) => ref)
      .filter((ref) => !handed.has(ref) && ASKED.has(def.parts[ref]?.kind ?? '')),
    word,
  );
}

function fieldsSaid(
  def: BoardDefinition,
  view: { fields: Readonly<Record<string, string>> },
  refs: readonly string[],
  word: (field: string, value: string) => string,
): { ref: string; name: string; value: string }[] {
  return refs.flatMap((ref) => {
    const part = def.parts[ref];
    const value = view.fields[ref]?.trim();
    if (!part || isEvidence(part) || !value) return [];
    // A long field is Markdown: a card reads its lines without the marks (P7-11).
    const said =
      part.kind === 'long'
        ? plainLines(value, { signs: part.show === 'options' })
        : word(ref, value);
    return [{ ref, name: part.name, value: said }];
  });
}

// Markdown read as plain lines, for a card's few lines: no heading, emphasis, link or code marks,
// a bullet as «·» (a «+» stays: it says a gain), a table's cells joined with «·» and its rule gone,
// blank lines and fences dropped. An underscore inside a word is not emphasis, as in CommonMark.
// `signs`: options (show: 'options'), whose «- » lines are costs: a «−», never a bullet.
export function plainLines(markdown: string, { signs = false } = {}): string {
  const marks = (s: string) =>
    s
      .replace(/(\*\*|\*|~~)(\S(?:.*?\S)?)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}_])(__|_)(\S(?:.*?\S)?)\1(?![\p{L}\p{N}_])/gu, '$2');
  const inline = (s: string) =>
    s
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .split(/(`[^`]*`)/)
      .map((part, at) => (at % 2 ? part.slice(1, -1) : marks(part)))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  return markdown
    .split(/\r?\n/)
    .flatMap((raw) => {
      const line = raw.trim();
      if (line === '' || /^(```|~~~)/.test(line) || /^([-*_])(\s*\1){2,}$/.test(line)) return [];
      if (line.startsWith('|')) {
        if (/^\|[\s|:-]+\|?$/.test(line)) return [];
        return [
          line
            .split('|')
            .map((cell) => inline(cell))
            .filter(Boolean)
            .join(' · '),
        ];
      }
      const said = inline(
        line
          .replace(/^#{1,6}\s+(.*?)\s*#*$/, '$1')
          .replace(/^(>\s*)+/, '')
          .replace(/^-\s+/, signs ? '− ' : '- ')
          .replace(/^[-*]\s+(\[[ xX]\]\s+)?/, '· ')
          .replace(/^\+\s+/, '+ '),
      );
      return said ? [said] : [];
    })
    .join('\n');
}

// What the board would refuse an approval for now, before it is tried: the waits of the step under
// review that no longer hold (a part still open, something open blocking it), and the moves that
// approve (where they lead). Undefined when nothing holds it.
export function approvalGate(
  def: BoardDefinition,
  view: { state: string; board?: { parts: Linked[]; blockers: Linked[] } | undefined },
): { to: string[]; missing: Missing[] } | undefined {
  const at = positionOf(view.state);
  if (isClosed(at) || at.phase === 'doing' || !view.board) return undefined;
  const step = stepById(def, at.step);
  if (!step) return undefined;
  const { parts, blockers } = view.board;
  const missing = openWaits(step, { fields: {}, evidence: [], parts, blockers });
  if (missing.length === 0) return undefined;
  const to = waysOf(def, step.id).map((way) =>
    way === DONE ? DONE : stateOf({ step: way, phase: 'doing' }),
  );
  return { to, missing };
}

// The drag's pose. The card tilts with the pull, never past a slight 3 degrees.
export const tiltOf = (dx: number): number => clamp(dx * 0.01, -3, 3);

// Toward a side with no move the card gives only a little, like a rubber band.
export function resist(dx: number, open: boolean): number {
  return open ? dx : Math.sign(dx) * Math.min(28, Math.abs(dx) * 0.2);
}

// Where a decided card is thrown: on past where it was let go (it keeps going the way it went),
// a fixed way for a card decided by a button.
export function throwTo(side: Direction, dx: number): number {
  const d = Math.max(220, Math.abs(dx) + 140);
  return side === 'right' ? d : -d;
}

// A thrown card stays whole as it leaves, then lets go well before it lands.
export const throwFade = (k: number): number => 1 - sstep(clamp((k - 0.2) / 0.65));

// A card thrown onto its pile is whole and lifted all the way there: it hands over to its entry
// only in its last HANDOVER ms (a crossfade, as it settles flat), and a card taken back off its pile
// is exactly that reversed. k is the flight's progress (0 to 1) over its T ms.
export const HANDOVER = 80;
const handing = (k: number, T: number): number => sstep(clamp((k * T - (T - HANDOVER)) / HANDOVER));
export const landOpacity = (k: number, T: number): number => 1 - handing(k, T);
export const liftOpacity = (k: number, T: number): number => landOpacity(1 - k, T);

// How lifted the flying card looks (0 flat on the stack or its entry, 1 held up): up off the stack
// in its first HANDOVER ms (already up when it was dragged: from), down only as it lands.
export function flightLift(k: number, T: number, from = 0): number {
  const up = from + (1 - from) * sstep(clamp((k * T) / HANDOVER));
  return up * landOpacity(k, T);
}

// The card's path onto its pile rises above the straight line (px, up), the most halfway through the
// flight (k), when it is already over the pile: it is seen to pass over the pile's heading and drop
// onto its entry, never to slide under the heading.
const ARC = 28;
export const landArc = (e: number): number => ARC * Math.sin(Math.PI * clamp(e));

// A card left for later drops behind (mock:4033).
export const LATER_POSE = 'translateY(24px) scale(0.97)';

// How far a stamp shifts along its card to stay on the screen while the card is pulled off it
// (at: the stamp's left within the card; card.left: where the card rests), never off its card.
const EDGE = 10;
const INSET = 6;
export function stampShift(
  side: Direction,
  stamp: { at: number; width: number },
  card: { left: number; width: number },
  x: number,
  view: number,
): number {
  const left = card.left + stamp.at + x;
  if (side === 'right') {
    const over = left + stamp.width - (view - EDGE);
    return over > 0 ? Math.max(-over, INSET - stamp.at) : 0;
  }
  const under = EDGE - left;
  return under > 0 ? Math.min(under, card.width - INSET - stamp.at - stamp.width) : 0;
}
