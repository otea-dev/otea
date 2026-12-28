// A challenge is not kept: it is 16 random bytes, when it expires, and a MAC over both, over what
// it is for and over who asked it. Asking for one writes nothing. Only an answer whose signature
// holds is written down, as used, in the transaction of what it brings about.

import { Refusal } from '../answer.ts';
import type { Database, Statement } from '../env.ts';

export const CHALLENGE_MS = 5 * 60_000;
// The fewest bytes CHALLENGE_KEY may have.
export const KEY_BYTES = 32;

const NONCE = 16;
// The nonce and the expiry, which the MAC of 32 bytes follows.
const HEAD = NONCE + 8;

export type Purpose = 'setup' | 'sign-in' | 'check' | 'add';

export interface Keeper {
  db: Database;
  now: () => number;
  // CHALLENGE_KEY.
  key: string;
}

// What was asked: `bound` is the session's hash, the setup code's hash, or nothing to sign in.
export interface Asked {
  purpose: Purpose;
  bound: string;
}

export interface Challenge {
  // As the browser was given it and signs it.
  text: string;
  // One name for its bytes, however they were written.
  id: string;
  expiresAt: number;
}

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

export const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const hmac = (key: string) =>
  crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );

// A list in JSON, so that where one part ends and the next begins cannot be moved.
const framed = ({ purpose, bound }: Asked, head: Uint8Array) =>
  new TextEncoder().encode(JSON.stringify([purpose, bound, toBase64Url(head)]));

export async function newChallenge({ now, key }: Keeper, asked: Asked) {
  const bytes = new Uint8Array(HEAD + 32);
  crypto.getRandomValues(bytes.subarray(0, NONCE));
  new DataView(bytes.buffer).setBigUint64(NONCE, BigInt(now() + CHALLENGE_MS));
  const mac = await crypto.subtle.sign(
    'HMAC',
    await hmac(key),
    framed(asked, bytes.subarray(0, HEAD)),
  );
  bytes.set(new Uint8Array(mac), HEAD);
  return bytes;
}

// The challenge a credential answers, if it is one of ours, for this and not expired. Whether it
// was already used is for `once`, after the signature.
export async function challengeOf(
  { now, key }: Keeper,
  credential: unknown,
  asked: Asked,
): Promise<Challenge> {
  let text: unknown;
  try {
    const { response } = credential as { response: { clientDataJSON: string } };
    text = JSON.parse(new TextDecoder().decode(fromBase64Url(response.clientDataJSON))).challenge;
  } catch {
    throw new Refusal(400, 'bad_request');
  }
  if (typeof text !== 'string' || text.length > 200) throw new Refusal(400, 'bad_request');
  const refused = new Refusal(401, 'bad_challenge');
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) throw refused;
  const bytes = fromBase64Url(text);
  if (bytes.length !== HEAD + 32) throw refused;
  const head = bytes.subarray(0, HEAD);
  const mac = bytes.subarray(HEAD);
  // `verify` compares in constant time.
  if (!(await crypto.subtle.verify('HMAC', await hmac(key), mac, framed(asked, head)))) {
    throw refused;
  }
  const expiresAt = Number(new DataView(bytes.buffer).getBigUint64(NONCE));
  if (expiresAt <= now()) throw refused;
  return { text, id: toBase64Url(mac), expiresAt };
}

// The condition of a statement that may run only for the request that marked the challenge used.
export interface Mine {
  where: string;
  values: string[];
}

export interface Condition {
  where: string;
  values: (string | number)[];
}

// Marks the challenge used and writes what it brings about, in one transaction: of two answers to
// one challenge, the second finds it used and each of its statements changes nothing. `only` is
// what must still hold for it to be used at all.
export async function once(
  { db, now }: Keeper,
  challenge: Challenge,
  only: Condition,
  writes: (mine: Mine) => Statement[],
) {
  const taker = crypto.randomUUID();
  const mine = {
    where: 'EXISTS (SELECT 1 FROM used_challenges WHERE id = ? AND taker = ?)',
    values: [challenge.id, taker],
  };
  const [, used, ...written] = await db.batch([
    db.prepare('DELETE FROM used_challenges WHERE expires_at <= ?').bind(now()),
    db
      .prepare(
        'INSERT INTO used_challenges (id, taker, expires_at) ' +
          `SELECT ?, ?, ? WHERE ${only.where} ON CONFLICT (id) DO NOTHING`,
      )
      .bind(challenge.id, taker, challenge.expiresAt, ...only.values),
    ...writes(mine),
  ]);
  return { used: used?.meta.changes === 1, written };
}
