import { describe, expect, it } from 'vitest';
import { busyCores, committableFrom, freeFromVmStat } from './turns-computer.ts';

describe('what the computer says it is doing', () => {
  it('counts the cores busy between two readings of their times', () => {
    expect(busyCores({ total: 1000, idle: 500 }, { total: 2000, idle: 750 }, 8)).toBe(6);
    // No time passed, or a clock that went back: nothing was read.
    expect(busyCores({ total: 2000, idle: 750 }, { total: 2000, idle: 750 }, 8)).toBeUndefined();
  });

  it('counts as free on a Mac what it can give back, not only what is empty', () => {
    const vmStat = [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                               65536.',
      'Pages active:                            900000.',
      'Pages inactive:                          131072.',
      'Pages speculative:                        32768.',
      'Pages purgeable:                          32768.',
    ].join('\n');
    expect(freeFromVmStat(vmStat)).toBe(4);
    expect(freeFromVmStat('something else')).toBeUndefined();
  });

  it('reads what can still be committed on Linux only where the system holds it to a limit', () => {
    const meminfo = 'CommitLimit:    33554432 kB\nCommitted_AS:   16777216 kB\n';
    expect(committableFrom(meminfo, '2\n')).toBe(16);
    expect(committableFrom(meminfo, '0\n')).toBeUndefined();
    expect(committableFrom('MemTotal: 5 kB', '2')).toBeUndefined();
  });
});
