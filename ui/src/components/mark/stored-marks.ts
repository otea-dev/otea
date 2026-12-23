// The marks put on a picture already stored, from the pencil to the server. They stand here and not
// in the thumbnail, which can go at any moment (a new file arrives, the connection drops, the item
// closes): what the person wrote is kept on this device, by the file, until it is saved.

import type { MarksInput, PictureMarks } from '../../../../src/core/marks.ts';
import { evidenceFileUrl, fetchItem, markStored, Refused } from '../../api.ts';
import { currentProjectId } from '../../base.ts';
import { atWork, hands, openWork } from '../../guide/calm.ts';
import { t } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { announce, cleared, toast } from '../../kit/index.ts';
import type { Evidence } from '../../types.ts';
import { type Mark, type Marking, markingOf, sentMarks } from './marks.ts';

export type Target = { id: number; itemId: string; filename: string };

// What the server holds for a file: its marks and their version (0: never marked after it was
// stored).
type Held = { marks?: PictureMarks | undefined; version: number };

// Marks not saved yet, with what they were made on.
type Kept = Target & { base: MarksInput | null; version: number; marking: Marking };

export type Session =
  | ({ state: 'editing'; draft: FileDraft; elsewhere: boolean } & Kept)
  // The item closed before they were saved: the words, to be copied.
  | { state: 'closed'; target: Target; words: string[] };

const STORE = 'otea.mark.drafts';
const keyOf = (evidence: number) => `${currentProjectId() ?? ''}:${evidence}`;

function stored(): Record<string, Kept> {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return read && typeof read === 'object' ? (read as Record<string, Kept>) : {};
  } catch {
    return {};
  }
}

// Those the device would not take (no room, no store) stay as long as the page.
const unkept = new Map<string, Kept>();

export const keptOf = (evidence: number): Kept | undefined =>
  unkept.get(keyOf(evidence)) ?? stored()[keyOf(evidence)];

function keep(evidence: number, kept: Kept | null): void {
  const key = keyOf(evidence);
  const all = stored();
  unkept.delete(key);
  if (kept) all[key] = kept;
  else if (!(key in all)) return;
  else delete all[key];
  try {
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    if (kept) unkept.set(key, kept);
  }
}

let session: Session | null = null;
// The open asked for last, while its picture is on the way. What ends late (another picture's
// file, a refused save) never takes the editor from it, nor from a picture being marked.
let wanted: { id: number } | null = null;
const want = (id: number) => {
  wanted = { id };
  return wanted;
};
// What this page saved, ahead of the item's page reading it again.
const known = new Map<string, Held>();
const sending = new Map<string, Held>();
const saving = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  for (const on of listeners) on();
}

export const watchMarks = (on: () => void): (() => void) => {
  listeners.add(on);
  return () => {
    listeners.delete(on);
  };
};
export const marksVersion = (): number => version;
export const openSession = (): Session | null => session;
export const isSaving = (evidence: number): boolean => saving.has(keyOf(evidence));

// What a save on its way holds, else the newer of what the item's page says and what was saved from
// here.
export function heldOf(evidence: Evidence): Held {
  const going = sending.get(keyOf(evidence.id));
  if (going) return going;
  const mine = known.get(keyOf(evidence.id));
  const page = { marks: evidence.marks, version: evidence.marksVersion ?? 0 };
  return mine && mine.version > page.version ? mine : page;
}

const asSent = (marking: Marking): MarksInput | null =>
  marking.marks.length > 0 ? sentMarks(marking, { w: marking.w, h: marking.h }) : null;

const asHeld = (marks: PictureMarks | undefined): MarksInput | null =>
  marks ? { w: marks.w, h: marks.h, marks: marks.marks.map(({ n: _, ...mark }) => mark) } : null;

const places = (input: MarksInput | null) =>
  JSON.stringify(input?.marks.map(({ x, y, w, h, text }) => [x, y, w, h, text]) ?? []);

const alike = (a: MarksInput | null, b: MarksInput | null) => places(a) === places(b);

// Both sets: what is there now, then what of mine is not among it, each with an id of its own.
function both(mine: Marking, theirs: PictureMarks | undefined): Marking {
  const there = theirs ? markingOf(theirs).marks : [];
  const seen = new Set(there.map((mark) => places(asSent({ ...mine, marks: [mark] }))));
  const added = mine.marks.filter((mark) => !seen.has(places(asSent({ ...mine, marks: [mark] }))));
  const all: Mark[] = [...there, ...added].map((mark, i) => ({ ...mark, id: -1000 - i }));
  return { w: mine.w, h: mine.h, marks: all };
}

function failed(target: Target, error: unknown): void {
  toast({
    msg: t('markup.saveFailed', { why: error instanceof Error ? error.message : '' }),
    id: target.itemId,
    fail: `marks:${target.id}`,
  });
}

const targetOf = ({ id, itemId, filename }: Target): Target => ({ id, itemId, filename });

// The marks of a picture that are kept here and not on the server. Those the server has since (its
// answer was lost, another tab saved them) are kept no longer: the same comparison `edit` makes.
export function unsavedOf(evidence: Evidence): Kept | undefined {
  const left = keptOf(evidence.id);
  if (!left || isSaving(evidence.id)) return left;
  const held = heldOf(evidence);
  // A page older than what these were made on says nothing of them.
  if (held.version < left.version || !alike(asHeld(held.marks), asSent(left.marking))) return left;
  keep(evidence.id, null);
  return undefined;
}

// Opens the editor on a stored picture with `held`, or with what was not saved of it, unless
// another open was asked for while its file came. `late`: it answers a refused save, and what the
// person started meanwhile keeps the screen; what stood `over` where they pressed «Retry» is not that.
async function edit(
  target: Target,
  held: Held,
  asked: { id: number },
  late?: { over?: ReadonlySet<Element> | undefined },
): Promise<void> {
  const name = target.filename;
  let file: File;
  try {
    const response = await fetch(evidenceFileUrl(target.id));
    if (!response.ok) throw new Error('unreadable');
    file = new File([await response.blob()], name);
  } catch {
    if (wanted !== asked) return;
    wanted = null;
    toast({ msg: t('markup.cannotDraw', { name }), id: target.itemId, fail: `marks:${target.id}` });
    return;
  }
  if (wanted !== asked) return;
  wanted = null;
  if (late && atWork(document, hands, late.over)) {
    notice(target, 'markup.moved');
    return;
  }
  const left = keptOf(target.id);
  const moved = left !== undefined && left.version !== held.version;
  const there = asHeld(held.marks);
  // Changed by someone else: what is there is neither what these started from nor what they are.
  // Both, then, for the person to choose.
  const elsewhere = moved && !alike(there, left.base) && !alike(there, asSent(left.marking));
  const marking = left
    ? elsewhere
      ? both(left.marking, held.marks)
      : left.marking
    : held.marks
      ? markingOf(held.marks)
      : undefined;
  session = {
    state: 'editing',
    ...targetOf(target),
    base: there,
    version: held.version,
    marking: marking ?? { w: 1, h: 1, marks: [] },
    elsewhere,
    draft: {
      key: String(target.id),
      file,
      role: 'single',
      ...(marking ? { marking } : {}),
    },
  };
  if (moved && marking) keepSession(marking);
  changed();
}

export async function openStored(evidence: Evidence): Promise<void> {
  const target = targetOf(evidence);
  const asked = want(target.id);
  // A save on its way is waited for: the editor starts from what it left.
  await saving.get(keyOf(evidence.id));
  if (wanted === asked) await edit(target, heldOf(evidence), asked);
}

// What is marked differs from what the editor opened on: kept on the device until it is saved.
function keepSession(marking: Marking): void {
  if (session?.state !== 'editing') return;
  const { id, itemId, filename, base } = session;
  const differs = !alike(asSent(marking), base);
  keep(id, differs ? { id, itemId, filename, base, version: session.version, marking } : null);
}

export function markSession(marking: Marking): void {
  if (session?.state !== 'editing') return;
  session = { ...session, marking, draft: { ...session.draft, marking } };
  keepSession(marking);
  changed();
}

// The words of marks that can no longer be saved.
export function showKept(target: Target, marking: Marking): void {
  wanted = null;
  session = {
    state: 'closed',
    target: targetOf(target),
    words: marking.marks.map(({ text }) => text),
  };
  changed();
}

// A refused save that cannot take the editor is said, and its marks wait on their picture.
const notice = (target: Target, why: 'markup.moved' | 'markup.closedNotice') =>
  toast({
    msg: t(why, { name: target.filename }),
    id: target.itemId,
    fail: `marks:${target.id}`,
  });

// What a late refusal never opens over: a picture asked for or being marked here, or any other work
// of the person's (a message being typed, pictures not yet sent being marked, another dialog).
const inUse = (over?: ReadonlySet<Element>) =>
  wanted !== null || session !== null || atWork(document, hands, over);

// What the server holds for a file now.
async function reread(target: Target): Promise<Held> {
  const page = await fetchItem(target.itemId, new AbortController().signal);
  const now = page?.evidence.find(({ id }) => id === target.id);
  if (!now) throw new Error(t('markup.cannotDraw', { name: target.filename }));
  const held = { marks: now.marks, version: now.marksVersion ?? 0 };
  known.set(keyOf(target.id), held);
  return held;
}

// The marks changed on another device while these were made: the editor again, with both.
async function meet(target: Target, over?: ReadonlySet<Element>): Promise<void> {
  const held = await reread(target);
  // Their own tap on this picture is waiting for the save: it opens with both.
  if (wanted?.id === target.id) return;
  if (inUse(over)) {
    notice(target, 'markup.moved');
    return;
  }
  const asked = want(target.id);
  await edit(target, held, asked, { over });
  // Another picture was asked for while this one's file came.
  if (wanted !== null) notice(target, 'markup.moved');
}

async function save(
  sent: Kept,
  next: MarksInput | null,
  over?: ReadonlySet<Element>,
): Promise<void> {
  const target = targetOf(sent);
  try {
    const entry = await markStored(target.itemId, target.id, next, sent.version);
    known.set(keyOf(target.id), { marks: entry.marks, version: entry.marksVersion ?? 0 });
    sending.delete(keyOf(target.id));
    keep(target.id, null);
    announce(t('markup.saved', { name: target.filename }));
    cleared(`marks:${target.id}`);
  } catch (error) {
    sending.delete(keyOf(target.id));
    const kind = error instanceof Refused ? error.kind : undefined;
    if (kind === 'closed') {
      if (inUse(over)) notice(target, 'markup.closedNotice');
      else showKept(target, sent.marking);
    } else if (kind === 'marks_moved') await meet(target, over).catch((why) => failed(target, why));
    else failed(target, error);
  }
}

// «Done», or any other way out: nothing goes when nothing changed since the editor opened.
export function closeSession(): void {
  if (session?.state !== 'editing') {
    session = null;
    changed();
    return;
  }
  const { base, version: on, marking } = session;
  const sent: Kept = { ...targetOf(session), base, version: on, marking };
  session = null;
  send(sent);
  changed();
}

function send(sent: Kept, over?: ReadonlySet<Element>): void {
  const next = asSent(sent.marking);
  if (alike(next, sent.base)) {
    keep(sent.id, null);
    return;
  }
  const key = keyOf(sent.id);
  sending.set(key, { marks: asShown(next), version: sent.version });
  const going = save(sent, next, over).finally(() => {
    saving.delete(key);
    changed();
  });
  saving.set(key, going);
}

// «Retry», on a picture whose marks were not saved: as they would go from «Done».
export function resend(target: Target): void {
  if (isSaving(target.id)) return;
  const left = keptOf(target.id);
  // Their own press: what it opens stands over where they pressed, a reader included.
  if (left) send(left, openWork(document));
  // Saved from another tab meanwhile: what the server holds is read, and the label goes.
  else void reread(target).then(changed, (why) => failed(target, why));
  changed();
}

const asShown = (input: MarksInput | null): PictureMarks | undefined =>
  input
    ? {
        w: input.w,
        h: input.h,
        over: true,
        marks: input.marks.map((mark, i) => ({ n: i + 1, ...mark })),
      }
    : undefined;

export function discardKept(target: Target): void {
  keep(target.id, null);
  closeSession();
}
