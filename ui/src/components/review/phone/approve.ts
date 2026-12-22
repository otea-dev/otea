import { mv } from '../words-media.ts';

// Aprobar is never disabled by what was not seen: the first press says what is left and a second one
// approves anyway (SPEC section 3). This is what it says; null when there is nothing to say.
export function approveWarning(left: {
  unseen: number;
  total: number;
  flagged: number;
  notes: number;
}): string | null {
  const { unseen, total, flagged, notes } = left;
  const done = [
    flagged > 0 ? mv('phone.flagged', { count: flagged }) : '',
    notes > 0 ? mv('phone.left.notes', { count: notes }) : '',
  ]
    .filter(Boolean)
    .join(mv('phone.and'));
  const said = [unseen > 0 ? mv('phone.unseen', { count: unseen, total }) : '', done]
    .filter(Boolean)
    .map((text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
  return said.length ? said.join(' ') : null;
}
