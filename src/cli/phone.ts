import type { DatabaseSync } from 'node:sqlite';
import { listDevices } from '../app/devices.ts';
import { firewallNow } from '../app/firewall.ts';
import { oteaHome } from '../app/home.ts';
import { openMachine } from '../app/machine.ts';
import {
  choosePhoneTransport,
  lanOpen,
  type PhoneStatus,
  phoneSettings,
  phoneStatus,
  RELAY_UNAVAILABLE,
  setLanOpen,
  switchToTailscale,
} from '../app/phone.ts';
import { processAlive } from '../app/presence.ts';
import type { TailscaleCheck } from '../app/tailscale.ts';
import { firewallText } from '../core/firewall.ts';
import { COMMAND_AGENT } from '../core/sign-in-agents.ts';
import { lanAddresses, localName } from '../server/lan.ts';
import { endProgramSession, SignInRefused, signInByLink } from '../server/signin-links.ts';
import { readUiToken } from '../server/token.ts';
import { type Command, CommandFailure, UsageError } from './command.ts';
import { personOnly } from './person-only.ts';
import { portToOpen } from './ports.ts';
import { probeServer } from './probe.ts';
import { readServeFile, type ServeInfo } from './serve-file.ts';

// otea phone: how a phone reaches the desk. The local network is the default; Tailscale is set up
// here; the Otea relay is a seam for later. See app/phone.ts.

// Phone access is the computer's, not a project's: one pairing and one door for every project its
// otea serve serves, kept in the machine store of the Otea home (app/machine.ts).
async function withMachine<T>(use: (machine: DatabaseSync) => Promise<T>): Promise<T> {
  const machine = openMachine();
  try {
    return await use(machine);
  } finally {
    machine.close();
  }
}

export const LEDGER_NOTE =
  "Note: Tailscale's HTTPS certificate is public: this computer's name on the tailnet (<machine>.<tailnet>.ts.net) is listed in the Certificate Transparency logs.";

const PHONE_STEPS = [
  'On the phone: install the Tailscale app, log in with the same account, then scan the pairing code.',
  'The code is in the UI under Settings > Phone > Pair a phone (otea serve prints one when it starts).',
];

// What stops Tailscale, and what the person does about it; Otea never installs or logs in for them.
export function tailscaleProblem(check: Exclude<TailscaleCheck, { state: 'ready' }>): string {
  switch (check.state) {
    case 'missing':
      return [
        'Tailscale is not installed. Otea does not install it; install it yourself:',
        ...check.install.commands.map((command) => `  ${command}`),
        `  or download it from ${check.install.link}`,
        'Then log in, and run otea phone tailscale again.',
      ].join('\n');
    case 'logged_out':
      if (check.stopped) return 'Tailscale is stopped on this computer. Run: tailscale up';
      return [
        'Tailscale is installed but not logged in. Run: tailscale up',
        ...(check.authUrl ? [`  or open ${check.authUrl}`] : []),
        'and log in once in the browser it opens (or run otea phone tailscale --login to start it from here).',
      ].join('\n');
    case 'no_magic_dns':
      return `MagicDNS is off on your tailnet. Turn it on at ${check.settings} (it is on by default on new tailnets), then run otea phone tailscale again.`;
    case 'no_https':
      return `HTTPS certificates are off on your tailnet. Turn them on at ${check.settings} (under HTTPS Certificates), then run otea phone tailscale again.`;
    case 'taken':
      return `https://${check.host}/ already forwards to ${check.target}. Free it with: tailscale serve --https=443 off, then run otea phone tailscale again.`;
    case 'failed':
      return check.message;
  }
}

function lanUrls(port: number): Promise<string[]> {
  const addresses = lanAddresses();
  return localName(addresses).then((name) =>
    [...(name ? [name] : []), ...addresses].map((host) => `http://${host}:${port}`),
  );
}

type Shown = { running: number | undefined; devices: number; open: boolean };

function statusText(status: PhoneStatus, { running, devices, open }: Shown): string {
  const lines: string[] = [];
  const tailscale = status.transport === 'tailscale';
  lines.push(`Transport: ${tailscale ? 'Tailscale' : 'local network'}`);
  lines.push(`Open to the local network: ${open ? 'yes' : 'no (otea phone lan --open)'}`);
  lines.push(`URL: ${status.url ?? 'none (this computer has no private network address)'}`);
  const reach =
    status.reachable === null
      ? 'nothing to try'
      : status.reachable
        ? 'yes'
        : tailscale
          ? 'no (run otea phone tailscale)'
          : 'no (open it with otea phone lan --open, or in Settings > Phone)';
  lines.push(`Reachable: ${reach}`);
  lines.push(
    running === undefined ? 'Otea: not running (otea serve)' : `Otea: running on port ${running}`,
  );
  lines.push(`Paired devices: ${devices}`);
  if (status.tailscale && status.tailscale.state !== 'ready') {
    lines.push(tailscaleProblem(status.tailscale));
  }
  if (tailscale) lines.push(LEDGER_NOTE);
  return lines.join('\n');
}

const phoneStatusCommand: Command = {
  name: 'phone status',
  summary:
    'Show how a phone reaches this computer: the transport (local network or Tailscale), its URL, whether Otea answers there, and the paired devices',
  args: [],
  options: { port: {} },
  execute: ({ option, tailscale, probe }) =>
    withMachine(async (machine) => {
      const port = portToOpen(option('port'));
      const running = readServeFile(oteaHome())?.port;
      const urls = phoneSettings(machine).transport === 'lan' ? await lanUrls(port) : [];
      const status = await phoneStatus(machine, { port, lanUrls: urls, tailscale, probe });
      const devices = listDevices(machine).length;
      const open = lanOpen(machine);
      return {
        data: { ...status, lanOpen: open, port, running: running !== undefined, devices },
        text: statusText(status, { running, devices, open }),
      };
    }),
};

// Opens or closes the local network on the otea serve its record names, as Settings › Phone does:
// from this computer, signed in with a session of its own that it closes when done. It keeps the
// choice itself. Says 'down' when this home's server is not there (a serve file left behind), so the
// choice is kept here instead. It signs in only to a server that runs and has shown it holds this
// home's key (probe.ts).
async function tellRunning(running: ServeInfo, open: boolean): Promise<'done' | 'down'> {
  const token = readUiToken(oteaHome());
  if (!token || !processAlive(running.pid)) return 'down';
  const { port } = running;
  const failed = (why: string) =>
    new CommandFailure(
      'transport_unavailable',
      `The otea serve on port ${port} could not ${open ? 'open' : 'close'} the local network: ${why}`,
    );
  const probe = await probeServer(port, token);
  if (probe === 'slow') throw failed('it did not answer in time; try again');
  if (probe === 'unproven' && !running.proves) {
    throw failed(
      `it is from an older Otea, or is another program. End an older one with otea serve stop${running.owner === 'desktop' ? ' --force' : ''}, then start Otea again`,
    );
  }
  if (probe !== 'ours') return 'down';
  const base = `http://127.0.0.1:${port}`;
  let cookie: string | undefined;
  try {
    cookie = await signInByLink(base, oteaHome(), COMMAND_AGENT, { as: 'command' });
    const response = await fetch(`${base}/api/lan/${open ? 'open' : 'close'}`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      await response.body?.cancel();
      return 'done';
    }
    const body = (await response.json().catch(() => undefined)) as
      | { error?: { message?: string } }
      | undefined;
    throw failed(body?.error?.message ?? `HTTP ${response.status}`);
  } catch (error) {
    if (error instanceof CommandFailure) throw error;
    if (error instanceof SignInRefused) throw failed(error.message);
    return 'down';
  } finally {
    if (cookie !== undefined) await endProgramSession(base, cookie);
  }
}

// Keeps the choice, on the running otea serve when there is one; says where it stands.
async function keepLan(machine: DatabaseSync, open: boolean): Promise<string> {
  const running = readServeFile(oteaHome());
  const told = running === undefined ? 'down' : await tellRunning(running, open);
  if (told === 'done') {
    return open
      ? `The otea serve on port ${running?.port} is open to it now, for every project it serves, and it starts open from now on.`
      : `The otea serve on port ${running?.port} stopped listening on the network.`;
  }
  setLanOpen(machine, open);
  return open
    ? 'Otea is not running: the next otea serve starts open to it.'
    : 'Otea is not running; the next otea serve answers this computer only.';
}

// On Linux, the line about a firewall that may hold the phone back (core/firewall.ts).
function linuxFirewall(port: number): string[] {
  const view = firewallNow(port);
  return view ? firewallText(view) : [];
}

const phoneLan: Command = {
  name: 'phone lan',
  summary:
    'Pair phones over the local network (the default): plain HTTP to this computer; --open opens it to phones now and for every otea serve after (the same as Settings > Phone), --close closes it again',
  args: [],
  options: { open: { flag: true }, close: { flag: true } },
  execute: async (input) => {
    const { flag } = input;
    // Who may reach this computer's Otea is the person's to choose (person-only.ts).
    await personOnly(input, 'otea phone lan', 'changes how phones reach this computer');
    return withMachine(async (machine) => {
      if (flag('open') && flag('close')) {
        throw new UsageError('--open cannot be combined with --close');
      }
      if (flag('close')) {
        const lines = [
          'Otea is closed to the local network.',
          await keepLan(machine, false),
          'Paired phones stay paired; they reach Otea again once it is open.',
        ];
        return { data: { ...phoneSettings(machine), lanOpen: false }, text: lines.join('\n') };
      }
      const running = readServeFile(oteaHome())?.port;
      const was = phoneSettings(machine);
      const settings = choosePhoneTransport(machine, { transport: 'lan', tailscaleHost: null });
      const kept = flag('open') ? await keepLan(machine, true) : undefined;
      const open = lanOpen(machine);
      const lines = [
        open
          ? 'Phones now pair over the local network, and Otea is open to it.'
          : 'Phones now pair over the local network. Open Otea to it with otea phone lan --open, or in Settings > Phone.',
        ...(kept === undefined ? [] : [kept]),
        ...(kept !== undefined && process.platform === 'win32'
          ? ['Windows may ask once to let Otea through its firewall; Otea never changes it itself.']
          : []),
        ...(kept !== undefined && running !== undefined ? linuxFirewall(running) : []),
        ...(was.tailscaleHost
          ? [
              `tailscale serve may still forward https://${was.tailscaleHost} to this computer; Otea no longer answers through it. Stop it with: tailscale serve --https=443 off`,
            ]
          : []),
      ];
      return { data: { ...settings, lanOpen: open }, text: lines.join('\n') };
    });
  },
};

const phoneTailscale: Command = {
  name: 'phone tailscale',
  summary:
    'Pair phones through Tailscale: checks the tailscale CLI, its login, MagicDNS and HTTPS certificates, then runs tailscale serve so https://<machine>.<tailnet>.ts.net reaches Otea from your own devices anywhere; installs nothing, --login runs tailscale up',
  args: [],
  options: { port: {}, login: { flag: true } },
  execute: async (input) => {
    const { option, flag, tailscale } = input;
    await personOnly(input, 'otea phone tailscale', 'opens Otea to your Tailscale network');
    return withMachine(async (machine) => {
      const port = portToOpen(option('port'));
      const check = await switchToTailscale(machine, tailscale, port, { login: flag('login') });
      if (check.state !== 'ready') {
        throw new CommandFailure('transport_unavailable', tailscaleProblem(check));
      }
      const running = readServeFile(oteaHome())?.port;
      const lines = [
        `Tailscale ready: ${check.url} forwards to Otea on port ${port} (tailscale serve: your tailnet only, never funnel).`,
        'Phones now pair through Tailscale; the pairing code, device tokens and what a phone may do are the same.',
        ...PHONE_STEPS,
        ...(running === port ? [] : [`Start otea serve --port ${port} for the phone to reach it.`]),
        LEDGER_NOTE,
      ];
      return { data: { transport: 'tailscale', url: check.url, port }, text: lines.join('\n') };
    });
  },
};

const phoneRelay: Command = {
  name: 'phone relay',
  summary: 'Pair phones through the Otea relay, a future service: not available yet',
  args: [],
  options: {},
  execute: () => {
    throw new CommandFailure('transport_unavailable', RELAY_UNAVAILABLE);
  },
};

export const PHONE_COMMANDS: readonly Command[] = [
  phoneStatusCommand,
  phoneLan,
  phoneTailscale,
  phoneRelay,
];
