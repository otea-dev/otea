import { boardLines, changedLines, ORDER } from '../../../src/core/board/lines.ts';
import { mentionText } from '../../../src/core/board/mentions.ts';
import { type BoardDefinition, DONE, partOf, stepById } from '../../../src/core/board/model.ts';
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

const keyWord = (key: string): string => (key in KEYS ? t(KEYS[key as keyof typeof KEYS]) : key);

// The texts a person or an agent wrote: said as they are, never read as an id or a setting.
const TEXTS: ReadonlySet<string> = new Set([
  ...['name', 'item', 'title', 'hint', 'take', 'before', 'review', 'about', 'idle', 'samples'],
]);

function choiceName(def: BoardDefinition, id: string): string | undefined {
  for (const part of Object.values(def.parts)) {
    const found = part.options.find((option) => option.id === id);
    if (found) return found.name;
  }
  return def.drop.motives.find((motive) => motive.id === id)?.name;
}

// What an id of the board is called, or undefined for what is no id of it.
function nameOf(def: BoardDefinition, id: string): string | undefined {
  if (id === DONE) return targetName(def, DONE);
  return (
    stepById(def, id)?.name ??
    partOf(def, id)?.name ??
    def.steps.flatMap((step) => step.groups ?? []).find((group) => group.id === id)?.name ??
    choiceName(def, id)
  );
}

function valueWord(def: BoardDefinition, path: readonly string[], value: string): string {
  const last = path.at(-1) ?? '';
  if (value.startsWith('["') && value.endsWith('"]')) {
    const list = JSON.parse(value) as string[];
    return listOf(list.map((one) => (TEXTS.has(last) ? one : (nameOf(def, one) ?? one))));
  }
  // A field or a step a text mentions is said by its name, as agents read it.
  if (TEXTS.has(last)) return mentionText(def, value);
  if (value === 'true') return t('br.line.yes');
  if (value === 'false') return t('br.line.no');
  if (last === 'doer' || last === 'reviewer')
    return t(value === 'you' ? 'br.who.you' : value === 'none' ? 'br.who.nobody' : 'br.who.agent');
  return nameOf(def, value) ?? value;
}

// Where a line lives, in words: «Paso «Build» · Instrucciones · Al tomarlo».
function placeWord(def: BoardDefinition, other: BoardDefinition, path: readonly string[]): string {
  return path
    .flatMap((key, i) => {
      const parent = path[i - 1];
      const name = nameOf(def, key) ?? nameOf(other, key);
      // The list's own word is said by the name of what is in it.
      const next = path[i + 1];
      if ((key === 'steps' || key === 'parts') && next !== undefined && next !== ORDER) return [];
      if (parent === 'steps' && name !== undefined) return [t('br.line.step', { name })];
      if (parent === 'parts' && name !== undefined) return [t('br.line.field', { name })];
      if (name !== undefined && i > 0 && !(key in KEYS)) return [t('br.line.named', { name })];
      return [keyWord(key)];
    })
    .join(' · ');
}

export type Lines = { count: number; text: string };

// Every difference between the board in use and the draft: before and now, whole.
export function changesText(live: BoardDefinition, draft: BoardDefinition): Lines {
  const changes = changedLines(live, draft);
  const said = (def: BoardDefinition, path: string[], value: string | null) =>
    value === null ? t('br.line.nothing') : valueWord(def, path, value);
  const text = changes
    .map(({ path, was, now }) =>
      [
        placeWord(was === null ? draft : live, draft, path),
        `${t('br.line.was')} ${said(live, path, was)}`,
        `${t('br.line.now')} ${said(draft, path, now)}`,
      ].join('\n'),
    )
    .join('\n\n');
  return { count: changes.length, text };
}

// A new board, line by line.
export function wholeText(def: BoardDefinition): Lines {
  const lines = boardLines(def);
  const text = lines
    .map(({ path, value }) => `${placeWord(def, def, path)}: ${valueWord(def, path, value)}`)
    .join('\n');
  return { count: lines.length, text };
}
