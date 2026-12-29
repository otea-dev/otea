import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Lang } from '../core/board/templates.ts';
import type { Message } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import { checkedRuleText, parseRuleRef, type Rule } from '../core/rules.ts';
import { listBoards } from '../store/boards.ts';
import { selectMessage } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import {
  insertClash,
  selectClash,
  selectClashStates,
  selectOpenClashes,
  selectReview,
  selectRule,
  selectRules,
  updateClash,
  updateReview,
} from '../store/rules.ts';
import { requireAssistant } from './assistant.ts';
import { type GivenAnswer, type Said, sayAsAssistant } from './conversation.ts';
import { type Clock, createItem, systemClock } from './items.ts';
import { liveBoardOf } from './next.ts';
import type { Env, Project } from './project.ts';
import { projectLanguage } from './project-language.ts';
import {
  type ClashSide,
  closeMootClashes,
  fileLine,
  LINES,
  type Snapshot,
  snapshotNow,
  stands,
} from './review-due.ts';
import {
  addAssistantRule,
  changeRule,
  correctionAt,
  editRule,
  justAdded,
  personSources,
  removeRule,
  undoRuleAct,
} from './rules.ts';

// The assistant's answer to a clash review (app/review-due.ts) and the person's tap on its cards.
// A tap is the person's own act: the rule that lost is removed, or reworded in their words; where a
// rule file is what must change, an item of theirs asks for it. Nothing here writes a file. A clash
// they settled is not asked again while both its texts stay as they were.

export const MAX_CLASHES = 3;

const normal = (text: string) => text.replace(/\s+/g, ' ').trim();

// A side as the assistant names it: a rule by its ref, or a file and words of one of its lines. The
// text is Otea's reading of it, so the card never shows the assistant's words as anyone's.
function sideOf(snapshot: Snapshot, named: string): ClashSide {
  const given = named.trim();
  const refused = (why: string) => new OteaError('invalid_fields', `Not asked: ${why}`);
  if (/^[gp]\d+$/.test(given)) {
    const { list } = parseRuleRef(given);
    const rule = [...snapshot.general, ...snapshot.project].find(({ ref }) => ref === given);
    if (!rule) throw refused(`no rule ${given}`);
    return { kind: 'rule', ref: given, list, text: rule.text };
  }
  // The longest path first: a name may hold a colon of its own.
  const file = [...snapshot.files]
    .sort((a, b) => b.path.length - a.path.length)
    .find((each) => !each.problem && given.startsWith(`${each.path}:`));
  if (!file)
    throw refused(`"${given}" is no rule ref (g1, p3) nor "<a file of the review>: <its words>"`);
  const words = normal(given.slice(file.path.length + 1));
  const lines =
    words.length < 3
      ? []
      : [
          ...new Set(
            file.text
              .split(LINES)
              .filter((each) => normal(each).includes(words))
              .map(fileLine),
          ),
        ];
  const [line, another] = lines;
  if (line === undefined)
    throw refused(
      `no line of ${file.path} says "${words}": give the words of one line, as written`,
    );
  if (another !== undefined)
    throw refused(
      `more than one line of ${file.path} says "${words}": give more words of the one you mean`,
    );
  return { kind: 'file', path: file.path, text: line, at: file.at };
}

// The same two texts are the same clash, whichever order or ref. A file is told by where it is, not
// by how it is shown, which changes when the project gets another folder.
const keyOf = (sides: readonly ClashSide[]) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        sides
          .map((side) =>
            JSON.stringify(
              side.kind === 'file'
                ? [side.kind, side.at?.root, side.at?.rel, side.text]
                : [side.kind, side.text],
            ),
          )
          .sort(),
      ),
    )
    .digest('hex');

const labelOf = (side: ClashSide, lang: Lang) => {
  if (side.kind === 'file') return side.path;
  if (lang === 'es')
    return side.list === 'general'
      ? 'Tu regla para todos tus proyectos'
      : 'Tu regla de este proyecto';
  return side.list === 'general' ? 'Your rule for all your projects' : 'Your rule for this project';
};

function optionsOf(sides: readonly [ClashSide, ClashSide], lang: Lang): string[] {
  const es = lang === 'es';
  const [one, other] = sides;
  const both = es ? 'Las dos: lo explico' : 'Both: I will explain';
  const keep = (side: ClashSide, at: number) => {
    if (one.kind !== other.kind) {
      if (side.kind === 'rule') return es ? 'Quedarme con mi regla' : 'Keep my rule';
      return es ? 'Quedarme con lo del archivo' : 'Keep what the file says';
    }
    if (
      side.kind === 'rule' &&
      one.kind === 'rule' &&
      other.kind === 'rule' &&
      one.list !== other.list
    ) {
      if (side.list === 'general') return es ? 'Quedarme con la general' : 'Keep the general one';
      return es ? 'Quedarme con la del proyecto' : "Keep this project's";
    }
    if (at === 0) return es ? 'Quedarme con la primera' : 'Keep the first';
    return es ? 'Quedarme con la segunda' : 'Keep the second';
  };
  return [keep(one, 0), keep(other, 1), both];
}

const cardText = ([one, other]: readonly [ClashSide, ClashSide], lang: Lang) =>
  [
    lang === 'es'
      ? 'Estos dos textos piden cosas opuestas.'
      : 'These two texts ask for opposite things.',
    `${labelOf(one, lang)}: «${one.text}»`,
    `${labelOf(other, lang)}: «${other.text}»`,
    lang === 'es' ? '¿Cuál vale?' : 'Which one holds?',
  ].join('\n');

// One clash asked of the person: the card and what it names.
function askCard(
  project: Project,
  agent: string,
  key: string,
  sides: readonly [ClashSide, ClashSide],
  now: Clock,
): number {
  const lang = projectLanguage(project);
  const said = sayAsAssistant(
    project,
    {
      agent,
      text: cardText(sides, lang),
      options: optionsOf(sides, lang),
      // «I will explain» asks for their words.
      optionText: [3],
      asks: 'rule_clash',
    },
    now,
  );
  insertClash(project.db, {
    message_id: said.message.id,
    key,
    sides: JSON.stringify(sides),
    outcome: null,
    list: null,
    act_id: null,
    item: null,
  });
  return said.message.id;
}

// They corrected a rule of all their projects in the chat: that list is changed by them alone, so
// the new words are kept for this project and they are asked which holds.
export function askGeneralChange(
  project: Project,
  machine: DatabaseSync,
  input: Parameters<typeof addAssistantRule>[2] & { ref: string },
  now: Clock = systemClock,
): { rule: Rule; said?: Said; card?: number } {
  requireAssistant(project.db, input.agent, 'replaces a rule (rules add --replaces)');
  const old = selectRules(machine, 'general').find(({ ref }) => ref === input.ref);
  if (!old)
    throw new OteaError('not_found', `No rule ${input.ref} (it may have been removed)`, {
      kind: 'rule',
      why: 'gone',
    });
  return joinTransaction(project.db, () => {
    if (selectOpenClashes(project.db).length >= MAX_CLASHES)
      throw new OteaError(
        'invalid_fields',
        `Not added: ${MAX_CLASHES} clashes already wait for the person; ask them to answer one first`,
      );
    const written = keptHere(project, machine, input, old, now);
    const sides: [ClashSide, ClashSide] = [
      { kind: 'rule', ref: old.ref, list: 'general', text: old.text },
      { kind: 'rule', ref: written.rule.ref, list: 'project', text: written.rule.text },
    ];
    const key = keyOf(sides);
    const settled = selectClashStates(project.db).some(
      (clash) => clash.key === key && (clash.outcome !== null || clash.answered),
    );
    return settled ? written : { ...written, card: askCard(project, input.agent, key, sides, now) };
  });
}

// The new words as a rule of this project, once: the line already there, or the one the same message
// just added (reworded), or a new one.
function keptHere(
  project: Project,
  machine: DatabaseSync,
  input: Parameters<typeof askGeneralChange>[2],
  old: Rule,
  now: Clock,
): { rule: Rule; said?: Said } {
  const { sources } = personSources(project, machine, input.from);
  correctionAt(project, sources);
  const text = checkedRuleText(input.text);
  const same = selectRules(project.db, 'project').find((rule) => rule.text === text);
  if (same) return { rule: same };
  const copy = justAdded(project, sources, text, old);
  return copy
    ? changeRule(project, machine, { ...input, ref: copy.ref }, now)
    : addAssistantRule(project, machine, input, now);
}

// The assistant ends the review it was handed: nothing, or up to three clashes, each a card.
export function answerReview(
  project: Project,
  input: { agent: string; clashes: readonly string[] },
  now: Clock = systemClock,
  env: Env = process.env,
): { cards: number[]; settled: number } {
  requireAssistant(project.db, input.agent, 'reviews the rules (rules review)');
  const snapshot = snapshotNow(project, env);
  const pairs = input.clashes.map((clash) => {
    const sides = clash.split('||');
    if (sides.length !== 2)
      throw new OteaError('invalid_fields', `Not asked: a clash has two sides, "<side> || <side>"`);
    const [one, other] = sides.map((side) => sideOf(snapshot, side)) as [ClashSide, ClashSide];
    if (keyOf([one]) === keyOf([other]))
      throw new OteaError('invalid_fields', 'Not asked: both sides are the same text');
    return [one, other] as const;
  });
  return joinTransaction(project.db, () => {
    const row = selectReview(project.db);
    if (row.offer_print === null)
      throw new OteaError(
        'invalid_transition',
        'No review was handed to you: run otea rules review to read the texts first',
      );
    closeMootClashes(project.db, (side) => !stands(side, snapshot), now());
    const known = selectClashStates(project.db);
    const settledKeys = new Set(
      known.flatMap(({ key, outcome, answered }) => (outcome !== null || answered ? [key] : [])),
    );
    const open = known.filter((clash) => clash.open === 1);
    const openKeys = new Set(open.map(({ key }) => key));
    const fresh = [...new Map(pairs.map((pair) => [keyOf(pair), pair])).entries()];
    const settled = fresh.filter(([key]) => settledKeys.has(key)).length;
    const asking = fresh.filter(([key]) => !settledKeys.has(key) && !openKeys.has(key));
    if (asking.length + open.length > MAX_CLASHES)
      throw new OteaError(
        'invalid_fields',
        `Not asked: at most ${MAX_CLASHES} clashes wait for the person at a time; ask the clearest ones, the rest at a later review`,
      );
    const cards = asking.map(([key, sides]) => askCard(project, input.agent, key, sides, now));
    const at = now();
    // What was reviewed is what was handed out: a change made meanwhile is reviewed again.
    updateReview(project.db, {
      done_print: row.offer_print,
      done_at: at,
      done_by: input.agent,
      ...(row.asked_at !== null && row.offered_at !== null && row.asked_at <= row.offered_at
        ? { asked_at: null }
        : {}),
      offer_print: null,
      offered_at: null,
      taken_by: null,
      offers: 0,
    });
    return { cards, settled };
  });
}

const deskOnly = () =>
  new OteaError(
    'forbidden',
    'The rules of all your projects are changed on the computer: answer this one there',
    { kind: 'desk_only' },
  );

// What the item says must change. Its act is the person's tap, but the words are not theirs: Otea
// says which it wrote, and quotes line by line what it read and what they typed.
function itemBody(
  file: ClashSide & { kind: 'file' },
  kept: ClashSide,
  note: string,
  lang: Lang,
): string {
  const es = lang === 'es';
  const quoted = (text: string) => text.split(LINES).map((line) => `> ${line}`);
  return [
    es
      ? 'Esto lo escribió Otea cuando tocaste un choque entre dos textos. No son palabras tuyas, salvo lo que va bajo «Lo que escribiste».'
      : 'Otea wrote this when you tapped on a clash between two texts. These are not your words, except under «What you typed».',
    es ? `${file.path} dice (citado del archivo):` : `${file.path} says (quoted from the file):`,
    ...quoted(file.text),
    es ? 'Se mantiene (citado):' : 'What holds (quoted):',
    ...quoted(kept.text),
    ...(note === '' ? [] : [es ? 'Lo que escribiste:' : 'What you typed:', ...quoted(note)]),
  ].join('\n');
}

// An item of the person's that asks for a rule file to change, on a board of theirs that has a text
// to hold it: one that asks for it in its form first, a board of code changes before the others.
function fileItem(
  project: Project,
  file: ClashSide & { kind: 'file' },
  kept: ClashSide,
  note: string,
): string {
  const lang = projectLanguage(project);
  const own = listBoards(project.db)
    .filter((row) => !row.builtin && row.collection !== null)
    .flatMap((row) => liveBoardOf(project, row.collection ?? '') ?? []);
  const branch = (board: (typeof own)[number]) =>
    Object.values(board.def.parts).some(({ kind }) => kind === 'branch') ? 0 : 1;
  const title =
    lang === 'es'
      ? `Ajustar ${file.path}: choca con una regla`
      : `Change ${file.path}: it clashes with a rule`;
  const body = itemBody(file, kept, note, lang);
  for (const board of [...own].sort((a, b) => branch(a) - branch(b))) {
    const parts = [
      ...board.def.form.flatMap(({ ref }) => board.def.parts[ref] ?? []),
      ...Object.values(board.def.parts),
    ];
    const holds =
      parts.find(({ kind }) => kind === 'long') ?? parts.find(({ kind }) => kind === 'text');
    if (!holds) continue;
    try {
      return createItem(project, {
        collection: board.collection,
        title,
        fields: { [holds.id]: body },
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
      }).id;
    } catch (error) {
      // A board whose form asks for more than this can give: the next one.
      if (!(error instanceof OteaError)) throw error;
    }
  }
  throw new OteaError(
    'invalid_transition',
    'Nothing was changed: there is no board of yours to put the change on. Make one with a text field first, or keep what the file says',
    { kind: 'rule', why: 'no_board' },
  );
}

// Whether a rule is already as a tap on it would leave it: removed, or saying what they typed.
function leftAs(
  project: Project,
  machine: DatabaseSync,
  side: ClashSide & { kind: 'rule' },
  note: string,
): boolean {
  const db = side.list === 'general' ? machine : project.db;
  const found = selectRule(db, side.list, parseRuleRef(side.ref).id);
  if (!found) return false;
  return note === '' ? found.removed : !found.removed && found.rule.text === note;
}

// The person's tap (or words) on a clash, their answer recorded by `answer` in the same act. `desk`:
// the signed-in browser of this computer, the only one that writes the list of all projects. A note
// sent with a tap rewords the rule that lost instead of removing it (or goes into the item).
export function answerClashTap(
  project: Project,
  machine: DatabaseSync,
  question: number,
  given: GivenAnswer,
  answer: (left: GivenAnswer) => Message,
  desk: boolean,
  now: Clock = systemClock,
  env: Env = process.env,
): Message {
  return joinTransaction(project.db, () => {
    const clash = selectClash(project.db, question);
    if (!clash || clash.outcome !== null) return answer(given);
    const changed = (what: string) =>
      new OteaError('invalid_transition', `Nothing was changed: ${what} since this was asked`, {
        kind: 'rule',
        why: 'text_changed',
      });
    // Closed: what it named is gone, or the assistant took it back.
    if (!selectOpenClashes(project.db).some(({ message_id }) => message_id === question)) {
      const card = selectMessage(project.db, question);
      if (card?.closed?.why === 'moot') throw changed('one of its two texts changed');
      return answer(given);
    }
    if (given.delegate)
      throw new OteaError('invalid_fields', 'Only you decide which of your rules holds');
    const sides = JSON.parse(clash.sides) as [ClashSide, ClashSide];
    const picked = given.option === 1 ? 0 : given.option === 2 ? 1 : undefined;
    const note = picked === undefined ? '' : (given.note ?? '').trim();
    const left = { ...given };
    if (picked !== undefined) delete left.note;
    const done = { list: null, act_id: null, item: null };
    if (picked === undefined) {
      const message = answer(left);
      const outcome = given.dismiss ? 'dismissed' : given.option === 3 ? 'both' : 'words';
      updateClash(project.db, question, { ...done, outcome });
      return message;
    }
    const kept = sides[picked];
    const lost = sides[picked === 0 ? 1 : 0];
    if (lost.kind === 'rule' && lost.list === 'general' && !desk) throw deskOnly();
    const snapshot = snapshotNow(project, env);
    // Both sides as they stand now: what is kept is there, so a pair never loses both.
    if (!stands(kept, snapshot)) throw changed('the text you keep changed or is gone');
    // The rule that lost already is as this tap leaves it: a tap that died between the two
    // databases is finished by tapping again.
    const gone =
      lost.kind === 'rule' && !stands(lost, snapshot) && leftAs(project, machine, lost, note);
    if (!gone && !stands(lost, snapshot)) throw changed('the other text changed or is gone');
    const reviewed = selectReview(project.db).done_print;
    const untouched = reviewed !== null && snapshot.print === reviewed;
    const message = answer(left);
    if (lost.kind === 'file') {
      const item = fileItem(project, lost, kept, note);
      updateClash(project.db, question, { ...done, outcome: 'item', item });
      return message;
    }
    if (gone) {
      updateClash(project.db, question, { ...done, outcome: note === '' ? 'removed' : 'reworded' });
      closeMootClashes(project.db, (side) => !stands(side, snapshot), now());
      return message;
    }
    const { undo } =
      note === ''
        ? removeRule(project, machine, lost.ref, now)
        : editRule(project, machine, lost.ref, { text: note }, now);
    updateClash(project.db, question, {
      outcome: note === '' ? 'removed' : 'reworded',
      list: undo.list,
      act_id: undo.act,
      item: null,
    });
    // Their own tap is nothing to review again.
    if (untouched) {
      const { print } = snapshotNow(project, env);
      updateReview(project.db, { done_print: print, seen_print: print });
    }
    return message;
  });
}

// The person takes back their tap (the answer route's Deshacer): the rule goes back and the card
// waits again. An item it made stands: it is dropped on its board.
export function retractClashTap(
  project: Project,
  machine: DatabaseSync,
  question: number,
  retract: () => Message,
  desk: boolean,
  now: Clock = systemClock,
): Message {
  return joinTransaction(project.db, () => {
    const clash = selectClash(project.db, question);
    if (clash?.item)
      throw new OteaError(
        'not_undoable',
        `That tap made ${clash.item}: drop it on its board if you do not want it`,
        { kind: 'rule', why: 'item_made' },
      );
    if (clash?.list === 'general' && !desk) throw deskOnly();
    const message = retract();
    if (!clash || clash.outcome === null) return message;
    if (clash.list !== null && clash.act_id !== null)
      undoRuleAct(project, machine, { list: clash.list, act: clash.act_id }, now, 'retracted');
    updateClash(project.db, question, { outcome: null, list: null, act_id: null, item: null });
    return message;
  });
}
