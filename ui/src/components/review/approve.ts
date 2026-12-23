import { rv } from './words.ts';

// Aprobar is never off for what was not seen. A press with files not seen, items flagged or notes
// not sent says so beside the button, and a second, deliberate press approves anyway.

// How long after the line is said a press is too soon to be the person's answer to it.
export const ARM_GUARD_MS = 400;

export type Left = {
  // Files of the round not seen, and how many the round has.
  unseen: number;
  total: number;
  // Items marked «needs a change».
  flagged: number;
  // Notes left in this review that have not gone with a send-back.
  notes: number;
  // Questions written and not sent: no send-back takes them.
  questions?: number;
  // Verdicts given on this device that have not reached the computer.
  verdicts?: number;
  // Otea does not know yet what is left to see.
  unread?: boolean;
};

// What was not done, in the person's words, each part a sentence: null when there is nothing to
// say. The one wording of the warning, the desk's and the phone's.
export function leftLine(left: Left): string | null {
  const parts: string[] = [];
  if (left.unread) parts.push(rv('left.unread'));
  else if (left.unseen > 0)
    parts.push(rv('left.unseen', { count: left.total, n: left.unseen, total: left.total }));
  if (left.flagged > 0 && left.notes > 0)
    parts.push(
      rv('left.both', {
        flagged: left.flagged,
        notes: rv('left.notesCount', { count: left.notes }),
      }),
    );
  else if (left.flagged > 0) parts.push(rv('left.flagged', { count: left.flagged }));
  else if (left.notes > 0) parts.push(rv('left.notes', { count: left.notes }));
  if (left.questions) parts.push(rv('left.questions', { count: left.questions }));
  if (left.verdicts) parts.push(rv('left.verdicts', { count: left.verdicts }));
  return parts.length > 0 ? parts.map((part) => `${part}.`).join(' ') : null;
}

// The whole of what is said beside Aprobar: what was not done, what the page asks of its own (a
// step's requirements, which says itself how to go on), and how to approve anyway.
export function askLine(left: Left, ask: string | undefined, action: string): string | null {
  const own = leftLine(left);
  if (ask) return own ? `${own} ${ask}` : ask;
  return own ? `${own} ${rv('ask.again', { action })}` : null;
}

export type Asked = { left: Left; ask: string | undefined; at: number };

// How the press came: the second click of a double-click (`detail` 2 or more), or a key held down
// (each repeat clicks the button). Neither is a second, deliberate press.
export type PressHow = { detail?: number; held?: boolean };

export const tooSoon = (at: number, how: PressHow, now: number): boolean =>
  now - at < ARM_GUARD_MS || (how.detail ?? 0) > 1 || !!how.held;

const worse = (now: Left, then: Left): boolean =>
  now.unseen > then.unseen ||
  now.flagged > then.flagged ||
  now.notes > then.notes ||
  (now.questions ?? 0) > (then.questions ?? 0) ||
  (now.verdicts ?? 0) > (then.verdicts ?? 0);

// What a press on Aprobar does: 'ask' says the line (the first press, or something more is left
// than was said), 'wait' ignores a press that is no answer to it, 'go' approves.
export function judgePress(
  asked: Asked | null,
  left: Left,
  ask: string | undefined,
  how: PressHow,
  now: number,
): 'ask' | 'wait' | 'go' {
  if (!ask && leftLine(left) === null) return how.held ? 'wait' : 'go';
  if (!asked || asked.ask !== ask || worse(left, asked.left)) return 'ask';
  return tooSoon(asked.at, how, now) ? 'wait' : 'go';
}
