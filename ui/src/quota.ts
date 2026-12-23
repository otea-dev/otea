import type { AssistantLink, PlanWindow } from '../../src/core/assistant-link.ts';
import { clockOf } from './activity.ts';
import { language, t } from './i18n/i18n.ts';

// The person's plan as the page says it: which windows still count, which one to show, its pace
// and when little is left. Nothing here ever makes up a number: a window the harness did not give,
// or one that already renewed, is not there.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEK_MINUTES = 7 * 24 * 60;
// With this much left or less, a window reads as running out.
const LOW_LEFT = 10;

export type QuotaWindow = {
  minutes: number;
  // Whole percent.
  used: number;
  left: number;
  // Where an even spend would be now, in percent; null when it says no renewal.
  pace: number | null;
  resetsAt: string | null;
  low: boolean;
};

function windowOf(w: PlanWindow, now: number): QuotaWindow {
  const used = Math.min(100, Math.max(0, Math.round(w.percent)));
  const starts = w.resetsAt === null ? null : Date.parse(w.resetsAt) - w.minutes * MINUTE;
  const pace =
    starts === null
      ? null
      : Math.min(100, Math.max(0, Math.round(((now - starts) / (w.minutes * MINUTE)) * 100)));
  return {
    minutes: w.minutes,
    used,
    left: 100 - used,
    pace,
    resetsAt: w.resetsAt,
    low: 100 - used <= LOW_LEFT,
  };
}

// Every window that counts now, the longest first; none in the manual way or before one is known.
export function quotaWindows(link: AssistantLink | undefined, now: number): QuotaWindow[] {
  if (link?.mode !== 'direct') return [];
  return (link.plan?.windows ?? [])
    .filter((w) => w.resetsAt === null || Date.parse(w.resetsAt) > now)
    .map((w) => windowOf(w, now))
    .sort((a, b) => b.minutes - a.minutes);
}

// The one the line says: the most used up; the longest of two as used.
export function mostUsed(windows: readonly QuotaWindow[]): QuotaWindow | null {
  return windows.reduce<QuotaWindow | null>(
    (most, w) => (most === null || w.used > most.used ? w : most),
    null,
  );
}

export function windowName(minutes: number): string {
  if (minutes === WEEK_MINUTES) return t('link.quota.week');
  if (minutes % (24 * 60) === 0) return t('link.quota.days', { count: minutes / (24 * 60) });
  if (minutes % 60 === 0) return t('link.quota.hours', { count: minutes / 60 });
  return t('link.quota.minutes', { count: minutes });
}

export function quotaAria(w: QuotaWindow): string {
  return w.minutes === WEEK_MINUTES
    ? t('link.quota.ariaWeek', { used: w.used })
    : t('link.quota.aria', { name: windowName(w.minutes), used: w.used });
}

// «queda 8 % de la semana», beside the assistant's title on the phone.
export function quotaLeft(w: QuotaWindow): string {
  return w.minutes === WEEK_MINUTES
    ? t('link.quota.leftWeek', { left: w.left })
    : t('link.quota.leftOf', { left: w.left, name: windowName(w.minutes) });
}

// The hour today, the weekday within a week, the date further on.
function renewal(at: number, now: number): { kind: 'time' | 'day'; said: string } {
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / DAY);
  if (days === 0) return { kind: 'time', said: clockOf(at) };
  const shape: Intl.DateTimeFormatOptions =
    days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' };
  return { kind: 'day', said: new Intl.DateTimeFormat(language(), shape).format(at) };
}

// What a window's detail says under its line: how fast it goes and when it renews. How much is left
// is said beside its name.
export function renewalWords(w: QuotaWindow, now: number): string {
  if (w.resetsAt === null || w.pace === null) return '';
  const { kind, said } = renewal(Date.parse(w.resetsAt), now);
  if (w.low)
    return t(w.left === 0 ? 'link.quota.out' : 'link.quota.low', {
      when:
        kind === 'time'
          ? t('link.quota.until.time', { time: said })
          : t('link.quota.until.day', { day: said }),
    });
  const when =
    kind === 'time'
      ? t('link.quota.at.time', { time: said })
      : t('link.quota.at.day', { day: said });
  return t(w.used > w.pace ? 'link.quota.fast' : 'link.quota.calm', { when });
}

// A window's time under its line, in percent of it: where its days or its hours change, and what is
// written there. The days change at midnight, wherever in the day the window began.
export type QuotaMark = { at: number; text: string; now: boolean; edge?: 'start' | 'end' };
export type QuotaScale = { ticks: number[]; marks: QuotaMark[] };

// The words at the two ends need this much of the line (percent) before another one fits.
const EDGE = 24;
// A day with less of the line than this has no room for its letter.
const NARROW = 3;

function midnights(from: number, to: number): number[] {
  const out: number[] = [];
  const day = new Date(from);
  for (day.setHours(24, 0, 0, 0); day.getTime() < to; day.setDate(day.getDate() + 1))
    out.push(day.getTime());
  return out;
}

export function quotaScale(w: QuotaWindow, now: number): QuotaScale | null {
  if (w.resetsAt === null || w.pace === null) return null;
  const end = Date.parse(w.resetsAt);
  const start = end - w.minutes * MINUTE;
  const at = (ms: number) => ((ms - start) / (end - start)) * 100;
  const days = w.minutes / (24 * 60);

  if (days >= 2 && days <= 14) {
    const changes = midnights(start, end);
    const name = new Intl.DateTimeFormat(language(), { weekday: 'long' });
    const marks = [start, ...changes].flatMap((from, i): QuotaMark[] => {
      const to = changes[i] ?? end;
      const here = from <= now && now < to;
      if (at(to) - at(from) < NARROW && !here) return [];
      const text = name.format(from).slice(0, 1).toLowerCase();
      return [{ at: (at(from) + at(to)) / 2, text, now: here }];
    });
    return { ticks: changes.map(at), marks };
  }

  const long = days > 14;
  const date = new Intl.DateTimeFormat(language(), { day: 'numeric', month: 'short' });
  const said = (ms: number) => (long ? date.format(ms) : clockOf(ms));
  const hours = w.minutes / 60;
  const even = !long && Number.isInteger(hours) && hours <= 12;
  // When it renews always stands; now gives way to it, and the start to now.
  const nowFits = w.pace <= 100 - EDGE;
  return {
    ticks: even ? Array.from({ length: hours - 1 }, (_, i) => ((i + 1) / hours) * 100) : [],
    marks: [
      ...(w.pace >= EDGE ? [{ at: 0, text: said(start), now: false, edge: 'start' as const }] : []),
      ...(nowFits
        ? [{ at: w.pace, text: t(long ? 'link.quota.today' : 'link.quota.now'), now: true }]
        : []),
      { at: 100, text: said(end), now: false, edge: 'end' as const },
    ],
  };
}
