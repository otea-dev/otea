import type { DatabaseSync } from 'node:sqlite';
import type { AgentRole, AssistantSignalKind } from '../core/assistant.ts';

// The assistant's rows: the role an agent declared (agents.role), the signals that wake it
// (assistant_signals) and the stretches a board has gone unheard (unheard_stretches).
//
// A signal or a stretch is *returned* by a wait (taken_at / told_at), and *acked* once the assistant
// acted: a command that acts, not one that only looks (ackReturned). Until then a later wait
// returns it again (app/assistant.ts), so a response lost with a killed wait is never lost.

// Gives an agent a role, or takes it back (null). The agent is noted as seen `at` when it was not
// known yet (otea connect --as names an agent before its first session).
export function saveRole(
  db: DatabaseSync,
  agent: string,
  role: AgentRole | null,
  at: string,
): void {
  const sql = `INSERT INTO agents (name, last_seen, role) VALUES (:agent, :at, :role)
    ON CONFLICT (name) DO UPDATE SET role = excluded.role`;
  db.prepare(sql).run({ agent, at, role });
}

// Forgets every process a name was heard through (its MCP server, its harness, its wait), so it is
// bound to no session: the next one that declares or waits under it is its first.
export function forgetSessions(db: DatabaseSync, agent: string): void {
  db.prepare(
    `UPDATE agents SET listening_at = NULL, listening_session = NULL, listening_harness = NULL,
      listening_harness_started = NULL, listening_waiter = NULL, waiting_at = NULL
      WHERE name = :agent`,
  ).run({ agent });
}

// The agent's program was ended by Otea: no session of its runs, so it is not connected, whatever it
// did a moment ago. Its next command, if another session takes the name, connects it anew.
export function disconnect(db: DatabaseSync, agent: string): void {
  forgetSessions(db, agent);
  db.prepare('UPDATE agents SET connected_at = NULL, acted_at = NULL WHERE name = ?').run(agent);
}

// The role each agent that has one declared.
export function selectRoles(db: DatabaseSync): Map<string, AgentRole> {
  const rows = db.prepare('SELECT name, role FROM agents WHERE role IS NOT NULL').all() as {
    name: string;
    role: AgentRole;
  }[];
  return new Map(rows.map(({ name, role }) => [name, role]));
}

export type SignalRecord = {
  id: number;
  kind: AssistantSignalKind;
  ref: string | null;
  text: string | null;
  at: string;
  // When a wait last returned it (null: none yet), and how many times it was returned.
  takenAt: string | null;
  deliveries: number;
  // An escalation from a name Otea could not vouch for when it was said (kept, never revised).
  unverified: boolean;
};

// An open `advised` signal is stored as acked in a time that never comes. An Otea that does not know
// the kind (0.42, which may share the database) reads an open row (`acked_at IS NULL`) as an
// escalation, and prunes only what was acked before a past time: to it this row is not there.
const OPEN_ADVICE = '9999';
const OPEN = `(acked_at IS NULL OR acked_at = '${OPEN_ADVICE}')`;

export function insertSignal(
  db: DatabaseSync,
  signal: {
    kind: AssistantSignalKind;
    ref?: string | undefined;
    text?: string | undefined;
    unverified?: boolean | undefined;
  },
  at: string,
): number {
  const sql = `INSERT INTO assistant_signals (kind, ref, text, at, unverified, acked_at)
    VALUES (:kind, :ref, :text, :at, :unverified, :acked)`;
  const result = db.prepare(sql).run({
    kind: signal.kind,
    ref: signal.ref ?? null,
    text: signal.text ?? null,
    at,
    unverified: signal.unverified ? 1 : 0,
    acked: signal.kind === 'advised' ? OPEN_ADVICE : null,
  });
  return Number(result.lastInsertRowid);
}

// The signals not acked yet, oldest first: new ones, and those a wait returned that the assistant
// has not acted on.
export function selectOpenSignals(db: DatabaseSync): SignalRecord[] {
  const sql = `SELECT id, kind, ref, text, at, taken_at AS takenAt, deliveries, unverified
    FROM assistant_signals WHERE ${OPEN} ORDER BY id`;
  return (
    db.prepare(sql).all() as (Omit<SignalRecord, 'unverified'> & { unverified: number })[]
  ).map((row) => ({ ...row, unverified: row.unverified === 1 }));
}

// What agents escalated that the assistant has not acted on yet, oldest first.
export type EscalationRecord = {
  id: number;
  ref: string | null;
  text: string;
  at: string;
  // How many waits returned it to the assistant.
  deliveries: number;
  // Whether Otea could vouch for the sender when it was said: kept with the escalation, so a name
  // that declares a profile later does not promote its earlier words.
  unverified: boolean;
};

export function selectOpenEscalations(db: DatabaseSync): EscalationRecord[] {
  const sql = `SELECT id, ref, COALESCE(text, '') AS text, at, deliveries, unverified
    FROM assistant_signals WHERE kind = 'escalation' AND acked_at IS NULL ORDER BY id`;
  return (
    db.prepare(sql).all() as (Omit<EscalationRecord, 'unverified'> & { unverified: number })[]
  ).map((row) => ({ ...row, unverified: row.unverified === 1 }));
}

// The person sets an escalation aside: it is done with, whether the assistant acted or not. True
// when it was open.
export function dismissEscalation(db: DatabaseSync, id: number, at: string): boolean {
  const sql = `UPDATE assistant_signals SET acked_at = :at
    WHERE id = :id AND kind = 'escalation' AND acked_at IS NULL`;
  return Number(db.prepare(sql).run({ id, at }).changes) === 1;
}

// The item landed or was dropped: what agents escalated about it is done with.
export function settleEscalationsAbout(db: DatabaseSync, ref: string, at: string): void {
  db.prepare(
    `UPDATE assistant_signals SET acked_at = :at
      WHERE kind = 'escalation' AND acked_at IS NULL AND lower(ref) = lower(:ref)`,
  ).run({ ref, at });
}

// Whether a signal of that number is an escalation, open or done with.
export function escalationExists(db: DatabaseSync, id: number): boolean {
  const sql = "SELECT 1 AS found FROM assistant_signals WHERE id = :id AND kind = 'escalation'";
  return db.prepare(sql).get({ id }) !== undefined;
}

// What was acked before `before` is no record anyone reads: it goes.
export function pruneAssistant(db: DatabaseSync, before: string): void {
  db.prepare('DELETE FROM assistant_signals WHERE acked_at IS NOT NULL AND acked_at < :before').run(
    {
      before,
    },
  );
  db.prepare('DELETE FROM unheard_stretches WHERE acked_at IS NOT NULL AND acked_at < :before').run(
    { before },
  );
}

export function countPendingSignals(db: DatabaseSync): number {
  // What waits for it: the words of a name nobody launched wait for no one, so they are no count.
  const sql = `SELECT COUNT(*) AS n FROM assistant_signals
    WHERE acked_at IS NULL AND NOT (kind = 'escalation' AND unverified = 1)`;
  return Number((db.prepare(sql).get() as { n: number }).n);
}

// Whether a notice of a review of the item was ever kept, open or done with.
export function hasReviewSignal(db: DatabaseSync, ref: string): boolean {
  const sql = `SELECT 1 AS found FROM assistant_signals
    WHERE kind = 'ready_for_review' AND ref = ?`;
  return db.prepare(sql).get(ref) !== undefined;
}

// What was advised on the item's earlier delivery is done with: the new one says its own.
export function settleAdviceAbout(db: DatabaseSync, ref: string, at: string): void {
  db.prepare(
    `UPDATE assistant_signals SET acked_at = :at
      WHERE kind = 'advised' AND ${OPEN} AND ref = :ref`,
  ).run({ ref, at });
}

// Advice the turn that was let go had acked is open again: nothing of that turn counts as told.
export function reopenAdvice(db: DatabaseSync, id: number): void {
  const sql = `UPDATE assistant_signals SET acked_at = '${OPEN_ADVICE}'
    WHERE id = ? AND kind = 'advised'`;
  db.prepare(sql).run(id);
}

// Returns the signal to one wait, atomically: only if nobody returned it since `was` (the taken_at
// the caller read), so two waits at once never both get it. True when this call took it.
export function takeSignal(db: DatabaseSync, id: number, was: string | null, at: string): boolean {
  const sql = `UPDATE assistant_signals SET taken_at = :at, deliveries = deliveries + 1
    WHERE id = :id AND ${OPEN} AND taken_at IS :was`;
  return Number(db.prepare(sql).run({ id, was, at }).changes) === 1;
}

// Puts a taken signal back as it was before (`was`): its turn was let go, so nothing was returned.
export function untakeSignal(db: DatabaseSync, id: number, was: string | null): void {
  const sql = `UPDATE assistant_signals SET taken_at = :was, deliveries = deliveries - 1
    WHERE id = :id AND ${OPEN} AND taken_at IS NOT :was`;
  db.prepare(sql).run({ id, was });
}

// A signal returned twice and still not acted on is let go: the assistant saw it.
export function dropSignal(db: DatabaseSync, id: number, at: string): void {
  db.prepare('UPDATE assistant_signals SET acked_at = :at WHERE id = :id').run({ id, at });
}

// The assistant acted: every nudge returned to it so far is acked, and of the escalations only
// those the act is about (`refs`, the items or notes it names): an escalation whose wait output sat
// unread survives an act on something else.
export function ackReturned(db: DatabaseSync, at: string, refs: readonly string[] = []): void {
  db.prepare(
    `UPDATE assistant_signals SET acked_at = :at
      WHERE taken_at IS NOT NULL AND ${OPEN}
        AND (kind <> 'escalation'
          OR lower(ref) IN (SELECT lower(value) FROM json_each(:refs)))`,
  ).run({ at, refs: JSON.stringify(refs) });
  db.prepare(
    'UPDATE unheard_stretches SET acked_at = :at WHERE told_at IS NOT NULL AND acked_at IS NULL',
  ).run({ at });
}

// What the assistant read of what waits: `ref` is an item it showed, an escalation it was listed
// (esc:<id>), or * for the whole of its pending. Kept per ref, the latest.
export function noteRead(db: DatabaseSync, ref: string, at: string): void {
  db.prepare('INSERT OR REPLACE INTO assistant_reads (ref, at) VALUES (:ref, :at)').run({
    ref,
    at,
  });
}

// The assistant told the person about these items (a say linking them, a card on them), after the
// act succeeded: the signals about them it had NOT been returned are settled only when it had read
// them first, and only those that predate what it read. A review notice or a landing was read in its
// pending or by showing the item; an escalation only if that pending listed it (esc:<id>): a mere
// mention of the item never settles what nobody read, and a signal created after the read still
// arrives.
export function settleTold(db: DatabaseSync, at: string, items: readonly string[]): void {
  if (items.length === 0) return;
  db.prepare(
    `UPDATE assistant_signals SET acked_at = :at
      WHERE acked_at IS NULL AND taken_at IS NULL
        AND lower(ref) IN (SELECT lower(value) FROM json_each(:items))
        AND ((kind IN ('ready_for_review', 'landed')
            AND EXISTS (SELECT 1 FROM assistant_reads r
              WHERE r.at >= assistant_signals.at
                AND (r.ref = '*' OR lower(r.ref) = lower(assistant_signals.ref))))
          OR (kind = 'escalation'
            AND EXISTS (SELECT 1 FROM assistant_reads r
              WHERE r.ref = 'esc:' || assistant_signals.id AND r.at >= assistant_signals.at)))`,
  ).run({ at, items: JSON.stringify(items) });
}

export type StretchRecord = {
  // When the stretch began (ms), and when a look last found it unheard (ms).
  since: number;
  seenAt: number;
  // When a wait last returned it (null: not yet), how many times, and whether the assistant acked.
  toldAt: string | null;
  tells: number;
  acked: boolean;
};

// The stretches of unheard work, by the key they are counted under.
export function selectStretches(db: DatabaseSync): Map<string, StretchRecord> {
  const rows = db
    .prepare('SELECT key, since, seen_at, told_at, tells, acked_at FROM unheard_stretches')
    .all() as {
    key: string;
    since: number;
    seen_at: number | null;
    told_at: string | null;
    tells: number;
    acked_at: string | null;
  }[];
  return new Map(
    rows.map((row) => [
      row.key,
      {
        since: row.since,
        seenAt: row.seen_at ?? row.since,
        toldAt: row.told_at,
        tells: row.tells,
        acked: row.acked_at !== null,
      },
    ]),
  );
}

export function insertStretch(db: DatabaseSync, key: string, since: number): void {
  db.prepare(
    'INSERT OR REPLACE INTO unheard_stretches (key, since, seen_at) VALUES (:key, :since, :since)',
  ).run({ key, since });
}

export function touchStretch(db: DatabaseSync, key: string, seenAt: number): void {
  db.prepare('UPDATE unheard_stretches SET seen_at = :seenAt WHERE key = :key').run({
    key,
    seenAt,
  });
}

export function deleteStretch(db: DatabaseSync, key: string): void {
  db.prepare('DELETE FROM unheard_stretches WHERE key = ?').run(key);
}

// Returns the stretch to one wait, atomically (as takeSignal): only if nobody returned it since
// `was`. True when this call took it.
export function tellStretch(
  db: DatabaseSync,
  key: string,
  was: string | null,
  at: string,
): boolean {
  const sql = `UPDATE unheard_stretches SET told_at = :at, tells = tells + 1, acked_at = NULL
    WHERE key = :key AND told_at IS :was`;
  return Number(db.prepare(sql).run({ key, was, at }).changes) === 1;
}

// Puts a told stretch back as it was before (`was`), as untakeSignal does a signal.
export function untellStretch(db: DatabaseSync, key: string, was: string | null): void {
  const sql = `UPDATE unheard_stretches SET told_at = :was, tells = tells - 1
    WHERE key = :key AND acked_at IS NULL AND told_at IS NOT :was`;
  db.prepare(sql).run({ key, was });
}

export function dropStretch(db: DatabaseSync, key: string, at: string): void {
  db.prepare('UPDATE unheard_stretches SET acked_at = :at WHERE key = :key').run({ key, at });
}

// The stretch as a start turn leaves it: acked, told at `toldAt` or not at all.
export function closeStretch(
  db: DatabaseSync,
  key: string,
  since: number,
  toldAt: string | null,
  at: string,
): void {
  db.prepare(
    `INSERT OR REPLACE INTO unheard_stretches (key, since, seen_at, told_at, acked_at)
      VALUES (:key, :since, :since, :toldAt, :at)`,
  ).run({ key, since, toldAt, at });
}

// A listener on the boards appeared: nothing is unheard any more, and no stretch not yet told or
// closed goes on. Not for the assistant, which is no listener (app/presence.ts waitBeat).
//
// `collection`: the board its wait is for (otea wait --collection). It hears only that board's work,
// so only the stretches of items of that board end: a worker of another board that beats every
// minute must not keep the grace of this one from ever running out (field report 2: an approval
// nobody picked up for minutes while a worker of another board waited).
export function clearStretchesFor(db: DatabaseSync, agent: string, collection?: string): void {
  db.prepare(
    `DELETE FROM unheard_stretches
     WHERE NOT EXISTS (SELECT 1 FROM agents WHERE name = :agent AND role = 'assistant')
       AND told_at IS NULL AND acked_at IS NULL
       AND (:collection IS NULL
         OR substr(key, 1, instr(key, ':') - 1) IN (SELECT id FROM items WHERE collection = :collection))`,
  ).run({ agent, collection: collection ?? null });
}

// A worker's wait returned with this item (in this state): it was woken for it, at `at`. The same
// worker woken again for the same item in the same state keeps the first moment: a worker that waits
// again and is given the same unclaimed item must not restart its grace for ever.
export function notePickup(
  db: DatabaseSync,
  item: string,
  agent: string,
  state: string,
  at: string,
): void {
  db.prepare(
    `INSERT INTO pickups (item, agent, state, at) VALUES (:item, :agent, :state, :at)
      ON CONFLICT (item) DO UPDATE SET agent = excluded.agent, state = excluded.state, at = excluded.at
      WHERE pickups.agent <> excluded.agent OR pickups.state <> excluded.state`,
  ).run({ item, agent, state, at });
}

export type Pickup = { item: string; agent: string; at: string };

export function selectPickups(db: DatabaseSync): Pickup[] {
  return db.prepare('SELECT item, agent, at FROM pickups').all() as Pickup[];
}

// Only what still waits for a worker keeps its record: an item claimed, handed in or closed since is
// no longer being picked up, and a later wake of it starts afresh. An item the woken agent holds
// (a wait that took it for it keeps its record while the agent holds it) is kept too.
export function keepPickupsOf(db: DatabaseSync, waiting: ReadonlySet<string>): void {
  for (const { item, agent } of selectPickups(db)) {
    if (waiting.has(item)) continue;
    const held = db
      .prepare('SELECT 1 FROM items WHERE id = ? AND lease_holder = ?')
      .get(item, agent);
    if (!held) db.prepare('DELETE FROM pickups WHERE item = ?').run(item);
  }
}

// What was woken a long while ago is no record anyone reads.
export function prunePickups(db: DatabaseSync, before: string): void {
  db.prepare('DELETE FROM pickups WHERE at < :before').run({ before });
}

export type WakeHold = { item: string; why: string; at: string; seenAt: string | null };

// Why each item waiting for an agent was not woken for, as the last look left it.
export function selectWakeHolds(db: DatabaseSync): WakeHold[] {
  return db
    .prepare('SELECT item, why, at, seen_at AS seenAt FROM wake_holds ORDER BY item')
    .all() as WakeHold[];
}

// How often a hold that goes on is touched again (a look every few seconds writes nothing).
const HOLD_TOUCH_MS = 30_000;

// Keeps exactly `holds` (item to reason): a row is written only when its reason changed, and a hold
// that goes on is touched at most every HOLD_TOUCH_MS so it reads as current; an item no longer held
// loses its row.
export function replaceWakeHolds(
  db: DatabaseSync,
  holds: ReadonlyMap<string, string>,
  at: string,
): void {
  const known = new Map(selectWakeHolds(db).map((hold) => [hold.item, hold]));
  for (const item of known.keys()) {
    if (!holds.has(item)) db.prepare('DELETE FROM wake_holds WHERE item = ?').run(item);
  }
  for (const [item, why] of holds) {
    const was = known.get(item);
    if (was?.why === why) {
      if (was.seenAt === null || Date.parse(at) - Date.parse(was.seenAt) >= HOLD_TOUCH_MS) {
        db.prepare('UPDATE wake_holds SET seen_at = :at WHERE item = :item').run({ item, at });
      }
      continue;
    }
    db.prepare(
      'INSERT OR REPLACE INTO wake_holds (item, why, at, seen_at) VALUES (:item, :why, :at, :at)',
    ).run({ item, why, at });
  }
}

// The harness process the assistant role was last taken under, or undefined before the first.
export function selectLastAssistantSession(db: DatabaseSync): number | undefined {
  const sql = 'SELECT harness FROM assistant_sessions ORDER BY id DESC LIMIT 1';
  return (db.prepare(sql).get() as { harness: number } | undefined)?.harness;
}

// When the role last passed to a session (the last row of assistant_sessions), or undefined before
// any was noted.
export function selectLastAssistantSessionAt(db: DatabaseSync): string | undefined {
  const sql = 'SELECT at FROM assistant_sessions ORDER BY id DESC LIMIT 1';
  return (db.prepare(sql).get() as { at: string } | undefined)?.at;
}

// Why the role passed: `idle`, a new session Otea began after an idle hour; `account`, one begun
// where accounts are in play. Both are taken out again if the session never did anything. NULL: any
// other.
export type SessionWhy = 'idle' | 'account';

export function insertAssistantSession(
  db: DatabaseSync,
  harness: number,
  at: string,
  why: SessionWhy | null = null,
): void {
  db.prepare('INSERT INTO assistant_sessions (harness, at, why) VALUES (:harness, :at, :why)').run({
    harness,
    at,
    why,
  });
}

// The sessions begun after an idle hour, oldest first, but the first of all (which says nothing).
export function selectRenewals(db: DatabaseSync): string[] {
  const sql = `SELECT at FROM assistant_sessions
    WHERE why = 'idle' AND id > (SELECT MIN(id) FROM assistant_sessions) ORDER BY id`;
  return (db.prepare(sql).all() as { at: string }[]).map(({ at }) => at);
}

// A new session that never worked is no session of the thread.
export function deleteUnusedRenewal(db: DatabaseSync): void {
  db.exec(`DELETE FROM assistant_sessions
    WHERE id = (SELECT MAX(id) FROM assistant_sessions) AND why IN ('idle', 'account')`);
}

// When the role passed to a new session: every session but the first, oldest first.
export function selectTakeovers(db: DatabaseSync): string[] {
  const sql = `SELECT at FROM assistant_sessions
    WHERE id > (SELECT MIN(id) FROM assistant_sessions) ORDER BY id`;
  return (db.prepare(sql).all() as { at: string }[]).map(({ at }) => at);
}
