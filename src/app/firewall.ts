// The real reads behind src/core/firewall.ts: what a service says to anyone, and one file that
// anyone can read. Nothing here needs root, and nothing is run that changes anything.
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  type FirewallRead,
  type FirewallView,
  firewallView,
  type UnitState,
} from '../core/firewall.ts';

type Run = (command: string, args: string[]) => string;

const runReal: Run = (command, args) =>
  execFileSync(command, args, {
    encoding: 'utf8',
    timeout: 1000,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });

// `systemctl is-active <unit>` prints the state and exits 0 only for `active`: «inactive» and «failed»
// exit 3, a unit that does not exist exits 4 and says «inactive» (seen on a real Linux). No systemd, no systemctl or a timeout is no answer.
export function unitState(name: string, run: Run = runReal): UnitState {
  try {
    return run('systemctl', ['is-active', name]).trim() === 'active' ? 'active' : 'other';
  } catch (error) {
    const out = (error as { stdout?: unknown; status?: unknown }).stdout;
    const status = (error as { status?: unknown }).status;
    const answered = typeof out === 'string' && out.trim() !== '' && typeof status === 'number';
    return answered ? 'other' : 'unknown';
  }
}

const UFW_CONF = '/etc/ufw/ufw.conf';

export const realRead: FirewallRead = {
  unit: (name) => unitState(name),
  ufwConf: () => {
    try {
      return readFileSync(UFW_CONF, 'utf8');
    } catch {
      return undefined;
    }
  },
};

// The same read, asked without blocking (the server's own: a request never waits for systemctl).
// execFile's error carries the exit status as `code` (a number), or a name or null when it never ran.
type RunAsync = (command: string, args: string[]) => Promise<string>;

const runAsyncReal: RunAsync = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: 2000, windowsHide: true },
      (error, stdout) => (error ? reject(Object.assign(error, { stdout })) : resolve(stdout)),
    );
  });

export async function unitStateAsync(
  name: string,
  run: RunAsync = runAsyncReal,
): Promise<UnitState> {
  try {
    return (await run('systemctl', ['is-active', name])).trim() === 'active' ? 'active' : 'other';
  } catch (error) {
    const { stdout, code } = error as { stdout?: unknown; code?: unknown };
    const answered = typeof stdout === 'string' && stdout.trim() !== '' && typeof code === 'number';
    return answered ? 'other' : 'unknown';
  }
}

export async function firewallLook(port: number): Promise<FirewallView | null> {
  const [ufw, firewalld] = await Promise.all([unitStateAsync('ufw'), unitStateAsync('firewalld')]);
  const conf = realRead.ufwConf();
  return firewallView('linux', port, {
    unit: (name) => (name === 'ufw' ? ufw : firewalld),
    ufwConf: () => conf,
  });
}

// For the terminal command (one look, then it ends): the blocking read.
export function firewallNow(
  port: number,
  platform: string = process.platform,
): FirewallView | null {
  return firewallView(platform, port, realRead);
}

// What a server keeps: the pairing view asks every few seconds, so it gets what is known at once
// (nothing, the first time) and a look runs behind it, at most one at a time, again after KEEP_MS.
const KEEP_MS = 5 * 60_000;
let kept: { at: number; port: number; view: FirewallView | null } | undefined;
let asking: { port: number; done: Promise<void> } | undefined;

export function firewallKept(
  port: number,
  now: number = Date.now(),
  platform: string = process.platform,
  look: (port: number) => Promise<FirewallView | null> = firewallLook,
): FirewallView | null {
  if (platform !== 'linux') return null;
  const known = kept && kept.port === port ? kept : undefined;
  if ((!known || now - known.at >= KEEP_MS) && asking?.port !== port) {
    const done = look(port).then(
      (view) => {
        kept = { at: now, port, view };
      },
      () => {},
    );
    const mine = { port, done };
    asking = mine;
    void done.then(() => {
      if (asking === mine) asking = undefined;
    });
  }
  return known?.view ?? null;
}

// Settles when the look that is going has ended (tests wait on it).
export const firewallAsked = (): Promise<void> => asking?.done ?? Promise.resolve();

export function forgetFirewall(): void {
  kept = undefined;
  asking = undefined;
}
