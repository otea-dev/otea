// The one vocabulary for what an agent is doing now, worked out once by the server (listAgents) and
// sent as `status` with every agent of /api/agents. Every part of the desk (the pill, its menu, the
// item sheet, the reassign menu, the board's drafters) reads it from there and derives none of its
// own. The desk says it in Spanish (agent.status.* in the UI strings); the keys are the contract.
// The command line and MCP get it as the same field of that JSON (otea whoami picks names by its own
// rule, for names, and says no status).
//
//   working    holds an item it works on, on a live lease: nothing else makes it work
//   listening  waits in otea wait: what the person does on the desk reaches it
//   connected  heard (an MCP server open, a recent call) but not waiting: it hears nothing. An
//              agent that only called Otea (a profile, a next that took nothing, the command that
//              handed its work off) holds nothing: it is connected, between two items
//   silent     holds a live lease, gave no sign for a while, and nothing says its session ended
//   away       not connected
//
// An agent whose open question waits for the person (otea ask) is not working, whatever it holds:
// it waits for the answer, and reads as listening or connected like any agent between two steps; and
// when it has not been heard for a while (past the listening window) it is still not working: its
// session is there and connected, or it is silent, never at work.
// How long an agent counts as listening or connected after its last beat or otea command. The server
// works the statuses out by it; the desk grants a holder the same moment to pick up an answer.
export const LISTEN_WINDOW_MS = 150_000;

export const AGENT_STATUSES = ['working', 'listening', 'connected', 'silent', 'away'] as const;

export type AgentStatus = (typeof AGENT_STATUSES)[number];

// How long an agent holding an item on a live lease may go with no sign before the desk says «sin
// señal»: half a default lease, the point where any call of it renews the lease (renewLeases). A
// step of its own (a rebase, a test run, screenshots) makes no otea call, and the lease is the
// promise it works; «sin señal» is for the one that stopped, which the lease running out turns into
// a stuck item.
export const SILENT_AFTER_MS = 7.5 * 60_000;

export type StatusFacts = {
  live: boolean;
  // How many items it holds on a live lease.
  holding: number;
  waiting: boolean;
  // A question of its own waits for the person to answer.
  asking: boolean;
  sessionEnded: boolean;
  // How long since it last gave a sign (a call, a beat), when known.
  quietMs?: number;
  // The session it runs under (its harness, its MCP server) runs now and gave a sign within
  // THERE_FOR_MS: a long step of its own makes no otea call, and a process that runs is the sign
  // that it is at it. «silent» is for the one whose session is gone or that went quiet for long.
  there?: boolean;
  // It told that a step of its own goes on (otea heartbeat --doing) and the time it gave has not
  // run out: the agent's word, standing for as long as it said, with no session found by Otea.
  // Never past the end of its session.
  noticed?: boolean;
};

// How long a running session counts as there with no sign from it: a long step (a test run, a
// build, a review of many files) may go this long without an otea call, past it a process that still
// runs may be hung, or its id another process's (the harness id counts only while noted lately).
export const THERE_FOR_MS = 35 * 60_000;

// How long a holder the board calls «working» may give no sign before the board says how long it has
// been (the one look every surface shares: the item's row and page, `show`, `pending`, the agents
// menu): two listening windows, which a worker that follows the guide never reaches. It is no stuck
// item and adds to no count: coding for 15 minutes with no command is normal. Otea knows a session
// runs (its parent's process, for a subagent), never that the agent works.
export const QUIET_AFTER_MS = 2 * LISTEN_WINDOW_MS;

// Whether a holder reads as working on what is known of its session alone: no word of its own on
// the step (otea heartbeat --doing, which stays as it is) and no sign for QUIET_AFTER_MS.
export function isQuiet(f: { status: AgentStatus; noticed?: boolean; quietMs?: number }): boolean {
  return f.status === 'working' && f.noticed !== true && (f.quietMs ?? 0) >= QUIET_AFTER_MS;
}

export function agentStatus(f: StatusFacts): AgentStatus {
  if (!f.live) {
    if (f.holding === 0 || f.sessionEnded) return 'away';
    const quiet = f.quietMs === undefined || f.quietMs >= SILENT_AFTER_MS;
    // Waiting for the person's answer is no work, heard or not: its session is there, or it only
    // just asked (connected); one gone quiet with nothing saying it is there is «sin señal».
    if (f.asking) return f.there === true || !quiet ? 'connected' : 'silent';
    if (f.there === true || f.noticed === true) return 'working';
    return quiet ? 'silent' : 'working';
  }
  const idle = f.waiting ? 'listening' : 'connected';
  if (f.asking) return idle;
  return f.holding > 0 ? 'working' : idle;
}

// Whether an item waits for an agent that nobody brings (the desk's «nadie está escuchando», and the
// notification that says it): on the agent turn, not set aside for later, no agent waiting in otea
// wait, and no agent at work on it (its live lease's holder is not working). The one rule the desk
// and the server share.
export function itemUnheard(f: {
  turn: string;
  setAside: boolean;
  anyoneWaits: boolean;
  holderWorking: boolean;
}): boolean {
  return f.turn === 'agent' && !f.setAside && !f.anyoneWaits && !f.holderWorking;
}
