// Who may use the panel. Cloudflare Access stands in front of `/admin` and signs a token for each
// request it lets through; the Worker checks that token itself, so a request that reached it by
// any other way is refused. With any of the four settings missing there is no panel.

import { Refusal } from '../answer.ts';
import type { Env } from '../env.ts';
import type { Fetch } from '../github.ts';

export interface AccessConfig {
  team: string;
  audience: string;
  email: string;
  host: string;
}

export function accessConfig(env: Env): AccessConfig | undefined {
  const team = env.ACCESS_TEAM?.trim() ?? '';
  const audience = env.ACCESS_AUD?.trim() ?? '';
  const email = env.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const host = env.ADMIN_HOST?.trim().toLowerCase() ?? '';
  // The team goes into the address the keys are read from.
  if (!/^[a-z0-9-]{1,63}$/i.test(team) || !audience || !email || !host) return;
  return { team, audience, email, host };
}

type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
// Keys are read again after an hour, and when a token names one that is not held.
const FRESH_MS = 60 * 60_000;
// Old keys still serve while the new ones cannot be read, this long.
const STALE_MS = 24 * 60 * 60_000;
// The most the keys are asked for in a minute, whatever the tokens name. Several, not one: the
// page, its scripts and its fonts arrive at once on an instance that holds none yet.
const WINDOW_MS = 60_000;
const PER_WINDOW = 10;
const LEEWAY_S = 30;

const forbidden = () => new Refusal(403, 'forbidden');

function bytesOf(part: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw forbidden();
  const binary = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function objectOf(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(bytesOf(part)));
  if (typeof value !== 'object' || value === null) throw forbidden();
  return value as Record<string, unknown>;
}

interface Held {
  keys: Map<string, Key>;
  at: number;
  windowStart: number;
  asked: number;
}

export function accessCheck(certs: Fetch, now: () => number) {
  const teams = new Map<string, Held>();

  async function read(team: string): Promise<Map<string, Key>> {
    const response = await certs(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200) throw forbidden();
    const given = (await response.json()) as {
      keys?: { kid?: string; kty?: string; n?: string; e?: string }[];
    };
    const keys = new Map<string, Key>();
    for (const { kid, kty, n, e } of given.keys ?? []) {
      if (!kid || kty !== 'RSA' || !n || !e) continue;
      const jwk = { kty, n, e, alg: 'RS256', ext: true };
      keys.set(kid, await crypto.subtle.importKey('jwk', jwk, ALGORITHM, false, ['verify']));
    }
    return keys;
  }

  async function keyOf(team: string, kid: string): Promise<Key | undefined> {
    let held = teams.get(team);
    if (!held) {
      held = { keys: new Map(), at: Number.NEGATIVE_INFINITY, windowStart: now(), asked: 0 };
      teams.set(team, held);
    }
    const found = held.keys.get(kid);
    if (found && now() - held.at < FRESH_MS) return found;
    if (now() - held.windowStart >= WINDOW_MS) {
      held.windowStart = now();
      held.asked = 0;
    }
    if (held.asked < PER_WINDOW) {
      held.asked++;
      try {
        held.keys = await read(team);
        held.at = now();
      } catch {
        // What was held stays.
      }
    }
    return now() - held.at < STALE_MS ? held.keys.get(kid) : undefined;
  }

  // Throws unless the request carries a token of Access for this application and its owner.
  return async function check(request: Request, config: AccessConfig): Promise<void> {
    try {
      const token = request.headers.get('cf-access-jwt-assertion') ?? '';
      if (token.length > 8192) throw forbidden();
      const [head = '', body = '', signature = '', ...more] = token.split('.');
      if (more.length) throw forbidden();
      const { alg, kid } = objectOf(head);
      if (alg !== 'RS256' || typeof kid !== 'string') throw forbidden();
      const key = await keyOf(config.team, kid);
      if (!key) throw forbidden();
      const signed = new TextEncoder().encode(`${head}.${body}`);
      if (!(await crypto.subtle.verify(ALGORITHM.name, key, bytesOf(signature), signed))) {
        throw forbidden();
      }
      const { iss, aud, exp, nbf, email } = objectOf(body);
      const seconds = now() / 1000;
      const audiences = Array.isArray(aud) ? aud : [aud];
      if (
        iss !== `https://${config.team}.cloudflareaccess.com` ||
        !audiences.includes(config.audience) ||
        typeof exp !== 'number' ||
        !(exp > seconds) ||
        (nbf !== undefined && !(typeof nbf === 'number' && nbf <= seconds + LEEWAY_S)) ||
        typeof email !== 'string' ||
        email.toLowerCase() !== config.email
      ) {
        throw forbidden();
      }
    } catch {
      // Whatever was wrong with it, the answer is one and says nothing of the token.
      throw forbidden();
    }
  };
}
