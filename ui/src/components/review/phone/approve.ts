import { mv } from '../words-media.ts';

// Aprobar is never disabled by what was not seen: the first press says what is left and a second one
// approves anyway (SPEC section 3). This is what it says, and when the second press counts, by the
// rule of the item page's bar (views/detail/caution.ts).

export function approveWarning(left: {
  unseen: number;
  total: number;
  flagged: number;
  // Left for the agent; still in the phone's queue; written and not sent.
  notes: number;
  queued: number;
  unsent: number;
}): string | null {
  const { unseen, total, flagged, notes, queued, unsent } = left;
  const done = [
    flagged > 0 ? mv('phone.flagged', { count: flagged }) : '',
    notes > 0 ? mv('phone.left.notes', { count: notes }) : '',
  ]
    .filter(Boolean)
    .join(mv('phone.and'));
  const said = [
    unseen > 0 ? mv('phone.unseen', { count: unseen, total }) : '',
    done,
    queued > 0 ? mv('phone.warn.queued', { count: queued }) : '',
    unsent > 0 ? mv('phone.warn.unsent', { count: unsent }) : '',
  ]
    .filter(Boolean)
    .map((text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
  return said.length ? said.join(' ') : null;
}

// How long after the question a second press is too soon to be the person's answer.
export const ARM_GUARD_MS = 400;

// The question standing: on what (the item, its round and its files), in which words, since when.
export type Asked = { key: string; line: string; at: number };

// How the press came: the second click of a double tap (`detail` 2 or more), or a key held down.
export type PressHow = { detail?: number | undefined; held?: boolean | undefined };

export function press(
  asked: Asked | null,
  key: string,
  line: string | null,
  how: PressHow,
  now: number,
): { go: boolean; asked: Asked | null } {
  if (line === null) return { go: true, asked: null };
  if (!asked || asked.key !== key || asked.line !== line) {
    return { go: false, asked: { key, line, at: now } };
  }
  const tooSoon = now - asked.at < ARM_GUARD_MS || (how.detail ?? 0) > 1 || !!how.held;
  return tooSoon ? { go: false, asked } : { go: true, asked: null };
}
