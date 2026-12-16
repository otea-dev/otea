import { OteaError } from './errors.ts';
import type { Actor } from './item.ts';
import { timeText } from './time.ts';

export type Lease = { holder: string; expiresAt: string };

export const DEFAULT_LEASE_TTL_MS = 15 * 60_000;

// A notice of a long step (otea heartbeat --doing) says for how long it goes on: up to this, and in
// a few words. More is no step an agent can promise (it reports again before), and the words are
// shown as they come, never cut.
export const NOTICE_MAX_MS = 2 * 3_600_000;
export const NOTICE_WORDS_MAX = 80;

const DURATION_PATTERN = /^([1-9][0-9]*)(s|m|h)$/;

const UNIT_MS: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000 };

export function parseDuration(text: string): number | undefined {
  const match = DURATION_PATTERN.exec(text);
  if (!match?.[1] || !match[2]) return undefined;
  return Number(match[1]) * (UNIT_MS[match[2]] ?? 0);
}

// How long a wait may last: a duration, or a bare number of seconds (`600` is `600s`), which is
// what a person types first (P1-F6, P2-F5). A lease's ttl stays strict: a bare 15 there could be
// seconds or minutes.
export function parseWaitTimeout(text: string): number | undefined {
  return /^[1-9][0-9]*$/.test(text) ? Number(text) * 1000 : parseDuration(text);
}

export function leaseExpiry(at: string, ttlMs: number): string {
  return new Date(Date.parse(at) + ttlMs).toISOString();
}

// Expiry is lazy: an expired lease stays stored and simply reads as free.
export function activeLease(lease: Lease | null, at: string): Lease | null {
  return lease && Date.parse(lease.expiresAt) > Date.parse(at) ? lease : null;
}

export function heldText(id: string, lease: Lease): string {
  return `${id} is held by ${lease.holder} until ${timeText(lease.expiresAt)}`;
}

// Another agent holds it: wait for it, or, when that agent ended (a subagent gone with the lease
// still on), the person frees it on the desk.
export function leaseHeld(id: string, lease: Lease): OteaError {
  return new OteaError(
    'lease_held',
    `${heldText(id, lease)}; if ${lease.holder} has ended, ask the person to free it in Otea (Liberar)`,
  );
}

// Humans lead: only agents are bound by another actor's lease.
export function assertMayWrite(id: string, lease: Lease | null, actor: Actor): void {
  if (actor.kind === 'agent' && lease && lease.holder !== actor.name) throw leaseHeld(id, lease);
}
