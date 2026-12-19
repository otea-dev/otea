import { describe, expect, it } from 'vitest';
import type { FirewallRead } from '../core/firewall.ts';
import {
  firewallAsked,
  firewallKept,
  forgetFirewall,
  unitStateAsync,
  unitState,
} from './firewall.ts';
import type { FirewallView } from '../core/firewall.ts';

describe('what a service says', () => {
  it('reads active, another state, and no answer apart', () => {
    expect(unitState('ufw', () => 'active\n')).toBe('active');
    expect(unitState('ufw', () => 'inactive\n')).toBe('other');
    const exit3 = Object.assign(new Error('exit 3'), { status: 3, stdout: 'inactive\n' });
    expect(
      unitState('ufw', () => {
        throw exit3;
      }),
    ).toBe('other');
    const exit4 = Object.assign(new Error('exit 4'), { status: 4, stdout: 'inactive\n' });
    expect(
      unitState('ufw', () => {
        throw exit4;
      }),
    ).toBe('other');
    // No systemctl, a timeout, a kill: nothing was said, which is not «not active».
    for (const error of [
      Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
      Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT', status: null, stdout: '' }),
      Object.assign(new Error('x'), { status: 1, stdout: '' }),
    ]) {
      expect(
        unitState('ufw', () => {
          throw error;
        }),
      ).toBe('unknown');
    }
  });
});

describe('what a service says, asked without blocking', () => {
  it('reads active, another state, and no answer apart', async () => {
    expect(await unitStateAsync('ufw', async () => 'active\n')).toBe('active');
    expect(await unitStateAsync('ufw', async () => 'inactive\n')).toBe('other');
    const exit3 = Object.assign(new Error('exit 3'), { code: 3, stdout: 'inactive\n' });
    expect(await unitStateAsync('ufw', () => Promise.reject(exit3))).toBe('other');
    for (const error of [
      Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
      Object.assign(new Error('timeout'), { code: null, killed: true, stdout: '' }),
      Object.assign(new Error('x'), { code: 1, stdout: '' }),
    ]) {
      expect(await unitStateAsync('ufw', () => Promise.reject(error))).toBe('unknown');
    }
  });
});

describe('the server asks once, without waiting, and keeps it minutes', () => {
  const view = (port: number): FirewallView => ({ port, ufw: true, firewalld: false });

  it('answers at once with what it has, looks behind it, and looks again only after five minutes', async () => {
    forgetFirewall();
    let asked = 0;
    let release: (v: FirewallView | null) => void = () => {};
    const look = (port: number) => {
      asked += 1;
      return new Promise<FirewallView | null>((resolve) => {
        release = () => resolve(view(port));
      });
    };
    // Nothing known yet: null at once while the look is still going (a call that waited would hang here).
    expect(firewallKept(4400, 1_000_000, 'linux', look)).toBeNull();
    expect(firewallKept(4400, 1_001_000, 'linux', look)).toBeNull();
    expect(asked).toBe(1);
    release(null);
    await firewallAsked();
    expect(firewallKept(4400, 1_002_000, 'linux', look)).toEqual(view(4400));
    expect(firewallKept(4400, 1_000_000 + 4 * 60_000, 'linux', look)).toEqual(view(4400));
    expect(asked).toBe(1);
    // Stale: the old answer still comes at once, and one new look starts.
    expect(firewallKept(4400, 1_000_000 + 6 * 60_000, 'linux', look)).toEqual(view(4400));
    expect(asked).toBe(2);
    release(null);
    await firewallAsked();
  });

  it('never asks off Linux, and a new port is not answered with the old one’s', async () => {
    forgetFirewall();
    let asked = 0;
    const look = async (port: number) => {
      asked += 1;
      return view(port);
    };
    expect(firewallKept(4400, 1, 'win32', look)).toBeNull();
    expect(firewallKept(4400, 1, 'darwin', look)).toBeNull();
    expect(asked).toBe(0);
    firewallKept(4400, 1, 'linux', look);
    await firewallAsked();
    expect(firewallKept(4500, 2, 'linux', look)).toBeNull();
    await firewallAsked();
    expect(firewallKept(4500, 3, 'linux', look)).toEqual(view(4500));
  });
});
