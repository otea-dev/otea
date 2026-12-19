import { describe, expect, it } from 'vitest';
import {
  type FirewallRead,
  firewallCommands,
  firewallText,
  firewallView,
  type UnitState,
} from './firewall.ts';

const read = (
  units: Partial<Record<'ufw' | 'firewalld', UnitState>>,
  conf?: string,
): FirewallRead => ({
  unit: (name) => units[name] ?? 'unknown',
  ufwConf: () => conf,
});

describe('what Otea knows of the firewall without root', () => {
  it('says nothing anywhere but Linux, or without a real port', () => {
    expect(firewallView('win32', 4400, read({ ufw: 'active' }, 'ENABLED=yes'))).toBeNull();
    expect(firewallView('darwin', 4400, read({}))).toBeNull();
    expect(firewallView('linux', 0, read({}))).toBeNull();
    expect(firewallView('linux', 70000, read({}))).toBeNull();
  });

  it('takes ufw as on only when its service runs and its own file says ENABLED=yes', () => {
    const on = 'ENABLED=yes\nLOGLEVEL=low\n';
    expect(firewallView('linux', 4400, read({ ufw: 'active' }, on))).toEqual({
      port: 4400,
      ufw: true,
      firewalld: false,
    });
    // The service also runs with ufw turned off: that is not «on».
    expect(firewallView('linux', 4400, read({ ufw: 'active' }, 'ENABLED=no\n'))?.ufw).toBe(false);
    // A file that cannot be read, or a service that gave no answer: not known.
    expect(firewallView('linux', 4400, read({ ufw: 'active' }, undefined))?.ufw).toBe(false);
    expect(firewallView('linux', 4400, read({ ufw: 'unknown' }, on))?.ufw).toBe(false);
    expect(firewallView('linux', 4400, read({ ufw: 'other' }, on))?.ufw).toBe(false);
  });

  it('takes firewalld as on only when its service runs', () => {
    expect(firewallView('linux', 4400, read({ firewalld: 'active' }))?.firewalld).toBe(true);
    expect(firewallView('linux', 4400, read({ firewalld: 'other' }))?.firewalld).toBe(false);
    expect(firewallView('linux', 4400, read({}))?.firewalld).toBe(false);
  });

  it('carries the real port, not 4400', () => {
    expect(firewallView('linux', 4721, read({}))?.port).toBe(4721);
  });
});

describe('what it says', () => {
  it('names the port in both commands when nothing is known, and says may', () => {
    const view = { port: 4721, ufw: false, firewalld: false };
    expect(firewallCommands(view)).toEqual({
      ufw: 'sudo ufw allow 4721/tcp',
      firewalld: 'sudo firewall-cmd --add-port=4721/tcp --permanent && sudo firewall-cmd --reload',
    });
    const [line, other] = firewallText(view);
    expect(line).toContain('may be blocking port 4721');
    expect(line).toContain('ufw: sudo ufw allow 4721/tcp');
    expect(line).toContain('firewalld: sudo firewall-cmd --add-port=4721/tcp');
    expect(line).not.toContain('is on here');
    expect(other).toContain('guest network');
  });

  it('gives only the firewall it is certain is on, and says so', () => {
    const ufw = { port: 4400, ufw: true, firewalld: false };
    expect(firewallCommands(ufw)).toEqual({ ufw: 'sudo ufw allow 4400/tcp' });
    expect(firewallText(ufw)[0]).toContain('ufw is on here: sudo ufw allow 4400/tcp');
    expect(firewallText(ufw)[0]).not.toContain('firewall-cmd');
    const firewalld = { port: 4400, ufw: false, firewalld: true };
    expect(Object.keys(firewallCommands(firewalld))).toEqual(['firewalld']);
    expect(firewallText(firewalld)[0]).toContain('firewalld is on here');
  });
});
