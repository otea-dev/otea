// The real reads behind src/core/firewall.ts: what a service says to anyone, and one file that
// anyone can read. Nothing here needs root, and nothing is run that changes anything.
import { execFileSync } from 'node:child_process';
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

const FRESH_MS = 60_000;
let kept: { at: number; port: number; view: FirewallView | null } | undefined;

// The pairing view asks every few seconds: one look a minute, and a new one when the port changes.
export function firewallNow(
  port: number,
  now: number = Date.now(),
  platform: string = process.platform,
  read: FirewallRead = realRead,
): FirewallView | null {
  if (platform !== 'linux') return null;
  if (kept && kept.port === port && now - kept.at < FRESH_MS) return kept.view;
  kept = { at: now, port, view: firewallView(platform, port, read) };
  return kept.view;
}
