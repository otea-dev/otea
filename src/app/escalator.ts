import type { DatabaseSync } from 'node:sqlite';
import { selectRoles } from '../store/assistant.ts';
import { findProfile, hasActedOnItems } from '../store/queries.ts';

// Who an escalation came from, and whether Otea has any reason to take that name for one of this
// project's agents. `otea escalate --as <name>` from any process registers the name on first use, so
// a name alone proves nothing: the words of one nobody launched are shown apart and marked, and wait
// for no one (D-1595a2).

// How an escalation is kept: who said it and what, the words quoted as data.
export const escalationText = (agent: string, words: string): string => `${agent} says: «${words}»`;

// Who said it and what, back from what is kept.
export function parseEscalation(kept: string): { by: string; text: string } {
  const match = /^(\S+) says: «([\s\S]*)»$/.exec(kept);
  return match ? { by: match[1] ?? '', text: match[2] ?? '' } : { by: '', text: kept };
}

// Whether Otea knows the name as one of the project's agents: it has declared a profile (every
// worker does before it takes work, and `otea connect` presets one), holds a role (the assistant,
// the refiner), or has written on an item (created, took, moved, noted). A name seen only through
// `otea escalate` is none of these: nobody launched it, as far as Otea can tell. This is the one
// reading of «known» for what an agent says unprompted; the review notices' «unverified» (an agent
// that is neither the assistant nor the one that delivered the item) says the same thing about a
// name Otea cannot vouch for.
export function agentKnown(db: DatabaseSync, name: string): boolean {
  if (name === '') return false;
  return (
    selectRoles(db).has(name) || findProfile(db, name) !== undefined || hasActedOnItems(db, name)
  );
}

// The verdict is read once, when the escalation is said, and kept with it (assistant_signals.
// unverified): a name that declares a profile or writes on an item afterwards does not promote
// what it said before into a count, a push or a wake.
