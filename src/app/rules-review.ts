import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Lang } from '../core/board/templates.ts';
import type { Message } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import { parseRuleRef } from '../core/rules.ts';
import { cutText } from '../core/topics.ts';
import { listBoards } from '../store/boards.ts';
import { joinTransaction } from '../store/database.ts';
import {
  insertClash,
  selectClash,
  selectClashes,
  selectReview,
  selectRule,
  updateClash,
  updateReview,
} from '../store/rules.ts';
import { requireAssistant } from './assistant.ts';
import { type GivenAnswer, sayAsAssistant } from './conversation.ts';
import { type Clock, createItem, systemClock } from './items.ts';
import { liveBoardOf } from './next.ts';
import type { Env, Project } from './project.ts';
import { projectLanguage } from './project-language.ts';
import { type ClashSide, openClashes, type Snapshot, snapshotNow } from './review-due.ts';
import { editRule, removeRule, undoRuleAct } from './rules.ts';

// The assistant's answer to a clash review (app/review-due.ts) and the person's tap on its cards.
// A tap is the person's own act: the rule that lost is removed, or reworded in their words; where a
// rule file is what must change, an item of theirs asks for it. Nothing here writes a file. A clash
// they settled is not asked again while both its texts stay as they were.

export const MAX_CLASHES = 3;
const LINE_CUT = 300;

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
  const at = given.indexOf(':');
  const path = given.slice(0, Math.max(at, 0)).trim();
  const words = normal(given.slice(at + 1));
  const file = snapshot.files.find((each) => each.path === path && !each.problem);
  if (at < 1 || !file)
    throw refused(`"${given}" is no rule ref (g1, p3) nor "<a file of the review>: <its words>"`);
  const line =
    words.length < 3
      ? undefined
      : file.text.split(/\r?\n/).find((each) => normal(each).includes(words));
  if (line === undefined)
    throw refused(`no line of ${path} says "${words}": give the words of one line, as written`);
  return { kind: 'file', path, text: cutText(line.trim(), LINE_CUT) };
}

// The same two texts are the same clash, whichever order or ref.
const keyOf = (sides: readonly ClashSide[]) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        sides
          .map((side) =>
            JSON.stringify([side.kind, side.kind === 'file' ? side.path : '', side.text]),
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
    const known = new Map(selectClashes(project.db).map((clash) => [clash.key, clash]));
    const fresh = [...new Map(pairs.map((pair) => [keyOf(pair), pair])).entries()];
    const settled = fresh.filter(([key]) => (known.get(key)?.outcome ?? null) !== null).length;
    const asking = fresh.filter(([key]) => !known.has(key));
    if (asking.length + openClashes(project.db).length > MAX_CLASHES)
      throw new OteaError(
        'invalid_fields',
        `Not asked: at most ${MAX_CLASHES} clashes wait for the person at a time; ask the clearest ones, the rest at a later review`,
      );
    const lang = projectLanguage(project);
    const cards = asking.map(([key, sides]) => {
      const said = sayAsAssistant(
        project,
        {
          agent: input.agent,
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
    });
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

// An item of the person's that asks for a rule file to change, on a board of theirs: the first that
// takes one, a board of code changes before the others.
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
  const body = [
    lang === 'es' ? `${file.path} dice: «${file.text}»` : `${file.path} says: «${file.text}»`,
    lang === 'es' ? `Se mantiene: «${kept.text}»` : `What holds: «${kept.text}»`,
    ...(note === '' ? [] : [note]),
  ].join('\n');
  for (const board of [...own].sort((a, b) => branch(a) - branch(b))) {
    const long = board.def.form.find(({ ref }) => {
      const kind = board.def.parts[ref]?.kind;
      return kind === 'long' || kind === 'text';
    });
    try {
      return createItem(project, {
        collection: board.collection,
        title,
        ...(long ? { fields: { [board.def.parts[long.ref]?.key ?? long.ref]: body } } : {}),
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
    'Nothing was changed: there is no board of yours to put the change on. Make one first, or keep what the file says',
    { kind: 'rule', why: 'no_board' },
  );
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
    const reviewed = selectReview(project.db).done_print;
    const untouched = reviewed !== null && snapshotNow(project, env).print === reviewed;
    const message = answer(left);
    if (lost.kind === 'file') {
      const item = fileItem(project, lost, kept, note);
      updateClash(project.db, question, { ...done, outcome: 'item', item });
      return message;
    }
    const { id } = parseRuleRef(lost.ref);
    const db = lost.list === 'general' ? machine : project.db;
    const found = selectRule(db, lost.list, id);
    if (!found || found.removed || found.rule.text !== lost.text)
      throw new OteaError(
        'invalid_transition',
        'Nothing was changed: that rule was changed or removed since this was asked',
        { kind: 'rule', why: 'changed' },
      );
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
