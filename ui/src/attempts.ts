// The Idempotency-Key of a send in flight or failed, kept on this device with what it carried: a
// reload before the answer, then sending it again, is the same write for the server, never a second
// one. What the person changes is another send (dropAttempt).

import { KEPT_MS } from './kept-files.ts';
import { draftStore, dropDraft, keepDraft, readDraft } from './views/detail/note-draft.ts';

type Attempt = { at: number; sig: string; key: string };

export const newSendKey = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

// What the page holds where the device keeps nothing.
const held = new Map<string, Attempt>();

const keyOf = (project: string | undefined, box: string) => `otea.attempt.${project ?? ''}.${box}`;

function keptAt(at: string): Attempt | undefined {
  try {
    const kept: unknown = JSON.parse(readDraft(draftStore(), at) || 'null');
    if (typeof kept !== 'object' || kept === null) return held.get(at);
    return kept as Attempt;
  } catch {
    return held.get(at);
  }
}

// The key to send `sig` under from this box: the one it was last sent with, else a new one.
export function attemptKey(
  project: string | undefined,
  box: string,
  sig: string,
  make: () => string = newSendKey,
): string {
  const at = keyOf(project, box);
  const was = keptAt(at);
  if (was && was.sig === sig && was.at > Date.now() - KEPT_MS) return was.key;
  const next = { at: Date.now(), sig, key: make() };
  held.set(at, next);
  keepDraft(draftStore(), at, JSON.stringify(next));
  return next.key;
}

export function dropAttempt(project: string | undefined, box: string): void {
  const at = keyOf(project, box);
  held.delete(at);
  dropDraft(draftStore(), at);
}
