import { t } from '../../../i18n/i18n.ts';

// Aprobar is never off for what was not seen. A press with files of the round not opened, or notes left
// that go with no send-back, says so beside the button and a second press approves anyway: the pattern
// a step's requirements already use (`shortGroupCaution`, `useCaution`). Only a real block (a link
// that holds it back, a refusal of the server) turns the button off, with its reason.
// What Aprobar's own label says while its second press is waited for: the question, in a few words
// («¿Aprobar sin ver 3?»). Null when nothing is asked.
export function v2AskLabel(o: {
  group: boolean;
  unseen?: { n: number; total: number } | undefined;
  notes: number;
  action: string;
}): string | null {
  const unseen = o.unseen && o.unseen.n > 0 ? o.unseen.n : 0;
  if (unseen > 0 && o.notes === 0 && !o.group)
    return t('iv2.ask.unseen', { action: o.action, n: unseen });
  if (unseen === 0 && o.notes > 0 && !o.group)
    return t('iv2.ask.notes', { action: o.action, count: o.notes });
  return unseen > 0 || o.notes > 0 || o.group ? t('iv2.ask.any', { action: o.action }) : null;
}

export function v2Caution(o: {
  // What a step's requirements already say (`shortGroupCaution`), which ends with its own «again».
  group: string | null;
  // Files of the round under review not opened in the reader, and how many there are.
  unseen?: { n: number; total: number } | undefined;
  // Notes the person left while reviewing: if they approve, they stay as notes of the round.
  notes: number;
  // The move's own name, said in «press Aprobar again».
  action: string;
}): string | null {
  const unseen = o.unseen && o.unseen.n > 0 ? o.unseen : undefined;
  const text =
    unseen && o.notes > 0
      ? t('iv2.again.both', { n: unseen.n, total: unseen.total, count: o.notes })
      : unseen
        ? t('iv2.again.unseen', { n: unseen.n, total: unseen.total, count: unseen.total })
        : o.notes > 0
          ? t('iv2.again.notes', { count: o.notes })
          : null;
  if (text === null) return o.group;
  return o.group ? `${text}. ${o.group}` : t('iv2.again', { text, action: o.action });
}
