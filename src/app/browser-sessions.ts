// The browsers signed in on this computer. Each holds a session of its own in its cookie, never the
// home's key: it ends after a month unused, and the person can close it. Only a hash of its secret
// is kept (machine.db), so reading that file signs nobody in.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SignInUse } from '../core/sign-in-agents.ts';
import {
  type BrowserSessionRow,
  deleteBrowserSession,
  insertBrowserSession,
  keptPreference,
  selectBrowserSession,
  selectBrowserSessions,
  selectPreference,
  updateBrowserTimes,
  upsertPreference,
} from '../store/machine.ts';

// `app`: the desktop app, one for each build installed. `command`: an `otea` command, which closes
// its own when it is done.
export type Browser = 'app' | 'command' | 'chrome' | 'edge' | 'firefox' | 'safari' | 'other';
export type Os = 'windows' | 'mac' | 'linux' | 'other';

export type BrowserSession = {
  id: string;
  browser: Browser;
  os: Os;
  createdAt: string;
  lastSeenAt: string;
};

export const SESSION_IDLE_MS = 30 * 24 * 3_600_000;
// A command needs its session for the request it makes, however long it is used.
export const COMMAND_SESSION_MS = 10 * 60_000;
// How long after the first run of this version a cookie that holds the home's key still signs in,
// so the upgrade signs nobody out.
export const KEY_COOKIE_MS = SESSION_IDLE_MS;
// How often the last use is written.
const SEEN_EVERY_MS = 3_600_000;
// A clock that reads earlier than this is wrong, and nothing is rewritten from it.
const EARLIEST_CLOCK = Date.parse('2026-12-01T00:00:00.000Z');

// A time written while the clock was ahead: it is brought back to now, so it extends nothing.
const ahead = (stored: string, now: number) => now >= EARLIEST_CLOCK && Date.parse(stored) > now;

// Whether what holds the home's key itself still signs in: for a month from the first run of this
// version, unless the person closed the others meanwhile.
export function keyWindowOpen(db: DatabaseSync, now: number): boolean {
  if (selectPreference(db, 'key_window_closed') !== undefined) return false;
  const at = new Date(now).toISOString();
  let since = keptPreference(db, 'key_cookie_since', at);
  if (ahead(since, now)) {
    upsertPreference(db, 'key_cookie_since', at);
    since = at;
  }
  if (now < Date.parse(since) + KEY_COOKIE_MS) return true;
  // Seen over once, it stays over: a clock set back does not begin the month again. The cost: a
  // clock that is ahead for a while ends it early, and `otea open` is the way back in.
  closeKeyWindow(db);
  return false;
}

export function closeKeyWindow(db: DatabaseSync): void {
  upsertPreference(db, 'key_window_closed', '1');
}

// A new key is how the person signs every browser out at once (docs/security.md): the sessions
// opened while the home had another one end. True when the key is another than the last time.
export function endSessionsOfAnotherKey(db: DatabaseSync, key: string): boolean {
  const mark = createHmac('sha256', key).update('otea-sessions').digest('hex');
  if (keptPreference(db, 'sessions_of_key', mark) === mark) return false;
  for (const { id } of selectBrowserSessions(db)) deleteBrowserSession(db, id);
  upsertPreference(db, 'sessions_of_key', mark);
  return true;
}

// What a browser says it is, as far as the list needs it.
export function describeBrowser(userAgent: string): { browser: Browser; os: Os } {
  const browser: Browser = /\bEdg(e|A|iOS)?\//.test(userAgent)
    ? 'edge'
    : /\b(Firefox|FxiOS)\//.test(userAgent)
      ? 'firefox'
      : /\b(Chrome|Chromium|CriOS)\//.test(userAgent)
        ? 'chrome'
        : /\bSafari\//.test(userAgent)
          ? 'safari'
          : 'other';
  // The desktop app names the system as Node does (win32, darwin, linux).
  const os: Os = /Windows|win32/.test(userAgent)
    ? 'windows'
    : /Mac OS X|Macintosh|darwin/.test(userAgent)
      ? 'mac'
      : /Linux|X11/i.test(userAgent)
        ? 'linux'
        : 'other';
  return { browser, os };
}

const hashOf = (secret: string) => createHash('sha256').update(secret).digest();

const toSession = (row: BrowserSessionRow): BrowserSession => ({
  id: row.id,
  browser: row.browser as Browser,
  os: row.os as Os,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
});

// A clock that went back leaves the last use in the future: that is no month unused.
const ended = (row: BrowserSessionRow, now: number) =>
  row.browser === 'command'
    ? now - Date.parse(row.created_at) > COMMAND_SESSION_MS
    : now - Date.parse(row.last_seen_at) > SESSION_IDLE_MS;

// The row as it counts now, with any time the clock left ahead written back to now.
function counted(db: DatabaseSync, row: BrowserSessionRow, now: number): BrowserSessionRow {
  if (!ahead(row.created_at, now) && !ahead(row.last_seen_at, now)) return row;
  const at = new Date(now).toISOString();
  const next = {
    ...row,
    created_at: ahead(row.created_at, now) ? at : row.created_at,
    last_seen_at: ahead(row.last_seen_at, now) ? at : row.last_seen_at,
  };
  updateBrowserTimes(db, row.id, next.created_at, next.last_seen_at);
  return next;
}

// Opens a session and hands back its cookie's value, the only time it exists outside the browser.
// `use` comes with a sign-in link one of Otea's own programs made, never from what the caller says
// of itself. Each build of the desktop app has one session: its new one takes its earlier one's place.
export function openSession(
  db: DatabaseSync,
  userAgent: string,
  now: number,
  use: SignInUse = { as: 'browser' },
): { session: BrowserSession; cookie: string } {
  const described = describeBrowser(userAgent);
  const browser: Browser = use.as === 'browser' ? described.browser : use.as;
  const instance = use.as === 'app' ? use.instance : null;
  for (const old of selectBrowserSessions(db)) {
    const gone =
      now - Date.parse(old.last_seen_at) > 2 * SESSION_IDLE_MS ||
      (old.browser === 'command' && ended(old, now));
    if (gone || (instance !== null && old.instance === instance)) deleteBrowserSession(db, old.id);
  }
  const id = `b${randomBytes(6).toString('hex')}`;
  const secret = randomBytes(32).toString('base64url');
  const at = new Date(now).toISOString();
  const row = {
    id,
    token_hash: hashOf(secret).toString('hex'),
    browser,
    os: described.os,
    instance,
    created_at: at,
    last_seen_at: at,
  };
  insertBrowserSession(db, row);
  return { session: toSession(row), cookie: `${id}.${secret}` };
}

function used(db: DatabaseSync, row: BrowserSessionRow, now: number): void {
  // Never backwards: a clock that is wrong for a while must not age what is in use.
  if (now - Date.parse(row.last_seen_at) >= SEEN_EVERY_MS) {
    updateBrowserTimes(db, row.id, row.created_at, new Date(now).toISOString());
  }
}

// The session a cookie opens, noted as used; undefined for one that was closed or ran out.
export function sessionOf(db: DatabaseSync, cookie: string, now: number): string | undefined {
  const [id = '', secret = ''] = cookie.split('.', 2);
  if (secret === '') return undefined;
  const row = selectBrowserSession(db, id);
  if (!row || !timingSafeEqual(hashOf(secret), Buffer.from(row.token_hash, 'hex')))
    return undefined;
  const current = counted(db, row, now);
  if (ended(current, now)) return undefined;
  used(db, current, now);
  return row.id;
}

// Whether a session that was signed in still is: what keeps its open streams, which are a use of it.
export function sessionLives(db: DatabaseSync, id: string, now: number): boolean {
  const row = selectBrowserSession(db, id);
  if (!row) return false;
  const current = counted(db, row, now);
  if (ended(current, now)) return false;
  used(db, current, now);
  return true;
}

// The browsers that are signed in, the last used first: every session that still opens something.
export function listSessions(db: DatabaseSync, now: number): BrowserSession[] {
  return selectBrowserSessions(db)
    .map((row) => counted(db, row, now))
    .filter((row) => !ended(row, now))
    .map(toSession);
}

// What is said of the desktop app's session, which the person does not close from here: it is on
// this computer, and would sign in again at once.
export const APP_STAYS_SIGNED_IN =
  'The desktop app on this computer stays signed in while it is in use here, or until 30 days unused';

export function closeSession(db: DatabaseSync, id: string): 'closed' | 'app' | 'none' {
  const row = selectBrowserSession(db, id);
  if (!row) return 'none';
  if (row.browser === 'app') return 'app';
  return deleteBrowserSession(db, id) ? 'closed' : 'none';
}

// Every session but `keep` and the desktop app's. Returns how many of them were still signed in.
export function closeOtherSessions(
  db: DatabaseSync,
  keep: string | undefined,
  now: number,
): number {
  let closed = 0;
  for (const row of selectBrowserSessions(db)) {
    if (row.id === keep || row.browser === 'app') continue;
    const lived = !ended(counted(db, row, now), now);
    if (deleteBrowserSession(db, row.id) && lived) closed++;
  }
  return closed;
}
