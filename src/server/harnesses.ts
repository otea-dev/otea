import { delimiter } from 'node:path';
import { accountStatus } from '../app/accounts.ts';
import { oteaHome } from '../app/home.ts';
import type { HarnessCheck, HarnessFound, HarnessId } from '../core/assistant-link.ts';
import { broughtBy } from '../harness/brings.ts';
import { HARNESS } from '../harness/connect.ts';
import { checkHarness } from '../harness/contract.ts';
import { harnessEnv } from '../harness/env.ts';
import {
  findHarnesses,
  type Launch,
  locate,
  locateCustom,
  type Place,
  versionOf,
} from '../harness/found.ts';
import { checkedWith } from '../harness/known.ts';
import { type Connect, HarnessError } from '../harness/types.ts';

// What the server needs of the connectors (src/harness/), given to it, so a test puts an agent of
// its own in their place.

export type Program = {
  command: string;
  prefix: string[];
  args?: string[] | undefined;
  version?: string | undefined;
  // How it is spoken to.
  connect: Connect;
};

// Each takes the project's folder (`root`): a program planted in it is never taken.
export type Harnesses = {
  // What is on this computer.
  found(env: NodeJS.ProcessEnv, root: string): Promise<HarnessFound[]>;
  // The program to start for one of them; none when it is not installed.
  program(
    id: HarnessId,
    env: NodeJS.ProcessEnv,
    root: string,
    command?: string,
  ): Promise<Program | undefined>;
  // The contract check of the installed version.
  check(input: {
    harness: HarnessId;
    kind: HarnessCheck['kind'];
    command?: string | undefined;
    env: NodeJS.ProcessEnv;
    root: string;
  }): Promise<HarnessCheck>;
  // What Claude Code says of the sign-in of an account's folder (app/accounts.ts).
  accountStatus: typeof accountStatus;
};

// The environment the held program starts in: nothing of a session that started Otea, the home
// this server reads, so its `otea` commands write where the desk looks, and first on its PATH the
// folder whose `otea` is this server's (held-bin.ts).
export function heldEnv(env: NodeJS.ProcessEnv, bin?: string): NodeJS.ProcessEnv {
  const held: NodeJS.ProcessEnv = { ...harnessEnv(env), OTEA_HOME: oteaHome(env) };
  if (bin === undefined) return held;
  // Windows reads names without case: its variable is usually `Path`.
  const names = Object.keys(held).filter((name) =>
    process.platform === 'win32' ? name.toUpperCase() === 'PATH' : name === 'PATH',
  );
  for (const name of names.length === 0 ? ['PATH'] : names) {
    const rest = held[name];
    held[name] = rest ? `${bin}${delimiter}${rest}` : bin;
  }
  return held;
}

const place = (env: NodeJS.ProcessEnv, root: string): Place => ({
  env,
  platform: process.platform,
  arch: process.arch,
  deny: [root],
});

async function programOf(
  id: HarnessId,
  env: NodeJS.ProcessEnv,
  root: string,
  command?: string,
): Promise<Program | undefined> {
  const { connect } = HARNESS[id];
  const at = place(env, root);
  const launch: (Launch & { args?: string[] }) | undefined =
    id === 'custom' ? locateCustom(command ?? '', at) : locate(id, at);
  if (!launch) return undefined;
  // Another agent's command may start anything: it is not run just to ask its version.
  const version = id === 'custom' ? undefined : await versionOf(launch, harnessEnv(env));
  return { ...launch, connect, ...(version === undefined ? {} : { version }) };
}

// The agents installed on this computer (src/harness/): what `otea serve` gives the server.
export const localHarnesses: Harnesses = {
  found: async (env, root) =>
    (await findHarnesses(place(env, root))).map(({ launch: _, ...found }) => {
      const checked = checkedWith(found.id);
      const brings = broughtBy(root, found.id);
      return {
        ...found,
        ...(checked ? { checkedWith: checked.version } : {}),
        ...(brings.length ? { brings } : {}),
      };
    }),
  program: programOf,
  accountStatus,
  async check({ harness, kind, command, env, root }) {
    const program = await programOf(harness, env, root, command);
    if (!program) throw new HarnessError('not-found');
    const { connect, version, ...launch } = program;
    const check = await checkHarness({
      connect,
      kind,
      command: launch.command,
      prefix: launch.prefix,
      ...(launch.args === undefined ? {} : { args: launch.args }),
      ...(harness === 'custom' ? { from: root } : {}),
      env: harnessEnv(env),
      ...(version === undefined ? {} : { version }),
    });
    // Kept by the version installed, whatever words the program itself has for it.
    return version === undefined ? check : { ...check, version };
  },
};

// Where no connectors are given: no program is found.
export const NO_HARNESSES: Harnesses = {
  found: async () => [],
  program: async () => undefined,
  accountStatus: async () => undefined,
  check: async () => {
    throw new HarnessError('not-found');
  },
};
