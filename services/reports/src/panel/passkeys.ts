// Getting in: registering a passkey (with a setup code, or from a session that has just checked
// one), signing in, checking again, listing and removing. A challenge counts once, for what it was
// asked and by who asked it, and nothing is written before the signature over it holds.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { accessCodeHash } from '../access-code.ts';
import { answer, Refusal } from '../answer.ts';
import type { Database } from '../env.ts';
import {
  type Asked,
  challengeOf,
  fromBase64Url,
  type Keeper,
  newChallenge,
  once,
  toBase64Url,
} from './challenges.ts';
import { CHECK_MS, endSession, NO_COOKIE, newSession, type Session } from './sessions.ts';

// Where the passkeys are good for: the panel's host, and the address the browser says it is on.
export interface Party {
  id: string;
  origin: string;
}

export interface Doing extends Keeper {
  party: Party;
}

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

const signedIn = (cookie: string) => answer(200, { ok: true }, { 'set-cookie': cookie });

const passkeys = async (db: Database) =>
  (await db.prepare('SELECT * FROM passkeys ORDER BY created_at').all<Passkey>()).results;

async function registration(doing: Doing, asked: Asked) {
  const known = await passkeys(doing.db);
  const options = await generateRegistrationOptions({
    rpName: 'Otea',
    rpID: doing.party.id,
    userName: 'Panel de Otea',
    userID: new TextEncoder().encode('owner'),
    challenge: await newChallenge(doing, asked),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: known.map(({ id }) => ({ id })),
  });
  return answer(200, options);
}

// The passkey a signed registration makes, not written yet.
async function registered(doing: Doing, body: Body, asked: Asked) {
  const challenge = await challengeOf(doing, body.credential, asked);
  const verified = await verifyRegistrationResponse({
    response: body.credential as Credential,
    expectedChallenge: challenge.text,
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
    challenge,
    id,
    values: [id, toBase64Url(publicKey), counter, name || 'Passkey', doing.now()],
  };
}

const INSERT =
  'INSERT INTO passkeys (id, public_key, counter, name, created_at, last_used_at) ' +
  'SELECT ?, ?, ?, ?, ?, NULL WHERE ';

export async function setupOptions(doing: Doing, body: Body) {
  const hash = await accessCodeHash(body.code);
  const live =
    hash &&
    (await doing.db
      .prepare('SELECT one FROM access_code WHERE code_hash = ? AND expires_at > ?')
      .bind(hash, doing.now())
      .first());
  if (!live) throw new Refusal(401, 'code_refused');
  return registration(doing, { purpose: 'setup', bound: hash });
}

export async function setup(doing: Doing, body: Body) {
  const hash = await accessCodeHash(body.code);
  if (!hash) throw new Refusal(401, 'code_refused');
  const { challenge, id, values } = await registered(doing, body, {
    purpose: 'setup',
    bound: hash,
  });
  const session = await newSession(id, doing.now());
  const live = {
    where: 'EXISTS (SELECT 1 FROM access_code WHERE code_hash = ? AND expires_at > ?)',
    values: [hash, doing.now()],
  };
  // The passkey and its session are written only while the code is live, and the code goes with
  // them: of two registrations at once, the second finds no code.
  const { used } = await once(doing, challenge, live, (mine) => [
    doing.db.prepare(`${INSERT}${mine.where}`).bind(...values, ...mine.values),
    ...session.statements(doing.db, mine),
    doing.db
      .prepare(`DELETE FROM access_code WHERE code_hash = ? AND ${mine.where}`)
      .bind(hash, ...mine.values),
  ]);
  if (!used) throw new Refusal(401, 'code_refused');
  return signedIn(session.cookie);
}

// No list of passkeys: the device offers its own, and nobody learns which there are.
async function assertion(doing: Doing, asked: Asked) {
  const options = await generateAuthenticationOptions({
    rpID: doing.party.id,
    challenge: await newChallenge(doing, asked),
    userVerification: 'required',
  });
  return answer(200, options);
}

// The passkey that signed the challenge, and its counter as it is now.
async function asserted(doing: Doing, body: Body, asked: Asked) {
  const challenge = await challengeOf(doing, body.credential, asked);
  const { id } = body.credential as { id?: unknown };
  const passkey =
    typeof id === 'string'
      ? await doing.db.prepare('SELECT * FROM passkeys WHERE id = ?').bind(id).first<Passkey>()
      : null;
  if (!passkey) throw new Refusal(401, 'verification_failed');
  const verified = await verifyAuthenticationResponse({
    response: body.credential as Assertion,
    expectedChallenge: challenge.text,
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
  return { challenge, passkey: passkey.id, counter: verified.authenticationInfo.newCounter };
}

const moved = 'UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ? AND ';

export const signInOptions = (doing: Doing) => assertion(doing, { purpose: 'sign-in', bound: '' });

export async function signIn(doing: Doing, body: Body) {
  const got = await asserted(doing, body, { purpose: 'sign-in', bound: '' });
  const session = await newSession(got.passkey, doing.now());
  const always = { where: 'true', values: [] };
  const { used } = await once(doing, got.challenge, always, (mine) => [
    doing.db
      .prepare(`${moved}${mine.where}`)
      .bind(got.counter, doing.now(), got.passkey, ...mine.values),
    ...session.statements(doing.db, mine),
  ]);
  if (!used) throw new Refusal(401, 'bad_challenge');
  return signedIn(session.cookie);
}

export async function signOut(request: Request, db: Database) {
  await endSession(request, db);
  return signedIn(NO_COOKIE);
}

export const checkOptions = (doing: Doing, session: Session) =>
  assertion(doing, { purpose: 'check', bound: session.hash });

export async function check(doing: Doing, session: Session, body: Body) {
  const got = await asserted(doing, body, { purpose: 'check', bound: session.hash });
  const always = { where: 'true', values: [] };
  const { used } = await once(doing, got.challenge, always, (mine) => [
    doing.db
      .prepare(`${moved}${mine.where}`)
      .bind(got.counter, doing.now(), got.passkey, ...mine.values),
    doing.db
      .prepare(`UPDATE sessions SET checked_at = ? WHERE hash = ? AND ${mine.where}`)
      .bind(doing.now(), session.hash, ...mine.values),
  ]);
  if (!used) throw new Refusal(401, 'bad_challenge');
  return answer(200, { ok: true });
}

function assertChecked({ now }: Doing, session: Session) {
  if (now() - session.checkedAt > CHECK_MS) throw new Refusal(403, 'check_required');
}

export async function addOptions(doing: Doing, session: Session) {
  assertChecked(doing, session);
  return registration(doing, { purpose: 'add', bound: session.hash });
}

export async function add(doing: Doing, session: Session, body: Body) {
  assertChecked(doing, session);
  const { challenge, values } = await registered(doing, body, {
    purpose: 'add',
    bound: session.hash,
  });
  // Only while the session is still there: ending it, or removing its passkey, while this was on
  // its way adds nothing.
  const open = {
    where: 'EXISTS (SELECT 1 FROM sessions WHERE hash = ? AND expires_at > ?)',
    values: [session.hash, doing.now()],
  };
  const { used } = await once(doing, challenge, open, (mine) => [
    doing.db
      .prepare(`${INSERT}${mine.where} AND ${open.where}`)
      .bind(...values, ...mine.values, ...open.values),
  ]);
  if (!used) {
    const there = await doing.db
      .prepare(`SELECT 1 AS one WHERE ${open.where}`)
      .bind(...open.values)
      .first();
    throw new Refusal(401, there ? 'bad_challenge' : 'signed_out');
  }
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
