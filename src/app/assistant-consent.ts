import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { deletePreference, selectPreference, upsertPreference } from '../store/machine.ts';
import { keyOf, oteaHome } from './home.ts';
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

export function forgetDirectChoice(machine: DatabaseSync, id: string): void {
  deletePreference(machine, key(id));
}
