// A session: a random token in a cookie the page's scripts cannot read, its hash in the database.
// It lasts 90 days from the last use, and the database is written at most once a day for that.

import type { Database, Statement } from '../env.ts';
import { sha256 } from '../invitation.ts';

export const SESSION_MS = 90 * 24 * 60 * 60_000;
export const SLIDE_AFTER_MS = 24 * 60 * 60_000;
export const CHECK_MS = 5 * 60_000;

const NAME = '__Host-otea-panel';

const cookie = (value: string, seconds: number) =>
  `${NAME}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;

export const NO_COOKIE = cookie('', 0);

const random = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const tokenOf = (request: Request) =>
  new RegExp(`(?:^|;)\\s*${NAME}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(
    request.headers.get('cookie') ?? '',
  )?.[1];

export interface Session {
  hash: string;
  passkey: string;
  checkedAt: number;
  // To send back, when the expiry has just moved on.
  cookie?: string;
}

export async function sessionOf(
  request: Request,
  db: Database,
  now: number,
): Promise<Session | undefined> {
  const token = tokenOf(request);
  if (!token) return undefined;
  const hash = await sha256(token);
  // Only while its passkey is still there.
  const found = await db
    .prepare(
      'SELECT s.passkey_id, s.slid_at, s.checked_at FROM sessions s ' +
        'JOIN passkeys p ON p.id = s.passkey_id WHERE s.hash = ? AND s.expires_at > ?',
    )
    .bind(hash, now)
    .first<{ passkey_id: string; slid_at: number; checked_at: number }>();
  if (!found) return undefined;
  const session: Session = { hash, passkey: found.passkey_id, checkedAt: found.checked_at };
  if (now - found.slid_at >= SLIDE_AFTER_MS) {
    await db
      .prepare('UPDATE sessions SET slid_at = ?, expires_at = ? WHERE hash = ?')
      .bind(now, now + SESSION_MS, hash)
      .run();
    session.cookie = cookie(token, SESSION_MS / 1000);
  }
  return session;
}

// A new session for a passkey that has just been checked: its cookie, and what writes it, in the
// transaction that marks the challenge used.
export async function newSession(passkey: string, now: number) {
  const token = random();
  const hash = await sha256(token);
  return {
    cookie: cookie(token, SESSION_MS / 1000),
    statements: (db: Database, only: { where: string; values: string[] }): Statement[] => [
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      db
        .prepare(
          'INSERT INTO sessions (hash, passkey_id, expires_at, slid_at, checked_at) ' +
            `SELECT ?, ?, ?, ?, ? WHERE ${only.where}`,
        )
        .bind(hash, passkey, now + SESSION_MS, now, now, ...only.values),
    ],
  };
}

export async function endSession(request: Request, db: Database): Promise<void> {
  const token = tokenOf(request);
  if (!token) return;
  await db
    .prepare('DELETE FROM sessions WHERE hash = ?')
    .bind(await sha256(token))
    .run();
}
