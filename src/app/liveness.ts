import type { DatabaseSync } from 'node:sqlite';
import { assistantStatus } from './assistant.ts';
import type { Context } from './context.ts';
import { type Clock, systemClock } from './items.ts';
import { pendingStamp } from './pending.ts';
import { type AgentPresence, listAgents, presenceSignatureOf, processAlive } from './presence.ts';
import { reviewStamp } from './review-due.ts';
import { sortingOf } from './sorting.ts';
import { agentsFull } from './wake-hearing.ts';

// What flips with no write: a process that ended (an assistant killed with its session leaves
// nothing behind) and a window that ran out (the assistant's held 30 minutes, an agent quiet past
// the listening window). The server looks at it on a timer while a desk is open and tells the desk
// when it differs, so «conectado» never outlives the process it was true of. `agents`: already
// read by the caller, which reads them once per look.
export function livenessSignature(
  db: DatabaseSync,
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
  agents: readonly AgentPresence[] = listAgents(db, now, processes),
): string {
  const states = agents
    .map(({ name, status, sessionEnded, ended, quietSince }) => [
      name,
      status,
      sessionEnded,
      ended,
      quietSince !== null,
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const assistant = assistantStatus(db, now, processes, agents);
  return JSON.stringify([states, assistant ? [assistant.name, assistant.state] : null]);
}

// Everything an open desk shows that time alone moves, in one string: the liveness above and what
// waits for the person (`pendingStamp`: a board nobody works once its minutes passed, a lease that
// ran out, an escalation that waited long enough). The server looks at it on a timer while a desk is
// open and sends a change when it differs, so the desk's count and the CLI's never disagree for
// longer than the look (docs/internal/shown-facts.md, fact 41).
export function clockSignature(ctx: Context, now: Clock = systemClock): string {
  // The older conversation's sorting line moves with time alone too (a taken batch not answered is
  // held only so long): it is the topics' list that reads it, and no count of the person's.
  // The maximum of agents frees up with time too (an agent between two items is no longer counted).
  return `${livenessSignature(ctx.db, now)}${pendingStamp(ctx, now)}|${agentsFull(ctx, now) ? 'full' : ''}|${reviewStamp(ctx.db, now)}|${sortingOf(ctx, now, processAlive, false) ?? ''}`;
}

// What a desk's stream compares between two changes: who is there and what each is doing (the
// presence), and what time alone moved (the liveness). The agents are read once.
export function deskSignature(db: DatabaseSync): string {
  const agents = listAgents(db);
  return `${presenceSignatureOf(agents)}${livenessSignature(db, systemClock, processAlive, agents)}`;
}
