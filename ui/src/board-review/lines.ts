import {
  boardLines,
  changedLines,
  keyOf,
  type LineValue,
  ORDER,
} from '../../../src/core/board/lines.ts';
import { mentionText } from '../../../src/core/board/mentions.ts';
import { type BoardDefinition, DONE, SAME, TITLE } from '../../../src/core/board/model.ts';
import { saidValue } from '../board-studio/editor/sentences.ts';
import { targetName } from '../board-studio/words.ts';
import { listOf, t } from '../i18n/i18n.ts';

// The board whole, line by line, in words: what the phone lets the person read of everything a
// publish changes (src/core/board/lines.ts). A key with no word of its own is said as it is written
// in the board, never left out.

const KEYS = {
  name: 'br.line.name',
  item: 'br.line.item',
  icon: 'br.line.icon',
  title: 'br.line.title',
  kind: 'br.line.kind',
  hint: 'br.line.hint',
  options: 'br.line.options',
  show: 'br.line.show',
  initial: 'br.line.initial',
  guard: 'br.line.guard',
  push: 'br.line.push',
  base: 'br.line.base',
  commit: 'br.line.commit',
  repo: 'br.line.repo',
  proof: 'br.line.proof',
  form: 'br.line.form',
  required: 'br.line.required',
  steps: 'br.line.steps',
  parts: 'br.line.parts',
  doer: 'br.line.doer',
  reviewer: 'br.line.reviewer',
  hand: 'br.line.hand',
  req: 'br.line.req',
  when: 'br.line.when',
  part: 'br.line.part',
  value: 'br.line.value',
  fresh: 'br.line.fresh',
  groups: 'br.line.groups',
  min: 'br.line.min',
  ways: 'br.line.ways',
  back: 'br.line.back',
  instructions: 'br.line.instructions',
  take: 'br.line.take',
  before: 'br.line.before',
  review: 'br.line.review',
  note: 'br.line.note',
  waits: 'br.line.waits',
  skipWhenReady: 'br.line.skipWhenReady',
  doerMayDrop: 'br.line.doerMayDrop',
  lead: 'br.line.lead',
  to: 'br.line.to',
  anytime: 'br.line.anytime',
  layout: 'br.line.layout',
  row: 'br.line.row',
  about: 'br.line.about',
  idle: 'br.line.idle',
  cap: 'br.line.cap',
  samples: 'br.line.samples',
  split: 'br.line.split',
  drop: 'br.line.drop',
  by: 'br.line.by',
  motives: 'br.line.motives',
  relay: 'br.line.relay',
  list: 'br.line.list',
  group: 'br.line.group',
  madeWith: 'br.line.madeWith',
  order: 'br.line.order',
} as const;

const keyWord = (key: string): string =>
  Object.hasOwn(KEYS, key) ? t(KEYS[key as keyof typeof KEYS]) : key;

// The texts a person or an agent wrote: said as they are, never read as an id or a setting.
const TEXTS: ReadonlySet<string> = new Set([
  ...['name', 'item', 'title', 'hint', 'take', 'before', 'review', 'about', 'idle', 'samples'],
]);

// Which settings hold the id of a field or of a step. An id is said by its name only there: an agent
// chooses the ids and the names, so a value read as an id anywhere else could be made to say another.
const FIELD_REFS: ReadonlySet<string> = new Set([
  ...['commit', 'repo', 'part', 'parts', 'anytime', 'row', 'group'],
]);
const STEP_REFS: ReadonlySet<string> = new Set(['push', 'ways', 'back', 'to']);

type Entry = { id?: string; ref?: string; name?: string };

// What stands at a path: a list is entered by what names each entry, the rest by its own keys.
function at(def: BoardDefinition, path: readonly string[]): unknown {
  return path.reduce<unknown>((value, key) => {
    if (Array.isArray(value)) return value.find((entry) => keyOf(entry) === key);
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    return (value as Record<string, unknown>)[key];
  }, def);
}

function fieldName(def: BoardDefinition, id: string): string | undefined {
  if (id === TITLE) return def.title;
  return Object.hasOwn(def.parts, id) ? def.parts[id]?.name : undefined;
}

const entryName = (def: BoardDefinition, entry: Entry | undefined): string | undefined =>
  entry?.name ?? (entry?.ref === undefined ? undefined : fieldName(def, entry.ref));

// A value in words, as its field's kind reads it: the options of a level or a yes or no name nothing.
function fieldValue(def: BoardDefinition, field: unknown, value: string): string | undefined {
  if (typeof field !== 'string' || !Object.hasOwn(def.parts, field)) return undefined;
  return saidValue(def, field, value);
}

// What an id is called, read only where its setting holds one; undefined for what is said as written.
function nameAt(def: BoardDefinition, path: readonly string[], id: string): string | undefined {
  const last = path.at(-1) ?? '';
  const holder = path.slice(0, -1);
  if (last === ORDER) return entryName(def, at(def, [...holder, id]) as Entry | undefined);
  if (last === 'value') return fieldValue(def, (at(def, holder) as { part?: unknown })?.part, id);
  if (last === 'initial') return fieldValue(def, path[1], id);
  if (STEP_REFS.has(last)) {
    if (id === DONE) return targetName(def, DONE);
    return id === SAME ? undefined : def.steps.find((step) => step.id === id)?.name;
  }
  if (FIELD_REFS.has(last) || path[0] === 'analysis') return fieldName(def, id);
  return undefined;
}

// What is there and does not show (zero-width, direction marks, odd spaces), said by its code: with
// none of it a text can look like another. A joiner inside an emoji is the emoji's.
const UNSEEN = /[\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]|[^\P{Cc}\n\r\t]/gu;
const EMOJI_BEFORE = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)$/u;
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u;

const codeOf = (mark: string) =>
  `[U+${(mark.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`;

function visible(text: string): string {
  return text.replace(UNSEEN, (mark, offset: number) => {
    if (
      mark === '\u200d' &&
      EMOJI_BEFORE.test(text.slice(0, offset)) &&
      EMOJI_AFTER.test(text.slice(offset + 1))
    )
      return mark;
    return codeOf(mark);
  });
}

const WHO = { you: 'br.who.you', none: 'br.who.nobody', any: 'br.who.agent' } as const;

function valueWord(def: BoardDefinition, path: readonly string[], value: LineValue): string {
  const last = path.at(-1) ?? '';
  if (Array.isArray(value))
    return listOf(value.map((one) => (TEXTS.has(last) ? one : (nameAt(def, path, one) ?? one))));
  if (typeof value === 'boolean') return t(value ? 'br.line.yes' : 'br.line.no');
  if (typeof value === 'number') return String(value);
  // A field or a step a text mentions is said by its name, as agents read it.
  if (TEXTS.has(last)) return mentionText(def, value);
  if ((last === 'doer' || last === 'reviewer') && Object.hasOwn(WHO, value))
    return t(WHO[value as keyof typeof WHO]);
  if (last === 'base' || (last === 'initial' && def.parts[path[1] ?? '']?.kind === 'branch'))
    return branchWord(value);
  return nameAt(def, path, value) ?? value;
}

// A branch is the one git finds by these very letters: one of another alphabet, drawn the same, is
// said beside it by its code.
function branchWord(branch: string): string {
  const coded = branch.replace(/[^\x20-\x7e]/gu, codeOf);
  return coded === branch ? branch : `${branch} (${coded})`;
}

// Where a line lives, in words: «Paso «Build» · Instrucciones · Al tomarlo». What an id names is
// told by where it stands, never by how it is spelled.
function placeWord(def: BoardDefinition, other: BoardDefinition, path: readonly string[]): string {
  return path
    .flatMap((key, i) => {
      const next = path[i + 1];
      // The list's own word is said by the name of what is in it.
      if (i === 0 && (key === 'steps' || key === 'parts') && next !== undefined && next !== ORDER)
        return [];
      if (i === 0 || (key === ORDER && next === undefined)) return [keyWord(key)];
      const within = path.slice(0, i);
      const holder = at(def, within) ?? at(other, within);
      const field = i === 1 && (path[0] === 'parts' || path[0] === 'layout');
      if (!Array.isArray(holder) && !field) return [keyWord(key)];
      const name =
        path[0] === 'layout'
          ? (fieldName(def, key) ?? fieldName(other, key) ?? key)
          : (entryName(def, at(def, [...within, key]) as Entry | undefined) ??
            entryName(other, at(other, [...within, key]) as Entry | undefined) ??
            key);
      if (i === 1 && path[0] === 'steps') return [t('br.line.step', { name })];
      return [t(field ? 'br.line.field' : 'br.line.named', { name })];
    })
    .join(' · ');
}

// One line, in its pieces: the page draws each text in a box of its own, so nothing an agent wrote
// can pass for a line of Otea's. `was` is left out for a new board; null is «nothing».
export type SaidLine = { place: string; was?: string | null; now: string | null };
export type Lines = { count: number; lines: SaidLine[] };

const rawOf = (value: LineValue | null) =>
  Array.isArray(value) ? value.join(', ') : String(value ?? '');

// Every difference between the board in use and the draft: before and now, whole.
export function changesSaid(live: BoardDefinition, draft: BoardDefinition): Lines {
  const lines = changedLines(live, draft).map(({ path, was, now }): SaidLine => {
    const said = (def: BoardDefinition, value: LineValue | null) =>
      value === null ? null : valueWord(def, path, value);
    let before = said(live, was);
    let after = said(draft, now);
    // Two ids with one name: what changed is the id, so it is said.
    if (before !== null && before === after) {
      before = `${before} (${rawOf(was)})`;
      after = `${after} (${rawOf(now)})`;
    }
    return {
      place: visible(placeWord(was === null ? draft : live, draft, path)),
      was: before === null ? null : visible(before),
      now: after === null ? null : visible(after),
    };
  });
  return { count: lines.length, lines };
}

// A new board, line by line.
export function wholeSaid(def: BoardDefinition): Lines {
  const lines = boardLines(def).map(
    ({ path, value }): SaidLine => ({
      place: visible(placeWord(def, def, path)),
      now: visible(valueWord(def, path, value)),
    }),
  );
  return { count: lines.length, lines };
}
