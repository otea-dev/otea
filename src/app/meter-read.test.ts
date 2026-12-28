import { describe, expect, it } from 'vitest';
import {
  type Measured,
  parseNvidia,
  parseProc,
  parsePs,
  parseWindows,
  type Snapshot,
  usage,
} from './meter-read.ts';

// What each system says, as it was read from real ones (Windows 11 in Spanish, Linux in WSL), and
// what is taken from it. The macOS lines follow the format of its ps: none was at hand.

const tabbed = (lines: string): string[] =>
  lines
    .trim()
    .split('\n')
    .map((line) => line.trim().replaceAll(' | ', '\t'));

// Two readings of the reader kept open on Windows, 3.1 s apart (a few of their lines).
const WINDOWS_FIRST = tabbed(`
  P | 12144 | 6176 | 104522187500 | 210337792 | 134426266471371231 | explorer
  P | 4 | 0 | 728723437500 | 16384 | 134426266256965157 | system
  P | 44252 | 36568 | 105781250 | 163270656 | 134428864123213499 | node#8
  T | 134428864467141524
  G | -45695051614 | pid_19592_luid_0x00000000_0x0001781A_phys_0_eng_0_engtype_3D
  G | 347255915 | pid_19592_luid_0x00000000_0x0001781A_phys_0_eng_1_engtype_Copy
  U | 134428864467521969
`);
const WINDOWS_SECOND = tabbed(`
  P | 12144 | 6176 | 104522187500 | 210337792 | 134426266471371231 | explorer
  P | 4 | 0 | 728730468750 | 16384 | 134426266256965157 | system
  P | 44252 | 36568 | 120312500 | 165949440 | 134428864123213499 | node#9
  T | 134428864498171175
  G | -45695051614 | pid_19592_luid_0x00000000_0x0001781A_phys_0_eng_0_engtype_3D
  G | 347255915 | pid_19592_luid_0x00000000_0x0001781A_phys_0_eng_1_engtype_Copy
  U | 134428864498321543
`);

const process = (measured: Measured, pid: number) =>
  measured.processes?.find((each) => each.pid === pid);

// The second reading's counters moved on by these much (100 ns).
const busier = (snapshot: Snapshot, moved: Record<string, number>): Snapshot => ({
  ...snapshot,
  engines: {
    at: snapshot.engines?.at ?? 0,
    list: (snapshot.engines?.list ?? []).map((each) => ({
      ...each,
      busyMs: each.busyMs + (moved[each.engine] ?? 0),
    })),
  },
});

describe('what Windows says', () => {
  const first = parseWindows(WINDOWS_FIRST);
  const second = parseWindows(WINDOWS_SECOND);

  it('reads each process: its parent, when it started, its own memory and its name', () => {
    expect(first.processes?.list[2]).toEqual({
      pid: 44252,
      parent: 36568,
      name: 'node',
      cpuMs: 10578.125,
      ramGb: 163270656 / 2 ** 30,
      started: 1798412812321,
    });
  });

  it('counts the cores each kept busy between two readings, whatever its name by then', () => {
    const measured = usage(first, second);
    expect(process(measured, 44252)?.cores).toBeCloseTo(1453.125 / 3102.9651, 4);
    expect(process(measured, 4)?.cores).toBeCloseTo(703.125 / 3102.9651, 4);
    expect(process(measured, 12144)?.cores).toBe(0);
    // With nothing to compare with, nothing is said of the processor.
    expect(process(usage(undefined, first), 44252)).not.toHaveProperty('cores');
    expect(usage(undefined, first).cards).toBeUndefined();
  });

  it('counts all the time of a process that started since the last reading', () => {
    // Born a second after the first reading (134428864467141524), with 1.5 s of processor time.
    const born = 'P | 777 | 44252 | 15000000 | 4096 | 134428864477141524 | node';
    const measured = usage(first, parseWindows([...tabbed(born), ...WINDOWS_SECOND]));
    expect(process(measured, 777)?.cores).toBeCloseTo(1500 / 3102.9651, 4);
  });

  it('counts the cores a turn\u2019s job kept busy, programs that already ended included', () => {
    const with_ = (lines: string[], total: number) =>
      parseWindows([...lines, `J\t3\t${total}`, 'J\t4\t10000']);
    const before = with_(WINDOWS_FIRST, 20_000_000);
    const after = with_(WINDOWS_SECOND, 50_000_000);
    const passed = (after.processes?.at ?? 0) - (before.processes?.at ?? 0);
    // 3 s of processor between the two.
    expect(usage(before, after).jobs?.get(3)).toBeCloseTo(3000 / passed, 5);
    expect(usage(before, after).jobs?.get(4)).toBe(0);
    // Nothing to compare a job with that was not there before.
    expect(usage(first, after).jobs?.size ?? 0).toBe(0);
  });

  it('takes an id handed out again for another process', () => {
    const list = first.processes?.list.map((each) =>
      each.pid === 44252 ? { ...each, started: (each.started as number) - 60_000 } : each,
    );
    const before = { processes: { at: first.processes?.at as number, list: list ?? [] } };
    // It started before the last reading and was not in it: unknown.
    const old = second.processes?.list.map((each) =>
      each.pid === 44252 ? { ...each, started: (each.started as number) - 30_000 } : each,
    );
    const later = { processes: { at: second.processes?.at as number, list: old ?? [] } };
    expect(process(usage(before, later), 44252)).not.toHaveProperty('cores');
  });

  it('gives each card its busiest engine, never the sum, and each process its part of it', () => {
    expect(usage(first, second).cards).toEqual([{ total: 0, byPid: new Map() }]);
    const passed = (second.engines?.at as number) - (first.engines?.at as number);
    const [card] =
      usage(first, busier(second, { eng_0_engtype_3D: passed / 2, eng_1_engtype_Copy: passed / 5 }))
        .cards ?? [];
    expect(card?.total).toBeCloseTo(50, 6);
    expect(card?.byPid?.get(19592)).toBeCloseTo(50, 6);
  });

  it('says nothing of a card where no counter of one was read', () => {
    const without = parseWindows(WINDOWS_FIRST.filter((line) => !/^[GU]\t/.test(line)));
    expect(without.engines).toBeUndefined();
    expect(usage(without, without).cards).toBeUndefined();
  });
});

describe('what Linux says', () => {
  // A node with 57 MB of its own, having used 1.77 s of processor time.
  const STAT =
    '15292 (node) S 15291 15291 15291 34816 15291 4194560 15192 0 3 0 173 4 0 0 20 0 7 0 25991463 1087471616 24768 18446744073709551615 14905344 54527057 140723110966048 0 0 0 0 16781312 17922 0 0 0 17 8 0 0 0 0 0 112302304 112483184 574533632 140723110972861 140723110972969 140723110972969 140723110973418 0';
  const STATUS = 'Name:\tnode\nVmRSS:\t   99072 kB\nRssAnon:\t   57408 kB\nRssFile:\t   41664 kB\n';

  it('reads a process and counts only the memory that is its own', () => {
    expect(parseProc(STAT, STATUS, 1798152967000)).toEqual({
      pid: 15292,
      parent: 15291,
      name: 'node',
      started: 1798152967000 + 259914630,
      cpuMs: 1770,
      ramGb: 57408 / 2 ** 20,
    });
  });

  it('keeps a name with spaces and parentheses, and says no memory where there is none', () => {
    const stat =
      '2 (init-systemd(au) S 1 0 0 0 -1 4194624 8057 4778 0 555 2 68 2 9 20 0 2 0 880 3133440 384';
    const proc = parseProc(stat, 'Name:\tinit-systemd(au\n', 0);
    expect(proc).toMatchObject({ pid: 2, parent: 1, name: 'init-systemd(au', cpuMs: 700 });
    expect(proc).not.toHaveProperty('ramGb');
  });
});

describe('what macOS says', () => {
  it('reads processor time in either shape and resident memory', () => {
    const list = parsePs(
      [
        '  501     1 204800   3:02.50 Mon Dec 28 10:00:05 2026 /Applications/My App.app/Contents/MacOS/My App',
        '  502   501   1024 1-02:00:01 Mon Dec 28 10:00:06 2026 node',
        'ps: something else',
      ].join('\n'),
    );
    expect(list).toEqual([
      {
        pid: 501,
        parent: 1,
        name: 'My App',
        cpuMs: 182_500,
        ramGb: 204800 / 2 ** 20,
        started: Date.parse('2026-12-28T10:00:05Z'),
      },
      expect.objectContaining({ pid: 502, parent: 501, name: 'node', cpuMs: 93_601_000 }),
    ]);
  });
});

describe('what nvidia-smi says', () => {
  const PMON = [
    '# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command ',
    '# Idx           #    C/G      %      %      %      %      %      %    name ',
    '    0       1234      C     45     10      -      -      -      -    python',
    '    0       5678      G      5      2      -      -      -      -    Xorg',
    '    1          -      -      -      -      -      -      -      -    -',
  ].join('\n');

  it('takes each card with what each process has of it', () => {
    expect(parseNvidia('0, 52\n1, 0\n', PMON)).toEqual([
      {
        total: 52,
        byPid: new Map([
          [1234, 45],
          [5678, 5],
        ]),
      },
      // Idle, so none of it is anyone's.
      { total: 0, byPid: new Map() },
    ]);
  });

  it('reads a real one with a card busy and no process it names', () => {
    const pmon = [
      '# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command ',
      '# Idx           #    C/G      %      %      %      %      %      %    name ',
      '    0          -     -      -      -      -      -      -      -    -',
    ].join('\n');
    // Whose the 52 % is it does not say: no part is given, rather than none of it for the agents.
    expect(parseNvidia('0, 52\n', pmon)).toEqual([{ total: 52 }]);
    expect(parseNvidia('0, 0\n', pmon)).toEqual([{ total: 0, byPid: new Map() }]);
  });

  it('leaves out a card it gives no number for, and the parts where it gives none', () => {
    expect(parseNvidia('0, [Unknown Error]\n1, 7\n', undefined)).toEqual([{ total: 7 }]);
    expect(parseNvidia('0, [N/A]\n', undefined)).toBeUndefined();
  });
});
