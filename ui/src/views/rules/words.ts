import type { ClashName } from '../../../../src/core/pending.ts';
import { Refused, type ReviewView, type RulesView, type RuleView } from '../../api.ts';
import { momentParts } from '../../format.ts';
import { listOf, listOr, quoted, t } from '../../i18n/i18n.ts';

type ReviewSide = ReviewView['open'][number]['sides'][number];

// A clash's side by name, on the page of rules and on a row of what waits.
export const sideName = (side: ClashName | ReviewSide): string =>
  'path' in side
    ? side.path
    : t(side.list === 'general' ? 'rules.review.yourGeneral' : 'rules.review.yourProject');

export const clashPair = (one: ClashName | ReviewSide, other: ClashName | ReviewSide): string =>
  t('rules.review.pair', { one: sideName(one), other: sideName(other) });

// A rule in the person's words: where it applies, who wrote it and when.

export const onNoBoard = (where: RuleView['where']): boolean =>
  where.kind === 'boards' && where.boards.length === 0;

// A refusal of a write in words the person can act on; the server's own for the rest.
export function refusalWords(error: unknown): string {
  if (error instanceof Refused && error.code === 'not_undoable') return t('rules.undoGone');
  return error instanceof Error ? error.message : String(error);
}

export function whereWords(where: RuleView['where'], boards: RulesView['boards']): string {
  if (where.kind === 'always') return t('rules.always');
  if (where.kind === 'topics') return t('rules.onTopics', { topics: listOr(where.topics) });
  // Its boards were deleted.
  if (where.boards.length === 0) return t('rules.noBoard');
  const names = where.boards.map((collection) => {
    const found = boards.find((board) => board.collection === collection);
    const name = quoted(found?.name ?? collection);
    return found?.archived ? t('rules.archivedBoard', { board: name }) : name;
  });
  return t('rules.onBoards', { count: names.length, boards: listOf(names) });
}

// The day of a moment, «29 dic», or «hoy».
export function dayWords(iso: string, now: number): string {
  return momentParts(iso, now).day ?? t('rules.today');
}

// Whose the words are: the assistant's until the person rewords them (`assistantWording`); a change
// that left the words alone (where it applies, the list it is in) is never said as theirs.
export function writerWords(rule: RuleView, now: number): string[] {
  const day = dayWords(rule.added.at, now);
  const byAssistant = rule.added.by.kind === 'assistant';
  const reworded = byAssistant && !rule.assistantWording;
  const words = [
    t(!byAssistant ? 'rules.by.you' : reworded ? 'rules.by.added' : 'rules.by.assistant', { day }),
  ];
  // Their rule, with words the assistant put in place of theirs on a correction.
  const replaced = !byAssistant && rule.assistantWording;
  if (rule.changed) {
    const when = { day: dayWords(rule.changed.at, now) };
    // A change of the assistant's is never said as the person's.
    if (rule.changed.by.kind === 'assistant')
      words.push(t(replaced ? 'rules.rewordedByAssistant' : 'rules.changedByAssistant', when));
    else if (replaced) words.push(t('rules.moved', when));
    else
      words.push(
        reworded
          ? t('rules.reworded', when)
          : t(byAssistant ? 'rules.moved' : 'rules.changed', when),
      );
  }
  if (replaced && rule.changed?.by.kind !== 'assistant') words.push(t('rules.assistantsWords'));
  return words;
}
