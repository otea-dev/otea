import { t } from '../../../i18n/i18n.ts';

// Aprobar is never off for what was not seen. A press with files of the round not opened or marked
// «needs a change», parts the step requires not attached, or notes left that go with no send-back,
// says so beside the button and a second press approves anyway: the pattern a step's requirements
// already use (`shortGroupCaution`, `useCaution`). Only a real block (a link that holds it back, a
// refusal of the server) turns the button off, with its reason.

export type Left = {
  // Files of the round under review not opened in the reader, and how many there are.
  unseen?: { n: number; total: number } | undefined;
  // Files of the round the person marked «needs a change».
  flagged?: number | undefined;
  // Parts the step requires that nothing was attached to.
  required?: number | undefined;
  // Notes the person left while reviewing: if they approve, they stay as notes of the round.
  notes?: number | undefined;
  // Words typed in a review and not saved, and notes the computer refused from the phone's queue
  // (components/review/unsent.ts): no send took them.
  drafts?: number | undefined;
  refused?: number | undefined;
  // Questions about a diagram typed and not sent: no note, and no send took them either.
  questions?: number | undefined;
  // Notes still in the phone's queue, and verdicts that have not reached the computer.
  waiting?: number | undefined;
  verdicts?: number | undefined;
  // What is left to see is not read yet, or could not be, and nothing here says what is.
  unread?: boolean | undefined;
};

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// What stands in the bar's status line while Aprobar asks: what was not done, in few words
// («No revisaste 1 de 1 archivo · falta 1 obligatorio»), null when nothing is.
export function v2Reason(o: Left): string | null {
  const unseen = o.unseen && o.unseen.n > 0 ? o.unseen : undefined;
  const pieces = [
    o.unread ? t('iv2.reason.unread') : null,
    unseen
      ? t('iv2.reason.unseen', { n: unseen.n, total: unseen.total, count: unseen.total })
      : null,
    o.flagged && o.flagged > 0 ? t('iv2.reason.flagged', { count: o.flagged }) : null,
    o.required && o.required > 0 ? t('iv2.reason.required', { count: o.required }) : null,
    o.notes && o.notes > 0 ? t('iv2.reason.notes', { count: o.notes }) : null,
    o.drafts && o.drafts > 0 ? t('iv2.reason.drafts', { count: o.drafts }) : null,
    o.questions && o.questions > 0 ? t('iv2.reason.questions', { count: o.questions }) : null,
    o.refused && o.refused > 0 ? t('iv2.reason.refused', { count: o.refused }) : null,
    o.waiting && o.waiting > 0 ? t('iv2.reason.waiting', { count: o.waiting }) : null,
    o.verdicts && o.verdicts > 0 ? t('iv2.reason.verdicts', { count: o.verdicts }) : null,
  ].filter((piece): piece is string => piece !== null);
  return pieces.length > 0 ? capital(pieces.join(' · ')) : null;
}

// The whole sentence of the question, for the hover and a screen reader: what was not done and how to
// go on. What a step's requirements already say (`group`, which ends with its own «again») follows.
export function v2Caution(
  o: Left & {
    group: string | null;
    // The move's own name, said in «press Aprobar again».
    action: string;
  },
): string | null {
  const unseen = o.unseen && o.unseen.n > 0 ? o.unseen : undefined;
  const notes = o.notes ?? 0;
  const left =
    unseen && notes > 0
      ? t('iv2.again.both', { n: unseen.n, total: unseen.total, count: notes })
      : unseen
        ? t('iv2.again.unseen', { n: unseen.n, total: unseen.total, count: unseen.total })
        : notes > 0
          ? t('iv2.again.notes', { count: notes })
          : null;
  const flagged = o.flagged && o.flagged > 0 ? t('iv2.again.flagged', { count: o.flagged }) : null;
  const drafts = o.drafts && o.drafts > 0 ? t('iv2.again.drafts', { count: o.drafts }) : null;
  const questions =
    o.questions && o.questions > 0 ? t('iv2.again.questions', { count: o.questions }) : null;
  const refused = o.refused && o.refused > 0 ? t('iv2.again.refused', { count: o.refused }) : null;
  const required =
    o.required && o.required > 0 ? t('iv2.again.required', { count: o.required }) : null;
  const waiting = o.waiting && o.waiting > 0 ? t('iv2.again.waiting', { count: o.waiting }) : null;
  const verdicts =
    o.verdicts && o.verdicts > 0 ? t('iv2.again.verdicts', { count: o.verdicts }) : null;
  const unread = o.unread ? t('iv2.again.unread') : null;
  const text = [unread, left, flagged, drafts, questions, refused, waiting, verdicts, required]
    .filter((piece): piece is string => piece !== null)
    .join('. ');
  if (text === '') return o.group;
  return o.group ? `${text}. ${o.group}` : t('iv2.again', { text, action: o.action });
}
