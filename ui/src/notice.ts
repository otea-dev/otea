import { clockOf } from './activity.ts';
import { t } from './i18n/i18n.ts';
import type { Item } from './types.ts';

const MINUTE = 60_000;

// A span of minutes the way a notice says it: 45 min, 1 h 30, 2 h.
function span(minutes: number): string {
  if (minutes < 60) return t('when.minutes', { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest >= 10 ? t('when.hoursMinutes', { hours, minutes: rest }) : t('when.hours', { hours });
}

// What the holder of an item said about its long step, as the server serves it (`item.notice`, only
// while its lease is live and the time it gave has not run out): its own words, since when, and for
// how long it said. Words as they came, never rewritten.
export function noticeOf(
  item: Pick<Item, 'notice'>,
): { doing: string; since: string; span: string } | null {
  const { notice } = item;
  if (!notice) return null;
  const minutes = Math.max(
    1,
    Math.round((Date.parse(notice.until) - Date.parse(notice.at)) / MINUTE),
  );
  return { doing: notice.doing, since: clockOf(Date.parse(notice.at)), span: span(minutes) };
}

// «prueba de combate, desde las 13:48 · dijo que tardaría 45 min».
export function noticeLine(item: Pick<Item, 'notice'>): string | null {
  const said = noticeOf(item);
  return said ? t('notice.line', { doing: said.doing, time: said.since, span: said.span }) : null;
}

// The short form a row has room for: «prueba de combate · desde las 13:48».
export function noticeShort(item: Pick<Item, 'notice'>): string | null {
  const said = noticeOf(item);
  return said ? t('notice.short', { doing: said.doing, time: said.since }) : null;
}

// What the server says of a holder that gave no sign for a few minutes though its session runs
// (`item.quiet`): «sin novedades hace 12 min · sesión abierta». Never while its holder announced the
// step (its own words say more), and never as stuck: it only says how long.
export function hushLine(item: Pick<Item, 'quiet' | 'notice'>, now: number): string | null {
  const { quiet } = item;
  if (!quiet || item.notice) return null;
  const minutes = Math.max(1, Math.floor((now - Date.parse(quiet.since)) / MINUTE));
  return t('quiet.line', { span: span(minutes), session: sessionWord(quiet.session) });
}

// The short form a row has room for: «sin novedades hace 12 min».
export function hushShort(item: Pick<Item, 'quiet' | 'notice'>, now: number): string | null {
  const { quiet } = item;
  if (!quiet || item.notice) return null;
  const minutes = Math.max(1, Math.floor((now - Date.parse(quiet.since)) / MINUTE));
  return t('quiet.short', { span: span(minutes) });
}

// «39 min · sesión abierta»: how long without news with what is known of the session.
export function withSession(
  time: string | null,
  session: 'open' | 'closed' | 'unknown' | undefined,
): string | null {
  return time === null ? null : `${time} · ${sessionWord(session)}`;
}

// What Otea knows of the session of an agent whose item went quiet, in few words and no more: it
// says nothing of whether the agent works (several share one session).
export function sessionWord(session: 'open' | 'closed' | 'unknown' | undefined): string {
  return t(`session.${session ?? 'unknown'}`);
}
