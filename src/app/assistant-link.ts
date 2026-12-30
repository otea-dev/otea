import type { DatabaseSync } from 'node:sqlite';
import {
  type AssistantLink,
  type HarnessCheck,
  type HarnessId,
  isHarnessId,
  isLinkMode,
  isPermission,
  type LinkAsk,
  type LinkFailure,
  type LinkMode,
  type LinkModel,
  type LinkState,
  type Permission,
  type PlanWindow,
} from '../core/assistant-link.ts';
import { HARNESS } from '../harness/connect.ts';
import { type LinkPatch, selectLink, writeLink } from '../store/assistant-link.ts';
import { selectPreference, upsertPreference } from '../store/machine.ts';
import type { Clock } from './items.ts';
import { processAlive, runningProcesses } from './presence.ts';

// How the project's assistant is connected: what the person chose, kept in the project, and what the
// program Otea holds for it last said, so the status every surface reads comes from one place
// (app/assistant.ts). The last harness chosen and the contract checks are the machine's.

// What the harness offered when it last started, for the menus while it rests.
export type LinkOffers = {
  models: LinkModel[];
  permissions: Permission[];
  planName?: string | undefined;
};

export type LinkRecord = {
  mode: LinkMode;
  // Whether the person ever chose a mode.
  chosen: boolean;
  harness?: HarnessId | undefined;
  command?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  permission?: Permission | undefined;
  session?: string | undefined;
  // What the rules that session began with come to (a hash): a resumed one keeps them.
  rules?: string | undefined;
  version?: string | undefined;
  offers?: LinkOffers | undefined;
  state?: LinkState | undefined;
  failure?: LinkFailure | undefined;
  server?: number | undefined;
  program?: { pid: number; started: string | null } | undefined;
  activeAt?: string | undefined;
  asks?: LinkAsk[] | undefined;
  // The tokens a new session of it was seen to begin with.
  start?: number | undefined;
  // The person's switch: a new session after an idle hour (app/assistant-renewal.ts). On unless off.
  renew: boolean;
  renewedAt?: string | undefined;
  // The session before the one begun so, and whether that one has not ended a turn yet.
  earlier?: { session: string; rules?: string | undefined } | undefined;
  pending?: boolean | undefined;
};

export type LinkChange = {
  renew?: boolean;
  renewedAt?: string | null;
  earlier?: { session: string; rules?: string | undefined } | null;
  pending?: boolean;
  mode?: LinkMode;
  harness?: HarnessId | null;
  command?: string | null;
  model?: string | null;
  effort?: string | null;
  permission?: Permission | null;
  session?: string | null;
  rules?: string | null;
  version?: string | null;
  offers?: LinkOffers | null;
  state?: LinkState | null;
  failure?: LinkFailure | null;
  server?: number | null;
  program?: { pid: number; started: string | null } | null;
  activeAt?: string | null;
  asks?: LinkAsk[];
  start?: number | null;
};

function parsed<T>(json: string | null): T | undefined {
  if (json === null) return undefined;
  try {
    return JSON.parse(json) as T;
  } catch {
    return undefined;
  }
}

export function linkRecord(db: DatabaseSync): LinkRecord {
  const row = selectLink(db);
  if (row === undefined) return { mode: 'manual', chosen: false, renew: true };
  const record: LinkRecord = {
    mode: isLinkMode(row.mode) ? row.mode : 'manual',
    chosen: true,
    harness: isHarnessId(row.harness) ? row.harness : undefined,
    command: row.command ?? undefined,
    model: row.model ?? undefined,
    effort: row.effort ?? undefined,
    permission: isPermission(row.permission) ? row.permission : undefined,
    session: row.session ?? undefined,
    rules: row.rules ?? undefined,
    version: row.version ?? undefined,
    offers: parsed<LinkOffers>(row.offers),
    state: (row.state as LinkState | null) ?? undefined,
    failure: parsed<LinkFailure>(row.failure),
    server: row.server ?? undefined,
    program: row.program === null ? undefined : { pid: row.program, started: row.program_started },
    activeAt: row.active_at ?? undefined,
    asks: parsed<LinkAsk[]>(row.asks),
    start: Number.isSafeInteger(row.start) && Number(row.start) > 0 ? Number(row.start) : undefined,
    renew: row.renew !== 0,
    renewedAt: row.renewed_at ?? undefined,
    earlier:
      row.earlier === null || row.earlier === undefined
        ? undefined
        : { session: row.earlier, rules: row.earlier_rules ?? undefined },
    pending: row.earlier_pending === 1,
  };
  return record;
}

export const isDirect = (db: DatabaseSync): boolean => selectLink(db)?.mode === 'direct';

// The requests for permission that wait for the person, for every reader. A request never outlives
// the program that made it: what is kept of a server or a program that does not run is nobody's.
export function waitingAsks(
  db: DatabaseSync,
  now: Clock,
  processes: (pid: number) => boolean = processAlive,
): LinkAsk[] {
  const { mode, server, program, asks } = linkRecord(db);
  if (mode !== 'direct' || !asks || server === undefined || program === undefined) return [];
  const running = runningProcesses(db, now, processes);
  return running(server) && running(program.pid) ? asks : [];
}

export function changeLink(db: DatabaseSync, change: LinkChange): void {
  const { offers, failure, program, activeAt, asks, renew, renewedAt, earlier, pending, ...plain } =
    change;
  const patch: LinkPatch = { ...plain };
  if (renew !== undefined) patch.renew = Number(renew);
  if (renewedAt !== undefined) patch.renewed_at = renewedAt;
  if (earlier !== undefined) {
    patch.earlier = earlier?.session ?? null;
    patch.earlier_rules = earlier?.rules ?? null;
  }
  if (pending !== undefined) patch.earlier_pending = Number(pending);
  if (asks !== undefined) patch.asks = asks.length === 0 ? null : JSON.stringify(asks);
  if (offers !== undefined) patch.offers = offers === null ? null : JSON.stringify(offers);
  if (failure !== undefined) patch.failure = failure === null ? null : JSON.stringify(failure);
  if (program !== undefined) {
    patch.program = program?.pid ?? null;
    patch.program_started = program?.started ?? null;
  }
  if (activeAt !== undefined) patch.active_at = activeAt;
  writeLink(db, patch);
}

// GET /api/assistant's `link`. `live` is what only the running server knows: the plan's windows,
// what waits for a yes, a change that waits for the next message, the agents inside its program and
// whether another server holds it.
export function linkView(
  record: LinkRecord,
  remembered: HarnessId | undefined,
  live: {
    windows?: PlanWindow[];
    asks?: LinkAsk[];
    later?: boolean;
    workers?: number;
    elsewhere?: boolean;
    earlier?: string | undefined;
  } = {},
): AssistantLink {
  const harness = record.harness ?? remembered;
  if (record.mode === 'manual')
    return { mode: 'manual', chosen: record.chosen, ...(harness && { harness }) };
  const offers = record.offers;
  return {
    mode: 'direct',
    chosen: record.chosen,
    ...(harness && { harness, harnessName: HARNESS[harness].name }),
    ...(record.version && { version: record.version }),
    state: record.state ?? 'resting',
    ...(record.failure && { failure: record.failure }),
    ...(offers && { models: offers.models, permissions: offers.permissions }),
    ...(record.model && { model: record.model }),
    ...(record.effort && { effort: record.effort }),
    ...(record.permission && { permission: record.permission }),
    ...(live.later && { later: true as const }),
    ...((offers?.planName !== undefined || (live.windows?.length ?? 0) > 0) && {
      plan: {
        ...(offers?.planName !== undefined && { name: offers.planName }),
        windows: live.windows ?? [],
      },
    }),
    ...(live.asks && live.asks.length > 0 && { asks: live.asks }),
    ...(live.workers && { workers: live.workers }),
    ...(live.elsewhere && { elsewhere: true as const }),
    renew: record.renew,
    ...(live.earlier !== undefined && { earlier: live.earlier }),
  };
}

const LAST_HARNESS = 'assistant_harness';
const CHECK = (id: HarnessId) => `harness_check:${id}`;

export function rememberedHarness(machine: DatabaseSync): HarnessId | undefined {
  const value = selectPreference(machine, LAST_HARNESS);
  return isHarnessId(value) ? value : undefined;
}

export function rememberHarness(machine: DatabaseSync, id: HarnessId): void {
  upsertPreference(machine, LAST_HARNESS, id);
}

export function storedCheck(machine: DatabaseSync, id: HarnessId): HarnessCheck | undefined {
  return parsed<HarnessCheck>(selectPreference(machine, CHECK(id)) ?? null);
}

export function storeCheck(machine: DatabaseSync, id: HarnessId, check: HarnessCheck): void {
  upsertPreference(machine, CHECK(id), JSON.stringify(check));
}
