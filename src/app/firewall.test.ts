import { describe, expect, it } from 'vitest';
import type { FirewallRead } from '../core/firewall.ts';
import { firewallNow, unitState } from './firewall.ts';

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

describe('looking once a minute', () => {
  it('asks the machine once, again after a minute or for another port, and never off Linux', () => {
    let asked = 0;
    const read: FirewallRead = {
      unit: () => {
        asked += 1;
        return 'unknown';
      },
      ufwConf: () => undefined,
    };
    firewallNow(4400, 1_000_000, 'linux', read);
    const once = asked;
    expect(once).toBeGreaterThan(0);
    firewallNow(4400, 1_030_000, 'linux', read);
    expect(asked).toBe(once);
    firewallNow(4400, 1_061_000, 'linux', read);
    expect(asked).toBeGreaterThan(once);
    const twice = asked;
    firewallNow(4500, 1_062_000, 'linux', read);
    expect(asked).toBeGreaterThan(twice);
    const before = asked;
    expect(firewallNow(4400, 5_000_000, 'win32', read)).toBeNull();
    expect(firewallNow(4400, 5_000_000, 'darwin', read)).toBeNull();
    expect(asked).toBe(before);
  });
});
