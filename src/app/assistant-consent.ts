import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  deletePreference,
  selectLocalProjects,
  selectPreference,
  selectPreferencesUnder,
  upsertPreference,
} from '../store/machine.ts';
import { selectRegisteredProjects } from '../store/registry.ts';
import { keyOf, oteaHome, withRegistry } from './home.ts';
import { withMachine } from './machine.ts';
import type { Env, Project } from './project.ts';

// What the person chose for a project connected directly, kept on this computer (machine.db). The
// harness and the command are written only by the signed-in desk's act; the permission also by a
// phone that may write, never to full access. A project's database can come with a repository, so
// what it says of the program to start is taken only where it matches this (store/assistant-link.ts).

export type DirectChoice = {
  harness: string;
  command: string | null;
  // The last permission the person set, null while they set none.
  permission: string | null;
  // Off once they went by hand: what they had chosen is kept for the way back, and starts nothing.
  on: boolean;
};

// The project as this computer knows it: its number and the folder its data is in.
type Known = Pick<Project, 'identity' | 'dataDir'>;

const key = (id: string) => `assistant_direct:${id}`;

export function recordDirectChoice(machine: DatabaseSync, project: Known, choice: DirectChoice) {
  const { harness, command, permission, on } = choice;
  upsertPreference(
    machine,
    key(project.identity.id),
    JSON.stringify({
      folder: keyOf(project.dataDir).pathKey,
      harness,
      command,
      permission,
      on,
    }),
  );
}

// None when nothing was chosen for this folder, or the record cannot be read.
export function directChoice(machine: DatabaseSync, project: Known): DirectChoice | undefined {
  try {
    const kept = selectPreference(machine, key(project.identity.id));
    if (kept === undefined) return undefined;
    const { folder, harness, command, permission, on } = JSON.parse(kept) as DirectChoice & {
      folder: string;
    };
    if (folder !== keyOf(project.dataDir).pathKey) return undefined;
    return {
      harness,
      command: command ?? null,
      permission: permission ?? null,
      on: on === true,
    };
  } catch {
    return undefined;
  }
}

// The same, for whoever holds no machine.db: it is opened, and never made, for the look.
export function directChoiceHere(env: Env, project: Known): DirectChoice | undefined {
  try {
    if (!existsSync(join(oteaHome(env), 'machine.db'))) return undefined;
    return withMachine(env, (machine) => directChoice(machine, project));
  } catch {
    return undefined;
  }
}

export function accountChoiceHere(env: Env, project: Known): AccountChoice | undefined {
  try {
    if (!existsSync(join(oteaHome(env), 'machine.db'))) return undefined;
    return withMachine(env, (machine) => accountChoice(machine, project));
  } catch {
    return undefined;
  }
}

export function forgetDirectChoice(machine: DatabaseSync, id: string): void {
  deletePreference(machine, key(id));
  deletePreference(machine, accountKey(id));
}

// The account of Claude Code the assistant runs in (app/assistant-account.ts), kept apart from the
// choice above so that going by hand or changing agent never loses it. Written only by the
// signed-in desk and the person's terminal. `account` is null for the first one; `name` says which
// one was meant when it is gone.
export type AccountChoice = {
  account: string | null;
  name: string;
  // The agents at work the person said they accept to end, if they did not want to wait for them.
  endAgents?: EndAgents | undefined;
};

// A number covers that many as Otea counts them; `all`, however many, and only said as such.
export type EndAgents = number | 'all';

const accountKey = (id: string) => `assistant_account:${id}`;

export function recordAccountChoice(machine: DatabaseSync, project: Known, choice: AccountChoice) {
  const { account, name, endAgents } = choice;
  upsertPreference(
    machine,
    accountKey(project.identity.id),
    JSON.stringify({
      folder: keyOf(project.dataDir).pathKey,
      // The project's name, for who asks about every project at once.
      project: project.identity.name,
      account,
      name,
      endAgents,
    }),
  );
}

// The data folder each project has now, as the registry and this computer's list of local ones say.
function currentFolders(env: Env, machine: DatabaseSync): Map<string, string> {
  const local = selectLocalProjects(machine).map(
    ({ id, root }) => [id, join(root, '.otea')] as const,
  );
  const common = withRegistry(env, (registry) =>
    selectRegisteredProjects(registry).map(({ id, dataDir }) => [id, dataDir] as const),
  );
  return new Map([...local, ...(common ?? [])]);
}

// The projects of this computer whose assistant is set to that account, by id and name. A choice
// saved for a folder the project no longer uses is none. `seen`: its data folder is there now.
export function projectsThatChose(
  env: Env,
  machine: DatabaseSync,
  account: string,
): { id: string; name: string; seen: boolean }[] {
  const now = currentFolders(env, machine);
  const there = (folder: string) => existsSync(join(folder, 'otea.db'));
  return selectPreferencesUnder(machine, accountKey('')).flatMap(({ key, value }) => {
    const id = key.slice(accountKey('').length);
    try {
      const kept = JSON.parse(value) as AccountChoice & { folder: string; project?: string };
      if (kept.account !== account) return [];
      const current = now.get(id);
      if (current !== undefined && there(current) && keyOf(current).pathKey !== kept.folder)
        return [];
      return [{ id, name: kept.project ?? id, seen: there(kept.folder) }];
    } catch {
      return [];
    }
  });
}

// With no account added there is nothing to remember: what an earlier choice left goes.
export function forgetAccountChoice(machine: DatabaseSync, project: Known): void {
  deletePreference(machine, accountKey(project.identity.id));
}

// None when none was chosen for this folder. A record that cannot be read names an account that is
// not there, so that no other one is taken in its place.
export function accountChoice(machine: DatabaseSync, project: Known): AccountChoice | undefined {
  const kept = selectPreference(machine, accountKey(project.identity.id));
  if (kept === undefined) return undefined;
  try {
    const { folder, account, name, endAgents } = JSON.parse(kept) as AccountChoice & {
      folder: string;
    };
    if (folder !== keyOf(project.dataDir).pathKey) return undefined;
    return {
      account,
      name,
      ...(endAgents === undefined ? {} : { endAgents }),
    };
  } catch {
    return { account: '?', name: '?' };
  }
}
