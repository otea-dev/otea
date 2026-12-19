// What Otea says on Linux when the phone times out, beside the pairing QR and in the terminal. Many
// Linux computers drop what comes in (ufw on CachyOS and Ubuntu, firewalld on Fedora), and a phone
// that reaches nothing looks the same as a firewall that holds it. Otea never runs these commands
// and never changes the firewall: it says «may», with the real port and the command to copy.
// What it knows without root is only what a service says to anyone (`systemctl is-active`) and what
// a world-readable file says; where that is not certain, nothing is said of this computer.

// What the pairing view and the terminal carry: the port the server really listens on, and which of
// the two firewalls Otea is certain are on here. `false` is «not known to be on», never «off».
export type FirewallView = { port: number; ufw: boolean; firewalld: boolean };

export const ufwCommand = (port: number): string => `sudo ufw allow ${port}/tcp`;
export const firewalldCommand = (port: number): string =>
  `sudo firewall-cmd --add-port=${port}/tcp --permanent && sudo firewall-cmd --reload`;

// How a service answered `systemctl is-active <name>`: `active`, anything else it said, or nothing
// (no systemd, a timeout, no such command): the last is not an answer.
export type UnitState = 'active' | 'other' | 'unknown';

export type FirewallRead = {
  unit(name: 'ufw' | 'firewalld'): UnitState;
  // /etc/ufw/ufw.conf, readable by anyone; undefined when it cannot be read.
  ufwConf(): string | undefined;
};

// Only on Linux, and only with a real port. ufw counts as on when its service runs and its own
// configuration says ENABLED=yes (the service alone also runs with it off); firewalld, when its service runs.
export function firewallView(
  platform: string,
  port: number,
  read: FirewallRead,
): FirewallView | null {
  if (platform !== 'linux' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const enabled = /^\s*ENABLED\s*=\s*yes\s*$/im.test(read.ufwConf() ?? '');
  return {
    port,
    ufw: enabled && read.unit('ufw') === 'active',
    firewalld: read.unit('firewalld') === 'active',
  };
}

// The commands worth showing: the ones for the firewall known to be on here, else both.
export function firewallCommands(view: FirewallView): { ufw?: string; firewalld?: string } {
  const known = view.ufw || view.firewalld;
  return {
    ...(!known || view.ufw ? { ufw: ufwCommand(view.port) } : {}),
    ...(!known || view.firewalld ? { firewalld: firewalldCommand(view.port) } : {}),
  };
}

// The terminal's words (the desk's are in its own language, from the same view and commands).
export function firewallText(view: FirewallView): string[] {
  const { ufw, firewalld } = firewallCommands(view);
  const both = ufw !== undefined && firewalld !== undefined;
  const parts = [
    ...(ufw ? [`${view.ufw ? 'ufw is on here: ' : both ? 'ufw: ' : ''}${ufw}`] : []),
    ...(firewalld
      ? [`${view.firewalld ? 'firewalld is on here: ' : both ? 'firewalld: ' : ''}${firewalld}`]
      : []),
  ];
  return [
    `If the phone does not arrive, this computer's firewall may be blocking port ${view.port} (Otea never changes it): ${parts.join(' · ')}`,
    'A guest network, or one that keeps devices apart, can stop it too.',
  ];
}
