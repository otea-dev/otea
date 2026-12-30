import { useSyncExternalStore } from 'react';
import type { RuleList, RuleView, RuleWrite } from '../../api.ts';
import { draftStore, keepDraft, readDraft } from '../detail/note-draft.ts';

// The rules being written and not saved yet, one entry for each project and list, kept on this
// device until they are saved or cancelled: a change of list, of tab or of page loses nothing.
// What this tab holds is the truth; storage is a copy of it, which may be refused or full.

export type Draft = {
  text: string;
  kind: 'always' | 'boards' | 'topics';
  chosen: string[];
  topics: string;
};

export type Opened = Pick<RuleView, 'text' | 'where'>;
export type Editing = { opened: Opened; draft: Draft };
export type ListDrafts = { add?: Draft | undefined; edit: Record<string, Editing> };

// One editor of a list: a rule's ref, or '' for the rule being added.
type Slot = Draft | Editing | undefined;

// A save on its way: its editor stays busy wherever it is drawn again.
type Flight = { key: string; ref: string; dropped: boolean };

const held = new Map<string, ListDrafts>();
const flights = new Set<Flight>();
// A rule saved with its editor still open, until the page reads it: what it read before (null when
// it is a new rule).
const unread = new Map<string, Opened | null>();
const listeners = new Set<() => void>();
let tick = 0;

const emit = () => {
  tick += 1;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

// With no project known yet there is no key: what is typed is held, and stored nowhere.
const PREFIX = 'otea.rule.';
const keyOf = (project: string, list: RuleList) => `${PREFIX}${project}.${list}`;
const loose = (key: string) => key.startsWith(`${PREFIX}.`);

function parse(kept: string | null): ListDrafts {
  try {
    const drafts = JSON.parse(kept || 'null') as ListDrafts | null;
    return drafts?.edit ? drafts : { edit: {} };
  } catch {
    return { edit: {} };
  }
}

const empty = ({ add, edit }: ListDrafts) => !add && Object.keys(edit).length === 0;
const same = (a: Slot, b: Slot) => JSON.stringify(a) === JSON.stringify(b);
const slotOf = (drafts: ListDrafts, ref: string): Slot => (ref ? drafts.edit[ref] : drafts.add);
function withSlot({ add, edit }: ListDrafts, ref: string, slot: Slot): ListDrafts {
  if (!ref) return { add: slot as Draft | undefined, edit };
  const { [ref]: _gone, ...rest } = edit;
  return { add, edit: slot ? { ...rest, [ref]: slot as Editing } : rest };
}

function get(key: string): ListDrafts {
  let drafts = held.get(key);
  if (!drafts) {
    drafts = parse(loose(key) ? null : readDraft(draftStore(), key));
    held.set(key, drafts);
  }
  return drafts;
}

function put(key: string, drafts: ListDrafts) {
  held.set(key, drafts);
  if (!loose(key)) keepDraft(draftStore(), key, empty(drafts) ? '' : JSON.stringify(drafts));
}

function drop(key: string, ref: string) {
  for (const flight of flights) if (flight.key === key && flight.ref === ref) flight.dropped = true;
}

function set(key: string, ref: string, slot: Slot) {
  if (!slot) drop(key, ref);
  put(key, withSlot(get(key), ref, slot));
  emit();
}

// The words kept and the words typed for one editor before the project was known: the ones that
// were written stay, both when both were.
function joined(kept: Draft, typed: Draft, keptFrom: string, typedFrom: string): Draft {
  if (typed.text === typedFrom) return kept;
  if (kept.text === keptFrom || kept.text === typed.text) return typed;
  return { ...typed, text: `${kept.text} ${typed.text}` };
}

// The project is known now: what was typed meanwhile joins what was kept for it.
function adopt(project: string, list: RuleList) {
  const from = keyOf('', list);
  const typed = held.get(from);
  if (!project || !typed || empty(typed)) return;
  held.delete(from);
  const key = keyOf(project, list);
  const kept = get(key);
  const add = kept.add && typed.add ? joined(kept.add, typed.add, '', '') : (typed.add ?? kept.add);
  const edit = { ...kept.edit };
  for (const [ref, mine] of Object.entries(typed.edit)) {
    const was = edit[ref];
    edit[ref] = was
      ? {
          opened: was.opened,
          draft: joined(was.draft, mine.draft, was.opened.text, mine.opened.text),
        }
      : mine;
  }
  for (const flight of flights) if (flight.key === from) flight.key = key;
  put(key, { add, edit });
}

// Another tab wrote the drafts: an editor this tab has not changed on its own follows it, saved
// and cancelled too; one with words the other never had keeps them.
if (typeof window !== 'undefined')
  window.addEventListener('storage', ({ key, oldValue, newValue }) => {
    const mine = key ? held.get(key) : undefined;
    if (!key || !mine) return;
    const was = parse(oldValue);
    const now = parse(newValue);
    let next = mine;
    for (const ref of new Set(['', ...Object.keys(was.edit), ...Object.keys(now.edit)])) {
      if (!same(slotOf(mine, ref), slotOf(was, ref))) continue;
      const slot = slotOf(now, ref);
      if (!slot) drop(key, ref);
      next = withSlot(next, ref, slot);
    }
    held.set(key, next);
    emit();
  });

const draftIn = (ref: string, slot: Slot) =>
  ref ? (slot as Editing | undefined)?.draft : (slot as Draft | undefined);
const written = (draft: Draft | undefined) =>
  draft && JSON.stringify({ ...draft, text: draft.text.trim() });

const whereKey = (where: RuleView['where']) =>
  where.kind === 'always'
    ? where.kind
    : JSON.stringify([...(where.kind === 'boards' ? where.boards : where.topics)].sort()) +
      where.kind;

// Whether the rule is no longer what the editor was opened on.
export const changedSince = (opened: Opened, rule: Opened): boolean =>
  opened.text !== rule.text || whereKey(opened.where) !== whereKey(rule.where);

export function useRuleDrafts(project: string, list: RuleList) {
  useSyncExternalStore(subscribe, () => tick);
  adopt(project, list);
  const key = keyOf(project, list);
  return {
    drafts: get(key),
    setAdd: (draft: Draft | undefined) => set(key, '', draft),
    setEdit: (ref: string, editing: Editing | undefined) => set(key, ref, editing),
    sending: (ref: string) => [...flights].some((each) => each.key === key && each.ref === ref),
    // Whether the page has yet to read the rule this editor's save left.
    unread: (ref: string, rule: Opened | undefined): boolean => {
      const before = unread.get(`${key} ${ref}`);
      if (before === undefined) return false;
      if (before ? rule && !changedSince(before, rule) : !rule) return true;
      unread.delete(`${key} ${ref}`);
      return false;
    },
    // Saves what the editor `ref` holds. The editor closes when it still holds what was sent; words
    // typed since stay, as a change to the rule just written: never a second rule of them.
    send: async (
      ref: string,
      before: Opened | null,
      run: () => Promise<RuleWrite>,
      moved: (to: string) => void = () => undefined,
    ): Promise<RuleWrite> => {
      const sent = written(draftIn(ref, slotOf(get(key), ref)));
      const flight: Flight = { key, ref, dropped: false };
      flights.add(flight);
      emit();
      try {
        const result = await run();
        const mine = draftIn(ref, slotOf(get(flight.key), ref));
        if (!flight.dropped && mine) {
          let next = withSlot(get(flight.key), ref, undefined);
          if (written(mine) !== sent) {
            const { rule } = result;
            const opened = { text: rule.text, where: rule.where };
            next = withSlot(next, rule.ref, { opened, draft: mine });
            if (!before || changedSince(before, opened))
              unread.set(`${flight.key} ${rule.ref}`, before);
            moved(rule.ref);
          }
          put(flight.key, next);
        }
        return result;
      } finally {
        flights.delete(flight);
        emit();
      }
    },
  };
}

// For the tests: a page loaded anew holds nothing.
export function forgetRuleDrafts() {
  held.clear();
  flights.clear();
  unread.clear();
}
