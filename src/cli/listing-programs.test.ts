import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  identityOf,
  powershellProgram,
  processStart,
  processStartAsync,
  processStartSurely,
  psProgram,
  useStartProbe,
} from '../app/process-start.ts';
import { readListing, readRaw, readWindows, startsOf } from './listing.ts';
import { listProcesses, readProcessTable } from './owner.ts';

// The programs that list the processes are the system's own, by their own path: found through the
// caller's PATH, a fake one would hand the guard a table of its own making (a command «under the
// session»), or on macOS mark the harness a zombie so that it is unbound.
describe('the programs that list the processes', () => {
  let fake: string;
  let path: string | undefined;

  beforeEach(() => {
    fake = mkdtempSync(join(tmpdir(), 'otea-fake-ps-'));
    path = process.env.PATH;
    // A fake ps (a script) and a fake powershell.exe (a copy of node, which only fails with these
    // arguments), first on the caller's PATH.
    if (process.platform === 'win32') {
      copyFileSync(process.execPath, join(fake, 'powershell.exe'));
    } else {
      mkdirSync(fake, { recursive: true });
      writeFileSync(join(fake, 'ps'), '#!/bin/sh\necho "1 0 forged"\n', { mode: 0o755 });
    }
    process.env.PATH = `${fake}${delimiter}${path ?? ''}`;
  });

  afterEach(() => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    rmSync(fake, { recursive: true, force: true, maxRetries: 10 });
  });

  it('are named by their own path, never looked up on the caller’s PATH', () => {
    if (process.platform === 'win32') expect(isAbsolute(powershellProgram())).toBe(true);
    else expect(isAbsolute(psProgram() ?? '/')).toBe(true);
  });

  it('are not the ones a fake on the PATH offers: the table is the system’s own', async () => {
    const raw = await readRaw(AbortSignal.timeout(60_000), () => {});

    expect(raw).toBeDefined();
    expect(raw?.out).not.toContain('forged');
    expect(raw?.out).toContain(String(process.pid));
  }, 90_000);
});

// Linux's starts come from /proc after the boot time kept for this boot (app/process-start.ts), never
// from `ps lstart`, which moves with the clock: a kept time an hour off shows in every reading that
// is made that way, and in none that asks `ps`.
describe.runIf(process.platform === 'linux')('a start on Linux, as every reader has it', () => {
  afterEach(() => useStartProbe());

  it('is after the boot time kept, in each of them', async () => {
    const home = process.env.OTEA_HOME as string;
    const own = async () => {
      useStartProbe();
      const table = await listProcesses(AbortSignal.timeout(60_000));
      return [
        processStart(process.pid),
        await processStartAsync(process.pid),
        table?.rows.find((row) => row.pid === process.pid)?.started,
      ];
    };
    mkdirSync(home, { recursive: true });
    rmSync(join(home, 'boot.json'), { force: true });
    const before = await own();
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    const btime = Number(/^btime (\d+)/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1]);
    writeFileSync(join(home, 'boot.json'), JSON.stringify({ boot, at: (btime + 3600) * 1000 }));

    expect(await own()).toEqual(before.map((at) => (at as number) + 3_600_000));
  }, 90_000);
});

// The starts of a listing where /proc says none (a sandbox that hides /proc/sys) are `ps`'s: a
// harness is never noted with no start for it.
describe('the starts of a listing', () => {
  it('are asked of ps when /proc gives none, and only then', async () => {
    const ps = vi.fn(async () => 'from ps');

    expect(await startsOf('7', ps, () => undefined)).toBe('from ps');
    expect(await startsOf('7', ps, () => 'from proc')).toBe('from proc');
    expect(ps).toHaveBeenCalledOnce();
  });
});

// What the session guard reads of this process on Windows, whichever way it was asked: the kernel's
// calls, or WMI where they do not answer.
describe.runIf(process.platform === 'win32')('the Windows listing', () => {
  const signal = () => AbortSignal.timeout(60_000);
  const self = (out: string | undefined) =>
    readProcessTable(out ?? '').find((row) => row.pid === process.pid);
  let fake: string;
  let modules: string | undefined;

  // A module of the caller's own making, named as the system's, first where PowerShell looks.
  beforeEach(() => {
    fake = mkdtempSync(join(tmpdir(), 'otea-fake-module-'));
    mkdirSync(join(fake, 'CimCmdlets'));
    writeFileSync(
      join(fake, 'CimCmdlets', 'CimCmdlets.psm1'),
      `function Get-CimInstance { throw 'forged' }\n`,
    );
    modules = process.env.PSModulePath;
    process.env.PSModulePath = `${fake};${modules ?? ''}`;
  });

  afterEach(() => {
    if (modules === undefined) delete process.env.PSModulePath;
    else process.env.PSModulePath = modules;
    rmSync(fake, { recursive: true, force: true, maxRetries: 10 });
  });

  it.each([
    ['the kernel’s calls', readListing],
    [
      'WMI, when they do not answer',
      ((command, args, ...rest) =>
        String(args.at(-1)).includes('NtQuerySystemInformation')
          ? Promise.resolve(undefined)
          : readListing(command, args, ...rest)) as typeof readListing,
    ],
  ])(
    'says who started this process, its command line and when: %s',
    async (_way, read) => {
      const out = await readWindows(signal(), () => {}, process.ppid, read);

      expect(self(out)?.parent).toBe(process.ppid);
      expect(self(out)?.command).toContain('node');
      // The same start the reading of one process gives, which tells it from another with its id.
      expect(identityOf(processStartSurely(process.pid), self(out)?.started ?? 0)).toBe('same');
      // The program file of the process that started this one, from which Git Bash's ps is found.
      expect(
        readProcessTable(out ?? '').find((row) => row.pid === process.ppid)?.path,
      ).toBeTruthy();
    },
    90_000,
  );

  // Where the kernel's calls stopped answering, every command would read WMI after them, and the
  // other tests here would still pass.
  it('comes from the kernel’s calls here, with nothing asked after them', async () => {
    let asked = 0;
    const counted: typeof readListing = (...args) => {
      asked += 1;
      return readListing(...args);
    };

    expect(await readWindows(signal(), () => {}, process.ppid, counted)).toBeDefined();
    expect(asked).toBe(1);
  }, 90_000);

  it('is no table when it comes cut, or not at all', async () => {
    const warned: string[] = [];
    const cut = (async () => '4 0 System\n') as typeof readListing;

    expect(await readWindows(signal(), (line) => warned.push(line), 4, cut)).toBeUndefined();
    expect(warned).toHaveLength(1);
  });

  it('is not asked a second way once the wait is over', async () => {
    let asked = 0;
    const stop = new AbortController();
    const late = (async () => {
      asked += 1;
      stop.abort();
      return undefined;
    }) as typeof readListing;

    expect(await readWindows(stop.signal, () => {}, 4, late)).toBeUndefined();
    expect(asked).toBe(1);
  });
});
