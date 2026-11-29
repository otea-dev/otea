import type { AnswerWords } from './api.ts';

// Which answers the server takes back (src/app/questions.ts retractItemAnswer): only a tap on one of
// the question's own options, never words you wrote, a note added to an option, or leaving the
// decision to the agent. The toast of any other answer offers no Deshacer. `drops`: the numbers of
// the options whose tap drops the item (ask --drop-option): that tap already did what it says.
export function answerUndoable(given: AnswerWords, drops: readonly number[] = []): boolean {
  return (
    'option' in given &&
    given.note === undefined &&
    given.explain === undefined &&
    !drops.includes(given.option)
  );
}
