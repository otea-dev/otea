import type { DatabaseSync } from 'node:sqlite';
import { cloneOf, cloneStage, isGone, type Synced } from '../accounts/clone.ts';
import type { AccountInfo, PlanWindow, Waiting } from '../core/assistant-link.ts';
import { OteaError } from '../core/errors.ts';
import type { Launch } from '../harness/found.ts';
import { HarnessError } from '../harness/types.ts';
import { resetOwed } from '../store/conversation.ts';
import {
  type AccountRow,
  selectAccounts,
  selectPreference,
  upsertPreference,
} from '../store/machine.ts';
import {
  claimAccount,
  FIRST_NAME,
  type First,
  firstHere,
  firstIn,
  letGo,
  overrideRefusal,
  pathsOf,
  programEnv,
  type Status,
  syncAccount,
} from './accounts.ts';
import {
  accountChoice,
  type EndAgents,
  forgetAccountChoice,
  projectsThatChose,
  recordAccountChoice,
} from './assistant-consent.ts';
import { changeLink, linkRecord } from './assistant-link.ts';
import type { Env, Project } from './project.ts';

// The account the assistant of a project runs in (docs/specs/2026-12-31-harness-accounts.md, M3):
// chosen for each project, recorded on this computer (assistant-consent.ts), and said as what it is
// when it cannot be used, never replaced by another. With no account added, nothing here changes
// anything. Only Claude Code has accounts.

export type Wanted = {
  // Null for the person's own folder, the first account.
  id: string | null;
  name: string;
  // Whether accounts are in play at all: none added and none chosen means today's behaviour.
  inPlay: boolean;
  row?: AccountRow | undefined;
  endAgents?: EndAgents | undefined;
};

export const NO_ACCOUNT: Wanted = { id: null, name: FIRST_NAME, inPlay: false };

const claudeAccounts = (machine: DatabaseSync) =>
  selectAccounts(machine).filter(({ harness }) => harness === 'claude');

export function wantedAccount(machine: DatabaseSync, project: Project): Wanted {
  const kept = accountChoice(machine, project);
  const all = claudeAccounts(machine);
  const endAgents = kept?.endAgents;
  // With none added, the person's own folder is just the program as it was started.
  if (!kept?.account) return { id: null, name: FIRST_NAME, inPlay: all.length > 0, endAgents };
  const row = all.find(({ id }) => id === kept.account);
  return { id: kept.account, name: row?.name ?? kept.name, inPlay: true, row, endAgents };
}

// Why the account cannot be used, as the person reads it; undefined when it can.
export function accountProblem(
  env: Env,
  machine: DatabaseSync,
  wanted: Wanted,
): string | undefined {
  if (wanted.id === null) return undefined;
  const { row, name } = wanted;
  if (!row)
    return `The account "${name}" was removed: choose another for the assistant, or "${FIRST_NAME}" for your own`;
  const first = firstIn(machine, env);
  if (isGone(first.folder))
    return `Your first folder ${first.folder} is not there: "${name}" cannot be synced with it`;
  const stage = cloneStage(pathsOf(env, first, row.id));
  if (stage === 'ready') return undefined;
  return stage === 'removing'
    ? `The account "${name}" is being removed: run otea accounts remove ${name} to finish`
    : `The account "${name}" was not finished, or its folder is gone: run otea accounts add ${name} again, or remove it`;
}

// The environment a program of Claude Code is given for the account, without a sync: to ask its
// version. One that cannot be used leaves the environment as it is.
export function accountEnv(env: NodeJS.ProcessEnv, machine: DatabaseSync, wanted: Wanted) {
  if (!wanted.inPlay || accountProblem(env, machine, wanted) !== undefined) return env;
  const first = firstIn(machine, env);
  const folder = wanted.row ? cloneOf(pathsOf(env, first, wanted.row.id)) : first.folder;
  return programEnv(env, first, folder);
}

// One program's use of an account, from the sync before it starts to the one after it ends.
export type Use = {
  env: NodeJS.ProcessEnv;
  // The program was started as this process.
  child(pid: number): Promise<void>;
  end(): Promise<void>;
};

const untouched = (env: NodeJS.ProcessEnv): Use => ({
  env,
  child: async () => {},
  end: async () => {},
});

const words = (synced: Synced) =>
  synced.problems.map(({ item, message }) => `${item}: ${message}`).join('; ');

// The account's folders are held by another sync: nothing is wrong, and it is tried again.
export class AccountBusy extends HarnessError {
  constructor(why: string) {
    super('account', why);
  }
}

// Before a program is started in the account: held against a removal, synced whole, and with no
// setting that would put another credential in place of its sign-in, or send that somewhere. Fails
// as an `account` failure, and starts nothing.
export async function openAccount(
  env: NodeJS.ProcessEnv,
  machine: DatabaseSync,
  project: Project,
  wanted: Wanted,
  launch: Launch,
): Promise<Use> {
  if (!wanted.inPlay) return untouched(env);
  const refuse = (why: string) => new HarnessError('account', why);
  const problem = accountProblem(env, machine, wanted);
  if (problem !== undefined) throw refuse(problem);
  const first = firstIn(machine, env);
  const { row, name } = wanted;
  if (!row) return untouched(programEnv(env, first, first.folder));

  const paths = pathsOf(env, first, row.id);
  const folder = cloneOf(paths);
  const sync = (check?: () => string | undefined) => syncAccount(env, first, launch, row, check);
  const notSynced = (why: string) => `The account "${name}" could not be synced whole: ${why}`;
  let claim: Awaited<ReturnType<typeof claimAccount>> | undefined;
  try {
    claim = await claimAccount(paths.account);
    // Judged on what the sync brought together, and before it runs anything of the program: what
    // was taken out of the first folder is not refused for the account's old copy.
    const synced = await sync(() => overrideRefusal(env, first, folder, project.root));
    if (synced.again) throw new AccountBusy(words(synced));
    if (synced.refused) throw refuse(`The account "${name}" was not started: ${synced.refused}`);
    if (!synced.ok) throw refuse(notSynced(words(synced)));
    if (synced.problems.length > 0) console.error(`otea: the account "${name}": ${words(synced)}`);
  } catch (error) {
    if (claim) letGo(claim, name);
    if (error instanceof HarnessError) throw error;
    throw refuse(notSynced(error instanceof Error ? error.message : String(error)));
  }
  const held = claim;
  return {
    env: programEnv(env, first, folder),
    child: held.child,
    async end() {
      try {
        const synced = await sync();
        if (synced.problems.length > 0)
          console.error(`otea: the account "${name}" after it ended: ${words(synced)}`);
      } catch (error) {
        console.error(`otea: the account "${name}" could not be synced after it ended:`, error);
      } finally {
        letGo(held, name);
      }
    },
  };
}

// The words of a program that says nobody is signed in, for an added account.
export const signedOut = (name: string) =>
  new HarnessError(
    'account',
    `Nobody is signed in to the account "${name}": run otea accounts sign-in ${name}`,
  );

// The account of that name, `default` for the person's own folder.
export function accountNamed(machine: DatabaseSync, name: string): Wanted {
  const row = claudeAccounts(machine).find(
    (each) => each.name.toLowerCase() === name.toLowerCase(),
  );
  if (row) return { id: row.id, name: row.name, inPlay: true, row };
  if (name.toLowerCase() !== FIRST_NAME)
    throw new OteaError('not_found', `No account "${name}"; otea accounts list shows them`);
  return { id: null, name: FIRST_NAME, inPlay: claudeAccounts(machine).length > 0 };
}

// The account named, as the signed-in desk or the person's terminal asks: never one that cannot be
// used. A connection that had failed is tried again.
export function chooseAccount(
  env: Env,
  machine: DatabaseSync,
  project: Project,
  name: string,
  endAgents?: EndAgents,
): Wanted {
  const wanted = accountNamed(machine, name);
  const problem = accountProblem(env, machine, wanted);
  if (problem !== undefined) throw new OteaError('forbidden', problem);
  if (wanted.inPlay)
    recordAccountChoice(machine, project, { account: wanted.id, name: wanted.name, endAgents });
  else forgetAccountChoice(machine, project);
  const record = linkRecord(project.db);
  if (record.mode === 'direct' && record.state === 'failed') {
    resetOwed(project.db);
    changeLink(project.db, { state: 'resting', failure: null });
  }
  return wanted;
}

// Removing it would leave those assistants with no account, and say nothing to anyone. A data folder
// that is not seen may be deleted or on a drive that is not connected, which Otea cannot tell apart:
// the person's terminal may remove the account after naming those projects, which are returned.
export function assertNoProjectChose(
  env: Env,
  machine: DatabaseSync,
  account: { id: string; name: string },
  { except, terminal }: { except?: string; terminal?: boolean } = {},
): string[] {
  const others = projectsThatChose(env, machine, account.id).filter(({ id }) => id !== except);
  const named = (seen: boolean) =>
    others.filter((each) => each.seen === seen).map(({ name }) => name);
  const seen = named(true);
  if (seen.length > 0)
    throw new OteaError(
      'in_use',
      `${seen.join(', ')} chose "${account.name}" for the assistant: choose another there first (otea assistant account default, in each). Nothing was removed`,
    );
  const unseen = named(false);
  if (unseen.length > 0 && !terminal)
    throw new OteaError(
      'in_use',
      `${unseen.join(', ')} chose "${account.name}" for the assistant, and Otea cannot see the data folder (deleted, or on a drive that is not connected): to remove it anyway, run otea accounts remove ${account.name} in your own terminal. Nothing was removed`,
    );
  return unseen;
}

// What a running Otea holds for the project, for the person's terminal to say: the account its
// program runs in and, while a change waits, how many are at work inside it.
export type HeldAccount = {
  program: number;
  name: string;
  agents?: number | undefined;
  atLeast?: boolean | undefined;
  upTo?: boolean | undefined;
  for?: Waiting['for'] | undefined;
  accepted?: boolean | undefined;
  again?: boolean | undefined;
};

const heldKey = (id: string) => `assistant_held:${id}`;

export function noteHeldAccount(machine: DatabaseSync, project: Project, held: HeldAccount): void {
  upsertPreference(machine, heldKey(project.identity.id), JSON.stringify(held));
}

// None when no program is held, or the note is of another than the one held now.
export function heldAccount(machine: DatabaseSync, project: Project): HeldAccount | undefined {
  try {
    const kept = selectPreference(machine, heldKey(project.identity.id));
    const held = kept === undefined ? undefined : (JSON.parse(kept) as HeldAccount);
    return held && held.program === linkRecord(project.db).program?.pid ? held : undefined;
  } catch {
    return undefined;
  }
}

// The plan's windows as the account's program last said them, and when.
export type AccountUsage = { at: string; windows: PlanWindow[] };

const usageKey = (id: string | null) => `account_usage:${id ?? FIRST_NAME}`;

export function keepUsage(machine: DatabaseSync, id: string | null, usage: AccountUsage): void {
  upsertPreference(machine, usageKey(id), JSON.stringify(usage));
}

function lastUsage(machine: DatabaseSync, id: string | null): AccountUsage | undefined {
  try {
    const kept = selectPreference(machine, usageKey(id));
    return kept === undefined ? undefined : (JSON.parse(kept) as AccountUsage);
  } catch {
    return undefined;
  }
}

// The accounts the assistant can run in: each with what its program says of its sign-in (the
// address too: the caller is the signed-in desk, and it is never kept or logged), why it would not
// be started, and its quota as last read. `statusOf`: what the program says of a folder.
export async function listAssistantAccounts(
  env: Env,
  machine: DatabaseSync,
  project: Project,
  statusOf: (first: First, folder: string, name: string) => Promise<Status | undefined>,
): Promise<{ chosen: string; problem?: string; accounts: AccountInfo[] }> {
  const wanted = wantedAccount(machine, project);
  const rows = claudeAccounts(machine);
  // With none added, the folder recorded with an account since removed says nothing.
  const first = rows.length > 0 ? firstIn(machine, env) : firstHere(env);
  const accounts = await Promise.all(
    [undefined, ...rows].map(async (row) => {
      const paths = row && pathsOf(env, first, row.id);
      const stage = paths ? cloneStage(paths) : ('ready' as const);
      const folder = paths ? cloneOf(paths) : first.folder;
      const name = row?.name ?? FIRST_NAME;
      const status = stage === 'ready' ? await statusOf(first, folder, name) : undefined;
      const refused =
        paths && stage === 'ready' ? overrideRefusal(env, first, folder, project.root) : undefined;
      const usage = lastUsage(machine, row?.id ?? null);
      return {
        name,
        stage,
        ...(status ? { signedIn: status.signedIn } : {}),
        ...(status?.plan ? { plan: status.plan } : {}),
        ...(status?.email ? { email: status.email } : {}),
        ...(refused ? { refused } : {}),
        ...(usage ? { usage } : {}),
      };
    }),
  );
  const problem = accountProblem(env, machine, wanted);
  return { chosen: wanted.name, ...(problem ? { problem } : {}), accounts };
}
