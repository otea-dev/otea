import { pageBounds, type SplitKind } from '../../app/widths.ts';
import { t } from '../../i18n/i18n.ts';
import { clamp } from '../../motion/curves.ts';
import type { MoveKind } from './moves.ts';

// The detail's frame, pure: the divider's bounds and keys, the pen's path, the details' cut, the
// toast a move leaves and whether it offers Undo.

// The list keeps at least 340 px; the sheet at least 440, past the 9 px divider. A page keeps its own
// bounds (pageBounds); when they cross, the sheet lies over it and there is nothing to drag.
export function dividerBounds(room: number, kind: SplitKind = 'list'): [number, number] {
  if (kind === 'page') {
    const [lo, hi] = pageBounds(room);
    return [lo, Math.max(lo, hi)];
  }
  return [340, Math.max(340, room - 9 - 440)];
}

// What a key does on the divider: a new width, or easing home (forgetting the stored width).
export function dividerKey(
  key: string,
  shift: boolean,
  w: number,
  [lo, hi]: [number, number],
): { w: number } | 'home' | null {
  const step = shift ? 64 : 16;
  if (key === 'ArrowLeft') return { w: clamp(w - step, lo, hi) };
  if (key === 'ArrowRight') return { w: clamp(w + step, lo, hi) };
  if (key === 'Home') return { w: lo };
  if (key === 'End') return { w: hi };
  if (key === 'Enter') return 'home';
  return null;
}

// The pen: from the row's band end (x0, y0) across the divider to x = xs, a 9 px rounded turn, up or
// down to the headline (y1), into the sheet to xe. Level enough, an S instead.
export function penPath(o: { x0: number; y0: number; xs: number; xe: number; y1: number }): {
  d: string;
  len: number;
} {
  const { x0, y0, xs, xe, y1 } = o;
  const r = 9;
  const sg = y1 > y0 ? 1 : -1;
  const d =
    Math.abs(y1 - y0) < 2 * r + 2
      ? `M${x0} ${y0}H${xs - 20}C${xs} ${y0} ${xs} ${y1} ${xs + 20} ${y1}H${xe}`
      : `M${x0} ${y0}H${xs - r}Q${xs} ${y0} ${xs} ${y0 + sg * r}V${y1 - sg * r}Q${xs} ${y1} ${xs + r} ${y1}H${xe}`;
  return { d, len: Math.abs(xe - x0) + Math.abs(y1 - y0) };
}

// The pen runs only from a row the sheet leaves in view: one ending left of where the sheet begins.
// Where the item covers the list (a narrow window), there is nothing to reach across; a row
// scrolled or moved off the list's height (`y0` in it), or under a header pinned over its first
// `top` px, is nothing to point from.
export function penReaches(o: {
  x0: number;
  sheetLeft: number;
  y0: number;
  height: number;
  top?: number;
}): boolean {
  return o.x0 < o.sheetLeft && o.y0 >= (o.top ?? 0) && o.y0 <= o.height;
}

// Details shows five beside the headline, then "N more".
export const DETAILS_SHOWN = 5;
export const moreOf = (cells: number): number => Math.max(0, cells - DETAILS_SHOWN);

export const shortTitle = (title: string): string =>
  title.length > 45 ? `${title.slice(0, 44).trimEnd()}…` : title;

export const shortSaid = (text: string, max = 70): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};

// The words of the notice a person's own move leaves: one short line, with where the item goes. The
// notice already stands after the item's id (`toast({ id })`), so it says no title: the title is the
// screen reader's (`toast({ title })`). `_title` is the item's, kept so the callers read as before.
export function toastOf(
  kind: MoveKind | 'answer' | 'close' | 'deliver',
  _title: string,
  state: string,
  said?: string,
): string {
  switch (kind) {
    case 'approve':
      return t('sheet.toast.approved', { state });
    case 'own':
      return t('sheet.toast.done', { state });
    case 'deliver':
      return t('bi.toast.delivered', { state });
    case 'sendback':
      return t('sheet.toast.sentBack');
    case 'answer':
      // What was chosen or written, cut short (D-3cf576): the notice is the confirmation.
      return said
        ? t('sheet.toast.answeredWith', { said: shortSaid(said, 36) })
        : t('sheet.toast.answered');
    case 'discard':
      return t('sheet.toast.discarded');
    case 'close':
      return t('sheet.toast.closed', { state });
    default:
      return t('sheet.toast.moved', { state });
  }
}

// The toast after Retomar (back in the queue of its step) or Reasignar (left for an agent).
export function stuckToastOf(o: { title: string; state: string; agent?: string }): string {
  return o.agent
    ? t('sheet.toast.reassigned', { agent: o.agent })
    : t('sheet.toast.restarted', { state: o.state });
}

// The toast after Retomar on an item an agent set aside for later.
export function resumedToastOf(_title: string): string {
  return t('sheet.toast.resumed');
}

// The toast after Reabrir on a discarded item.
export function reopenedToastOf(_title: string): string {
  return t('sheet.toast.reopened');
}

// The item the sheet holds: the one asked for once the server has answered, null when it has no
// such item (the sheet then says so; it never keeps the item open before), else what it held, so a
// swap waits for the next item and a close shows what it showed until it is gone.
export function sheetItem<T>(
  last: T | null,
  want: string | null,
  item: T | null | undefined,
): T | null {
  return want != null && item !== undefined ? item : last;
}

// What the sheet shows: the new item form while it is open, and after Crear until the place asks
// for the created item, so the form swaps into it rather than closing first (mock:3990-3991).
export function intakeTarget(
  intakeOpen: boolean,
  want: string | null,
  created: string | null,
): 'intake' | string | null {
  if (intakeOpen) return 'intake';
  if (created && want !== created) return 'intake';
  return want;
}

// A move pressed from the reader once it closes: its button on the page, brought to the middle of
// the view first, so the reason box it opens under it is where you look, not where you scrolled to
// read the files.
export function pressInView(button: Pick<HTMLElement, 'scrollIntoView' | 'click'>): void {
  button.scrollIntoView({ block: 'center' });
  button.click();
}
