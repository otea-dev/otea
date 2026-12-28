// Getting in: registering a passkey (with a setup code, or from a session that has just checked
// one), signing in, checking again, listing and removing. Every challenge is used once, for what
// it was asked and by who asked it.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { accessCodeHash } from '../access-code.ts';
import { answer, Refusal } from '../answer.ts';
import type { Database } from '../env.ts';
import { CHECK_MS, endSession, NO_COOKIE, type Session, startSession } from './sessions.ts';

export const CHALLENGE_MS = 5 * 60_000;

// Where the passkeys are good for: the panel's host, and the address the browser says it is on.
export interface Party {
  id: string;
  origin: string;
}

export interface Doing {
  db: Database;
  now: () => number;
  party: Party;
}

type Purpose = 'setup' | 'sign-in' | 'check' | 'add';

interface Passkey {
  id: string;
  public_key: string;
  counter: number;
  name: string;
  created_at: number;
  last_used_at: number | null;
}

type Body = Record<string, unknown>;
type Credential = Parameters<typeof verifyRegistrationResponse>[0]['response'];
type Assertion = Parameters<typeof verifyAuthenticationResponse>[0]['response'];

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const signedIn = (cookie: string) => answer(200, { ok: true }, { 'set-cookie': cookie });

const passkeys = async (db: Database) =>
  (await db.prepare('SELECT * FROM passkeys ORDER BY created_at').all<Passkey>()).results;

async function ask({ db, now }: Doing, challenge: string, purpose: Purpose, bound: string) {
  await db.prepare('DELETE FROM challenges WHERE expires_at <= ?').bind(now()).run();
  await db
    .prepare('INSERT INTO challenges (challenge, purpose, bound, expires_at) VALUES (?, ?, ?, ?)')
    .bind(challenge, purpose, bound, now() + CHALLENGE_MS)
    .run();
}

// The challenge a credential answers, taken out of the database: of two that answer it at once,
// one finds it.
async function answered(
  { db, now }: Doing,
  credential: unknown,
  purpose: Purpose,
  bound: string,
): Promise<string> {
  let challenge: unknown;
  try {
    const { response } = credential as { response: { clientDataJSON: string } };
    challenge = JSON.parse(
      new TextDecoder().decode(fromBase64Url(response.clientDataJSON)),
    ).challenge;
  } catch {
    throw new Refusal(400, 'bad_request');
  }
  if (typeof challenge !== 'string') throw new Refusal(400, 'bad_request');
  const taken = await db
    .prepare(
      'DELETE FROM challenges ' +
        'WHERE challenge = ? AND purpose = ? AND bound = ? AND expires_at > ?',
    )
    .bind(challenge, purpose, bound, now())
    .run();
  if (taken.meta.changes !== 1) throw new Refusal(401, 'bad_challenge');
  return challenge;
}

async function registration(doing: Doing, purpose: 'setup' | 'add', bound: string) {
  const known = await passkeys(doing.db);
  const options = await generateRegistrationOptions({
    rpName: 'Otea',
    rpID: doing.party.id,
    userName: 'Panel de Otea',
    userID: new TextEncoder().encode('owner'),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: known.map(({ id }) => ({ id })),
  });
  await ask(doing, options.challenge, purpose, bound);
  return answer(200, options);
}

async function registered(doing: Doing, body: Body, purpose: 'setup' | 'add', bound: string) {
  const challenge = await answered(doing, body.credential, purpose, bound);
  const verified = await verifyRegistrationResponse({
    response: body.credential as Credential,
    expectedChallenge: challenge,
    expectedOrigin: doing.party.origin,
    expectedRPID: doing.party.id,
    requireUserVerification: true,
  }).catch(() => undefined);
  if (!verified?.verified) throw new Refusal(401, 'verification_failed');
  const { id, publicKey, counter } = verified.registrationInfo.credential;
  const taken = await doing.db.prepare('SELECT id FROM passkeys WHERE id = ?').bind(id).first();
  if (taken) throw new Refusal(409, 'already_registered');
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
  return {
    id,
    values: [id, toBase64Url(publicKey), counter, name || 'Passkey', doing.now()],
  };
}

const INSERT = 'INSERT INTO passkeys (id, public_key, counter, name, created_at, last_used_at) ';

export async function setupOptions(doing: Doing, body: Body) {
  const hash = await accessCodeHash(body.code);
  const live =
    hash &&
    (await doing.db
      .prepare('SELECT one FROM access_code WHERE code_hash = ? AND expires_at > ?')
      .bind(hash, doing.now())
      .first());
  if (!live) throw new Refusal(401, 'code_refused');
  return registration(doing, 'setup', hash);
}

export async function setup(doing: Doing, body: Body) {
  const hash = await accessCodeHash(body.code);
  if (!hash) throw new Refusal(401, 'code_refused');
  const { id, values } = await registered(doing, body, 'setup', hash);
  // In one transaction: the passkey is written only while the code is live, and the code goes with
  // it. Of two registrations at once, the second finds no code.
  const [made] = await doing.db.batch([
    doing.db
      .prepare(
        `${INSERT} SELECT ?, ?, ?, ?, ?, NULL WHERE EXISTS ` +
          '(SELECT 1 FROM access_code WHERE code_hash = ? AND expires_at > ?)',
      )
      .bind(...values, hash, doing.now()),
    doing.db.prepare('DELETE FROM access_code WHERE code_hash = ?').bind(hash),
  ]);
  if (made?.meta.changes !== 1) throw new Refusal(401, 'code_refused');
  return signedIn(await startSession(doing.db, id, doing.now()));
}

// No list of passkeys: the device offers its own, and nobody learns which there are.
async function assertion(doing: Doing, purpose: 'sign-in' | 'check', bound: string) {
  const options = await generateAuthenticationOptions({
    rpID: doing.party.id,
    userVerification: 'required',
  });
  await ask(doing, options.challenge, purpose, bound);
  return answer(200, options);
}

// The passkey a signed challenge is of, with its counter moved on.
async function asserted(doing: Doing, body: Body, purpose: 'sign-in' | 'check', bound: string) {
  const challenge = await answered(doing, body.credential, purpose, bound);
  const { id } = body.credential as { id?: unknown };
  const passkey =
    typeof id === 'string'
      ? await doing.db.prepare('SELECT * FROM passkeys WHERE id = ?').bind(id).first<Passkey>()
      : null;
  if (!passkey) throw new Refusal(401, 'verification_failed');
  const verified = await verifyAuthenticationResponse({
    response: body.credential as Assertion,
    expectedChallenge: challenge,
    expectedOrigin: doing.party.origin,
    expectedRPID: doing.party.id,
    requireUserVerification: true,
    credential: {
      id: passkey.id,
      publicKey: fromBase64Url(passkey.public_key),
      counter: passkey.counter,
    },
  }).catch(() => undefined);
  if (!verified?.verified) throw new Refusal(401, 'verification_failed');
  await doing.db
    .prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?')
    .bind(verified.authenticationInfo.newCounter, doing.now(), passkey.id)
    .run();
  return passkey.id;
}

export const signInOptions = (doing: Doing) => assertion(doing, 'sign-in', '');

export async function signIn(doing: Doing, body: Body) {
  const passkey = await asserted(doing, body, 'sign-in', '');
  return signedIn(await startSession(doing.db, passkey, doing.now()));
}

export async function signOut(request: Request, db: Database) {
  await endSession(request, db);
  return signedIn(NO_COOKIE);
}

export const checkOptions = (doing: Doing, session: Session) =>
  assertion(doing, 'check', session.hash);

export async function check(doing: Doing, session: Session, body: Body) {
  await asserted(doing, body, 'check', session.hash);
  await doing.db
    .prepare('UPDATE sessions SET checked_at = ? WHERE hash = ?')
    .bind(doing.now(), session.hash)
    .run();
  return answer(200, { ok: true });
}

function assertChecked({ now }: Doing, session: Session) {
  if (now() - session.checkedAt > CHECK_MS) throw new Refusal(403, 'check_required');
}

export async function addOptions(doing: Doing, session: Session) {
  assertChecked(doing, session);
  return registration(doing, 'add', session.hash);
}

export async function add(doing: Doing, session: Session, body: Body) {
  assertChecked(doing, session);
  const { values } = await registered(doing, body, 'add', session.hash);
  await doing.db
    .prepare(`${INSERT} VALUES (?, ?, ?, ?, ?, NULL)`)
    .bind(...values)
    .run();
  return answer(200, { ok: true });
}

export async function list({ db }: Doing, session: Session) {
  return answer(200, {
    passkeys: (await passkeys(db)).map((each) => ({
      id: each.id,
      name: each.name,
      createdAt: each.created_at,
      lastUsedAt: each.last_used_at,
      current: each.id === session.passkey,
    })),
  });
}

export async function remove(doing: Doing, session: Session, body: Body) {
  assertChecked(doing, session);
  const { id } = body;
  if (typeof id !== 'string') throw new Refusal(400, 'bad_request');
  // Counted and removed in one statement, so two removals at once cannot take the last two. The
  // sessions it opened end with it.
  const [removed] = await doing.db.batch([
    doing.db
      .prepare('DELETE FROM passkeys WHERE id = ? AND (SELECT COUNT(*) FROM passkeys) > 1')
      .bind(id),
    doing.db
      .prepare(
        'DELETE FROM sessions WHERE passkey_id = ? ' +
          'AND NOT EXISTS (SELECT 1 FROM passkeys WHERE id = ?)',
      )
      .bind(id, id),
  ]);
  if (removed?.meta.changes !== 1) {
    const there = await doing.db.prepare('SELECT id FROM passkeys WHERE id = ?').bind(id).first();
    throw there ? new Refusal(409, 'last_passkey') : new Refusal(404, 'not_found');
  }
  return answer(200, { ok: true });
}
