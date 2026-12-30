import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import { processAlive } from '../app/presence.ts';
import { processStart } from '../app/process-start.ts';
import {
  detachedFrom,
  harnessOf,
  isKnownHarness,
  listProcesses,
  ownerChain,
  readListing,
  readPosixTable,
  readProcessTable,
  watchOwner,
  withCommands,
  withMsysParents,
  withPosixParents,
} from './owner.ts';
import { until, untilWritten } from './testing.ts';

describe('the processes that own a command', () => {
  // Claude Code on Windows: its Bash tool runs bash, which runs the npm sh shim, which runs node.
  const windows = [
    { pid: 900, parent: 800, name: 'WindowsTerminal.exe' },
    { pid: 800, parent: 900, name: 'pwsh.exe' },
    { pid: 700, parent: 800, name: 'claude.exe' },
    { pid: 600, parent: 700, name: 'bash.exe' },
    { pid: 500, parent: 600, name: 'sh.exe' },
    { pid: 400, parent: 500, name: 'node.exe' },
  ];

  it('climbs the shells above the command up to the harness that runs them', () => {
    expect(ownerChain(windows, 500)).toEqual([500, 600, 700]);
  });

  it('stops at its parent when that is no shell', () => {
    expect(ownerChain(windows, 700)).toEqual([700]);
  });

  // The harness session is the process that lasts as long as the session: a shell, or a program
  // that only runs another for a moment (`timeout 600 otea wait`), is never it.
  it('names the harness above the shells and the wrappers of a command, never one of those', () => {
    expect(harnessOf(windows, 500)).toBe(700);
    const wrapped = [
      { pid: 700, parent: 1, name: 'claude' },
      { pid: 600, parent: 700, name: 'bash' },
      { pid: 500, parent: 600, name: 'timeout' },
    ];
    expect(harnessOf(wrapped, 500)).toBe(700);
    // A command run by the harness itself.
    expect(harnessOf(windows, 700)).toBe(700);
  });

  // A harness's command line carries the person's prompt, which may hold the separators pasted text
  // has and a JavaScript `.` does not match: the process runs and must stay listed.
  it('keeps a process whose command line holds a line or paragraph separator', () => {
    const rows = readProcessTable('700 1 claude.exe\t\tclaude "a\u2028b\u2029c"\t@5000\r\n');

    expect(rows.map((row) => row.pid)).toEqual([700]);
  });

  it('keeps the command line of ps that holds a line separator of Unicode', () => {
    const [row] = withCommands(
      [{ pid: 700, parent: 1, name: 'node' }],
      '  700 node claude.js "a\u2028b\u2029c"\n',
    );
    expect(row?.command).toBe('node claude.js "a\u2028b\u2029c"');
  });

  // On Windows npx and npm are node programs: told from the harness by their command line only.
  it('walks up past node running npx or npm, which end with the command', () => {
    const rows = readProcessTable(
      [
        '700 1 claude.exe\tC:\\bin\\claude.exe\tclaude',
        '600 700 bash.exe\tC:\\Git\\bin\\bash.exe\tbash -c otea',
        '500 600 node.exe\tC:\\node\\node.exe\t"C:\\node\\node.exe" "C:\\node\\node_modules\\npm\\bin\\npx-cli.js" otea wait',
        '400 500 sh.exe\tC:\\Git\\usr\\bin\\sh.exe\tsh -c otea wait',
      ].join('\r\n'),
    );

    expect(harnessOf(rows, 400)).toBe(700);
  });

  // A harness may run otea from a script or a task: python, uv or make end with their command, so
  // the harness is above them (adversarial review of S: the binding compares harnesses).
  it.each(['python3', 'uv', 'make', 'py'])(
    'walks up past %s, which ends with its command',
    (launcher) => {
      const rows = readProcessTable(
        [
          '700 1 claude\t/usr/bin/claude\tclaude',
          '600 700 bash\t/bin/bash\tbash -c run',
          `500 600 ${launcher}\t/usr/bin/${launcher}\t${launcher} run.py`,
          '400 500 sh\t/bin/sh\tsh -c otea say',
        ].join('\n'),
      );

      expect(harnessOf(rows, 400)).toBe(700);
    },
  );

  it('reads the start time a listing gives, to the second, and none when the system gives 0', () => {
    const rows = readProcessTable(
      '700 1 claude\t/usr/bin/claude\tclaude\t@1764237600000\n600 700 sh\t/bin/sh\tsh -c x\t@0',
    );

    expect(rows[0]).toMatchObject({ pid: 700, command: 'claude', started: 1764237600000 });
    expect(rows[1]).not.toHaveProperty('started');
    expect(rows[1]?.command).toBe('sh -c x');
  });

  it('takes node itself for the harness when it runs something that is no package runner', () => {
    const rows = readProcessTable(
      [
        '700 1 node.exe\tC:\\node\\node.exe\tnode C:\\harness\\agent.js',
        '500 700 sh.exe\tC:\\Git\\usr\\bin\\sh.exe\tsh -c otea',
      ].join('\r\n'),
    );

    expect(harnessOf(rows, 500)).toBe(700);
  });

  // A harness that is a node program (codex, gemini, opencode on Windows) carries the person's
  // prompt, or a word of its own arguments, on its command line: only the script node runs says
  // whether it is npm.
  it.each([
    ['a prompt that names npm', '"C:\\node\\node.exe" "C:\\g\\gemini.js" -p "fix the npm install"'],
    ['an argument that is npx', 'node C:\\harness\\agent.js npx'],
    ['a flag value that is yarn', 'node C:\\harness\\agent.js --pkg yarn --model x'],
    [
      'a script folder with a space',
      '"C:\\node\\node.exe" "C:\\Users\\Fede Ara\\agent\\agent.js" --use npm',
    ],
  ])('takes node for the harness when %s is only an argument', (_, command) => {
    const rows = readProcessTable(
      [
        `700 1 node.exe\tC:\\node\\node.exe\t${command}`,
        '600 700 cmd.exe\tC:\\Windows\\cmd.exe\tcmd /c otea say x',
        '500 600 node.exe\tC:\\node\\node.exe\tnode C:\\otea\\otea.mjs say x',
      ].join('\r\n'),
    );

    expect(harnessOf(rows, 600)).toBe(700);
  });

  it('still walks up past npm and npx whose script has a space in its folder', () => {
    const rows = readProcessTable(
      [
        '700 1 claude.exe\tC:\\bin\\claude.exe\tclaude',
        '600 700 bash.exe\tC:\\Git\\bin\\bash.exe\tbash -c otea',
        '500 600 node.exe\tC:\\Program Files\\nodejs\\node.exe\t"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js" otea wait',
      ].join('\r\n'),
    );

    expect(harnessOf(rows, 500)).toBe(700);
  });

  it('reads the command line the listing says, and none when it says none', () => {
    expect(
      readProcessTable('500 600 node.exe\tC:\\n\\node.exe\tnode npm-cli.js exec x\r\n'),
    ).toEqual([
      {
        pid: 500,
        parent: 600,
        name: 'node.exe',
        path: 'C:\\n\\node.exe',
        command: 'node npm-cli.js exec x',
      },
    ]);
  });

  it('reads the command line as such when no program file stands before it', () => {
    expect(readProcessTable('500 600 node.exe\t\tnode npm-cli.js\t@1700000000123\n')).toEqual([
      {
        pid: 500,
        parent: 600,
        name: 'node.exe',
        command: 'node npm-cli.js',
        started: 1700000000123,
      },
    ]);
  });

  it('names no harness when the table does not reach one', () => {
    expect(harnessOf([{ pid: 500, parent: 600, name: 'sh' }], 500)).toBeUndefined();
    expect(harnessOf([], 500)).toBeUndefined();
  });

  // A process of the system's own lasts as long as the computer: noted as an agent's session, it
  // would refuse the person for as long.
  it.each([
    [1, 'launchd'],
    [1, 'anything'],
    [812, 'systemd'],
    [812, '/sbin/init'],
    [812, 'services.exe'],
    [812, 'svchost.exe'],
    [812, 'wininit.exe'],
  ])('names no harness under the system’s own process (%i, %s)', (pid, name) => {
    const rows = [
      { pid: 500, parent: pid, name: 'sh' },
      { pid, parent: 0, name },
    ];
    expect(harnessOf(rows, 500)).toBeUndefined();
  });

  it('keeps what it found when a parent is no longer listed', () => {
    const shells = [
      { pid: 500, parent: 600, name: 'sh' },
      { pid: 600, parent: 650, name: '/bin/bash' },
    ];
    expect(ownerChain(shells, 500)).toEqual([500, 600]);
  });

  it('watches only the parent when the process table is not known', () => {
    expect(ownerChain([], 500)).toEqual([500]);
  });

  it('never climbs in a loop', () => {
    const loop = [
      { pid: 500, parent: 600, name: 'sh' },
      { pid: 600, parent: 500, name: 'bash' },
    ];
    expect(ownerChain(loop, 500)).toEqual([500, 600]);
  });

  it('reads the process table as the system lists it', () => {
    expect(readProcessTable('  400   500 node.exe\r\n 500 600 Git Bash.exe\n\nnoise\n')).toEqual([
      { pid: 400, parent: 500, name: 'node.exe' },
      { pid: 500, parent: 600, name: 'Git Bash.exe' },
    ]);
  });

  it('reads where each program lives when the listing says it', () => {
    expect(
      readProcessTable(
        '500 600 sh.exe\tC:\\Program Files\\Git\\usr\\bin\\sh.exe\r\n4 0 System\t\r\n',
      ),
    ).toEqual([
      { pid: 500, parent: 600, name: 'sh.exe', path: 'C:\\Program Files\\Git\\usr\\bin\\sh.exe' },
      { pid: 4, parent: 0, name: 'System' },
    ]);
  });

  // Linux and macOS list a process by its program only: Claude Code there is node running its
  // script, told from any node by the command line, which a second listing gives.
  it('adds the command line of each process to the rows of a system that lists the program only', () => {
    const rows = [
      { pid: 10, parent: 1, name: 'node' },
      { pid: 11, parent: 1, name: 'node' },
    ];
    const text = [
      '   10 node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js --resume',
      '   11 node server.js',
      '   12 ps -A -o pid=,args=',
    ].join('\n');

    const withCommand = withCommands(rows, text);

    expect(withCommand[0]?.command).toContain('claude-code/cli.js');
    expect(withCommand.map(({ pid }) => isKnownHarness(withCommand, pid))).toEqual([true, false]);
  });

  // G1 review: a harness known by name is the session itself; an intermediary is not.
  it('knows the harnesses by name, node running one, and never an intermediary', () => {
    const rows = [
      { pid: 1, parent: 0, name: 'claude.exe' },
      { pid: 2, parent: 0, name: 'codex' },
      {
        pid: 3,
        parent: 0,
        name: 'node.exe',
        command: 'node C:\\x\\opencode\\bin\\opencode.js run',
      },
      { pid: 4, parent: 0, name: 'node.exe', command: 'node server.js' },
      { pid: 5, parent: 0, name: 'bwrap' },
      { pid: 6, parent: 0, name: 'ssh' },
      { pid: 7, parent: 0, name: 'gemini' },
      // A system may name a node process by its thread, whatever it runs.
      {
        pid: 8,
        parent: 0,
        name: 'MainThread',
        command: 'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      },
      // The program's own words are not the harness: an intermediary that only mentions one.
      { pid: 9, parent: 0, name: 'ssh', command: 'ssh host claude --resume' },
      { pid: 10, parent: 0, name: 'node', command: 'node -e setInterval(()=>{}) claude' },
      {
        pid: 11,
        parent: 0,
        name: 'node.exe',
        command: '"C:\\Program Files\\nodejs\\node.exe" C:\\u\\codex\\bin\\codex.js',
      },
    ];

    expect(rows.map(({ pid }) => isKnownHarness(rows, pid))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
    ]);
    expect(isKnownHarness(rows, 99)).toBe(false);
  });

  // G1: a busy Windows machine lists far more than execFile's default 1 MB; the listing then failed
  // quietly and the session of an agent was never noted.
  // A command a person types has something that lasts above its shells; one whose parent ended has
  // none. The shapes below are what the real tables gave (a real detached process is in
  // person-only.test.ts).
  // Recent Node names its main thread, which is what Linux's ps prints as the program: npx was then
  // taken for the session, and a wait under it was watched through a launcher.
  it('knows npx for a launcher where the system calls every node program MainThread', () => {
    const rows = withCommands(
      readProcessTable(
        ['10 1 MainThread', '20 10 sh', '30 20 MainThread', '40 30 MainThread'].join('\n'),
      ),
      [
        '10 /usr/local/bin/node /opt/claude-code/cli.js',
        '20 sh -c npx otea wait',
        '30 /usr/local/bin/node /usr/local/lib/node_modules/npm/bin/npx-cli.js otea wait',
        '40 /usr/local/bin/node /work/otea.js wait',
      ].join('\n'),
    );

    expect(harnessOf(rows, 30)).toBe(10);
  });

  describe('a command whose parent ended', () => {
    const at = (start: number, rows: { pid: number; parent: number; name: string }[]) =>
      detachedFrom(rows, start);

    it('is not one when a terminal, a login or an ssh session stands above its shells', () => {
      expect(at(500, windows)).toBe(false);
      expect(
        at(30, [
          { pid: 1, parent: 0, name: 'systemd' },
          { pid: 20, parent: 1, name: 'sshd' },
          { pid: 30, parent: 20, name: 'bash' },
        ]),
      ).toBe(false);
    });

    it('is not one in a container whose first process is the shell', () => {
      expect(at(1, [{ pid: 1, parent: 0, name: 'bash' }])).toBe(false);
    });

    it('is one once the system hands an orphan to its own process (macOS, Linux)', () => {
      const orphan = [
        { pid: 1, parent: 0, name: 'systemd' },
        { pid: 40, parent: 1, name: 'node' },
      ];
      expect(at(1, orphan)).toBe(true);
      expect(at(1, [...orphan, { pid: 41, parent: 1, name: 'bash' }])).toBe(true);
      expect(at(41, [...orphan, { pid: 41, parent: 1, name: 'bash' }])).toBe(true);
    });

    it('is one when the parent ended and the table does not list it (Windows keeps its id)', () => {
      expect(at(900, [{ pid: 50, parent: 900, name: 'node.exe' }])).toBe(true);
      // Through a wrapper whose own parent ended.
      expect(
        at(60, [
          { pid: 60, parent: 999, name: 'nohup.exe' },
          { pid: 61, parent: 60, name: 'node.exe' },
        ]),
      ).toBe(true);
    });
  });

  describe('reading the system’s listing', () => {
    const program = (code: string) => [process.execPath, ['-e', code]] as const;

    it('reads a listing of several megabytes', async () => {
      const [command, args] = program("process.stdout.write('x'.repeat(3_000_000))");

      const out = await readListing(command, args, new AbortController().signal, () => {});

      expect(out?.length).toBe(3_000_000);
    });

    it('says what went wrong when it cannot read it, and answers nothing', async () => {
      const [command, args] = program('process.exit(3)');
      const told: string[] = [];

      const out = await readListing(command, args, new AbortController().signal, (line) =>
        told.push(line),
      );

      expect(out).toBeUndefined();
      expect(told).toHaveLength(1);
      expect(told[0]).toContain('process');
    });
  });

  describe('Git Bash on Windows', () => {
    // What Claude Code's background Bash leaves: claude.exe runs Git's bash.exe, which runs the
    // MSYS bash. That bash forks a copy (310) to run the npm shim; the copy becomes sh (320) and
    // ends at once, so Windows names a parent no longer running. sh then runs node (400), and
    // stays as its stub (500), the parent Windows gives node. Only the MSYS table links them.
    const windows = [
      { pid: 700, parent: 650, name: 'claude.exe' },
      { pid: 600, parent: 700, name: 'bash.exe' },
      { pid: 300, parent: 600, name: 'bash.exe' },
      { pid: 500, parent: 310, name: 'sh.exe' },
      { pid: 400, parent: 500, name: 'node.exe' },
    ];
    const msys = [
      '      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND',
      '     1003       1    1003        300  ?         197609 21:29:38 /usr/bin/bash',
      '     1006    1003    1003        400  ?         197609 21:29:39 /c/Program Files/nodejs/node',
      '     1009       1    1009        999  ?         197609 21:29:43 /usr/bin/ps',
    ].join('\r\n');

    it('reads the MSYS process table', () => {
      expect(readPosixTable(msys)).toEqual([
        { pid: 1003, parent: 1, winpid: 300 },
        { pid: 1006, parent: 1003, winpid: 400 },
        { pid: 1009, parent: 1, winpid: 999 },
      ]);
    });

    it('climbs from the shim past the shell copy that already ended, up to the harness', () => {
      const rows = withPosixParents(windows, readPosixTable(msys));
      expect(ownerChain(rows, 500)).toEqual([500, 300, 600, 700]);
    });

    it('counts a harness that ended before the listing as gone, once the parents are real', () => {
      const ended = withPosixParents(
        windows.filter(({ pid }) => pid !== 700),
        readPosixTable(msys),
      );
      expect(ownerChain(ended, 500, true)).toEqual([500, 300, 600, 700]);
      // Without MSYS's table a missing parent may be the fork that ended: it proves nothing.
      expect(ownerChain(windows, 500)).toEqual([500]);
    });

    it('keeps the Windows parents when there is no MSYS table', () => {
      expect(withPosixParents(windows, [])).toEqual(windows);
      expect(ownerChain(windows, 500)).toEqual([500]);
    });

    // A shell whose Git Bash has its ps beside it: the MSYS table is there to ask. When asking fails
    // (a slow machine, the guard's 3 s wait aborted it), the Windows parents are no proof that a
    // shell's parent ended: the table is unverified, not one whose every shell outlived its parent
    // (which would refuse a legitimate restart).
    describe('asking the MSYS ps', () => {
      const withShellAt = (folder: string, hasPs: boolean) => {
        if (hasPs) writeFileSync(join(folder, 'ps.exe'), '');
        return windows.map((row) =>
          row.pid === 300 ? { ...row, path: join(folder, 'bash.exe') } : row,
        );
      };
      // The temp folder stands for a Git installation here: which folders are one is git-ps.ts's.
      const beside = (shell: string) => {
        const ps = join(dirname(shell), 'ps.exe');
        return existsSync(ps) ? ps : undefined;
      };
      const inFolder = (run: (folder: string) => Promise<void>) => async () => {
        const folder = mkdtempSync(join(tmpdir(), 'otea-msys-'));
        try {
          await run(folder);
        } finally {
          rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
        }
      };

      it(
        'is unverified when its ps fails or was aborted',
        inFolder(async (folder) => {
          const rows = withShellAt(folder, true);
          const failing = async () => undefined;

          const signal = new AbortController().signal;
          expect(await withMsysParents(rows, 300, signal, failing, false, beside)).toBe(undefined);
          const aborted = AbortSignal.abort();
          expect(await withMsysParents(rows, 300, aborted, failing, false, beside)).toBe(undefined);
        }),
      );

      it(
        'has complete parents when its ps answers',
        inFolder(async (folder) => {
          const rows = withShellAt(folder, true);

          const table = await withMsysParents(
            rows,
            300,
            new AbortController().signal,
            async () => msys,
            false,
            beside,
          );

          expect(table?.complete).toBe(true);
          expect(table?.rows.find(({ pid }) => pid === 500)?.parent).toBe(300);
        }),
      );

      it(
        'keeps the Windows rows, not complete, where Git Bash has no ps',
        inFolder(async (folder) => {
          const rows = withShellAt(folder, false);

          const none = async () => {
            throw new Error('there is no ps to ask');
          };
          const signal = new AbortController().signal;

          const table = await withMsysParents(rows, 300, signal, none, false, beside);

          expect(table).toEqual({ rows, complete: false });
        }),
      );

      // A script (node) started the command: the Git Bash that holds its links is a shell further up.
      const scripted = (folder: string) => {
        writeFileSync(join(folder, 'ps.exe'), '');
        return [
          ...withShellAt(folder, true),
          { pid: 900, parent: 300, name: 'node.exe', command: 'node setup.mjs' },
        ];
      };

      it(
        'reads Git Bash’s parents from a shell above a script too',
        inFolder(async (folder) => {
          const table = await withMsysParents(
            scripted(folder),
            900,
            new AbortController().signal,
            async () => msys,
            true,
            beside,
          );

          expect(table?.complete).toBe(true);
          expect(table?.rows.find(({ pid }) => pid === 500)?.parent).toBe(300);
          // Only the person-only check reads that far: the others keep the parents Windows names.
          expect(
            await withMsysParents(
              scripted(folder),
              900,
              AbortSignal.timeout(1000),
              async () => msys,
              false,
              beside,
            ),
          ).toMatchObject({ complete: false });
        }),
      );

      it(
        'keeps the Windows rows, not complete, when the ps of a shell further up does not answer',
        inFolder(async (folder) => {
          const rows = scripted(folder);

          const signal = new AbortController().signal;
          const silent = async () => undefined;

          expect(await withMsysParents(rows, 900, signal, silent, true, beside)).toEqual({
            rows,
            complete: false,
          });
        }),
      );
    });
  });

  describe('watchOwner', () => {
    const harness = madeUpPid(424242);
    // This process's parent is a shell started by `harness`, as Claude Code's bash is.
    const listed = async () => ({
      rows: [
        { pid: process.ppid, parent: harness, name: 'bash.exe' },
        { pid: harness, parent: 1, name: 'claude.exe' },
      ],
      complete: true,
    });

    it('stops once the harness above the shells ended, though the shell still runs', async () => {
      let harnessRuns = true;
      const alive = (pid: number) => pid !== harness || harnessRuns;
      const owner = watchOwner(new AbortController().signal, { list: listed, alive, everyMs: 10 });
      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(owner.signal.aborted).toBe(false);

        harnessRuns = false;
        await until(() => owner.signal.aborted);
        expect(owner.orphaned()).toBe(true);
      } finally {
        owner.stop();
      }
    });

    // Whether the watch ended as orphaned once it had listed: this process began at 1_000_000, what
    // answers under the parent's id at `parentStarted`, and the listing is read at `readAt`.
    const endedOn = async (
      parentStarted: number,
      {
        platform = 'win32' as NodeJS.Platform,
        readAt = 1_060_000,
        start = process.ppid,
        watch = watchOwner,
      } = {},
    ) => {
      let listings = 0;
      const owner = watch(new AbortController().signal, {
        list: async () => {
          listings += 1;
          return {
            rows: [
              { pid: process.pid, parent: start, name: 'node.exe', started: 1_000_000 },
              { pid: start, parent: harness, name: 'git.exe', started: parentStarted },
            ],
            complete: true,
          };
        },
        alive: () => true,
        platform,
        now: () => readAt,
        everyMs: 10,
      });
      try {
        await until(() => listings === 1);
        await new Promise((resolve) => setTimeout(resolve, 100));
        return owner.orphaned();
      } finally {
        owner.stop();
      }
    };

    // Windows hands a process id out again within seconds: what answers under the parent's id at the
    // first check may be a process that began after this one, which started nothing of it. One that
    // began in the very moment the listing is read still counts.
    it('stops when the id of the parent answers and belongs to a process that began after this one', async () => {
      expect(await endedOn(1_060_000)).toBe(true);
    });

    // A clock set back between the parent's start and this one's puts a parent that lives in the
    // future: nothing that took its id could have begun after the listing.
    it('goes on when the parent’s start is later than the listing itself', async () => {
      expect(await endedOn(4_600_000)).toBe(false);
    });

    // There an orphan is given another parent, which the check by id sees: start times decide nothing.
    it.each(['linux', 'darwin'] as const)(
      'decides nothing by start times on %s',
      async (system) => {
        expect(await endedOn(1_060_000, { platform: system })).toBe(false);
      },
    );

    it('never takes process 1 for a parent that ended', async () => {
      // The parent is read as the module loads: it is loaded again with process 1 there.
      vi.resetModules();
      vi.doMock('./started-by.ts', () => ({ STARTED_BY: 1 }));
      try {
        const { watchOwner: watch } = await import('./owner.ts');
        expect(await endedOn(1_060_000, { start: 1, watch })).toBe(false);
      } finally {
        vi.doUnmock('./started-by.ts');
        vi.resetModules();
      }
    });

    it('lists nothing once the parent is already gone', async () => {
      let listings = 0;
      const list = async () => {
        listings += 1;
        return { rows: [], complete: true };
      };
      const owner = watchOwner(new AbortController().signal, {
        list,
        alive: (pid) => pid !== process.ppid,
        everyMs: 10,
      });
      try {
        await until(() => owner.signal.aborted);
        expect(owner.orphaned()).toBe(true);
        expect(listings).toBe(0);
      } finally {
        owner.stop();
      }
    });

    // A wait whose parent shell ends while the command still loads reads the system's own process
    // (pid 1 on macOS and Linux) as its parent when it first asks, and watched that for good: pid 1
    // never ends, so the wait ran to its timeout. The parent is the one the process started under.
    // On Windows an ended parent's id stays as `ppid`, so only macOS and Linux can show the failure;
    // there the watch reads the system's own process before the fix and never stops.
    it('takes the parent the process started under, so one that ended before the watch began is gone', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'otea-owner-'));
      const [go, done, ready, quit, script] = ['go', 'done', 'ready', 'quit', 'child.mjs'].map(
        (name) => join(dir, name),
      );
      writeFileSync(
        script as string,
        `import { existsSync, writeFileSync } from 'node:fs';
const [, , owner, go, done, ready] = process.argv;
// The command's start-up: its modules load, then it has other work before it watches its parent.
const { watchOwner } = await import(owner);
writeFileSync(ready, '');
while (!existsSync(go)) await new Promise((resolve) => setTimeout(resolve, 20));
const watch = watchOwner(new AbortController().signal, { list: async () => undefined, everyMs: 50 });
watch.signal.addEventListener('abort', () => { writeFileSync(done, 'gone'); process.exit(0); });
setTimeout(() => { writeFileSync(done, 'never'); process.exit(0); }, 8000);
`,
      );
      const owner = pathToFileURL(fileURLToPath(new URL('./owner.ts', import.meta.url))).href;
      // The parent starts the command and stays until the command has loaded, then ends, as a shell
      // that ran it in the background does; the command is still in its start-up work.
      const args = [script, owner, go, done, ready].map((arg) => JSON.stringify(arg)).join(', ');
      const parent = spawn(
        process.execPath,
        [
          '-e',
          `require('node:child_process').spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ${args}], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
setInterval(() => { if (require('node:fs').existsSync(${JSON.stringify(quit)})) process.exit(0); }, 20);`,
        ],
        { stdio: 'ignore', windowsHide: true },
      );
      try {
        await until(() => existsSync(ready as string), 60_000);
        writeFileSync(quit as string, '');
        await new Promise((resolve) => parent.once('exit', resolve));
        writeFileSync(go as string, '');
        // Not `existsSync`: the file exists from when the command opens it, before 'gone' is in it
        // (a Windows runner read '' after 600 ms).
        expect(await untilWritten(done as string)).toBe('gone');
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
      }
    }, 120_000);

    it('stops with the command interrupted, not orphaned', () => {
      const interrupt = new AbortController();
      const owner = watchOwner(interrupt.signal, { list: listed, everyMs: 10 });
      interrupt.abort();
      owner.stop();

      expect(owner.signal.aborted).toBe(true);
      expect(owner.orphaned()).toBe(false);
    });
  });

  // A wait of hours is allowed only for a session Otea can see end: found in the table, a start time
  // that tells a process id handed out again, parents the table vouches for, and watched to its end.
  describe('the session of a wait of hours', () => {
    // The command runs through npm (a wrapper, not a shell): the shells' chain stops at it, so only
    // the session itself says it ended.
    const wrapped = (
      extra: { started?: number | undefined; complete?: boolean; name?: string } = {},
    ) => {
      const started = 'started' in extra ? extra.started : 500;
      return async () => ({
        rows: [
          { pid: process.ppid, parent: harness, name: 'npm.cmd', started: 1000 },
          {
            pid: harness,
            parent: 4,
            name: extra.name ?? 'claude.exe',
            ...(started === undefined ? {} : { started }),
          },
          { pid: 4, parent: 1, name: 'explorer.exe', started: 100 },
        ],
        complete: extra.complete ?? true,
      });
    };
    const harness = madeUpPid(424242);
    const start = (list: Parameters<typeof watchOwner>[1] = {}) =>
      watchOwner(new AbortController().signal, { everyMs: 10, watchSession: true, ...list });

    it('is verified when its harness is found with a start time above a chain the table vouches for', async () => {
      const owner = start({ list: wrapped(), alive: () => true, other: () => false });
      try {
        await expect(owner.verified).resolves.toBe(true);
      } finally {
        owner.stop();
      }
    });

    it('is not verified without a start time, with a table that is not vouched for, or handed to the system', async () => {
      const cases = [
        wrapped({ started: undefined }),
        // A table whose parent links may be a shell's ended fork, and a process Otea knows by no name.
        wrapped({ complete: false, name: 'agent-x.exe' }),
        // The command was detached: its parent ended and the system's own process has it.
        async () => ({
          rows: [
            { pid: process.ppid, parent: 1, name: 'bash', started: 1000 },
            { pid: 1, parent: 0, name: 'systemd', started: 1 },
          ],
          complete: true,
        }),
        async () => undefined,
      ];
      for (const list of cases) {
        const owner = start({ list, alive: () => true, other: () => false });
        try {
          await expect(owner.verified).resolves.toBe(false);
        } finally {
          owner.stop();
        }
      }
    });

    it('ends as soon as the session is gone, though the wrapper above the command still runs', async () => {
      let session = true;
      const owner = start({
        list: wrapped(),
        alive: (pid) => pid !== harness || session,
        other: () => false,
      });
      try {
        await expect(owner.verified).resolves.toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(owner.signal.aborted).toBe(false);

        session = false;
        await until(() => owner.signal.aborted);
        expect(owner.orphaned()).toBe(true);
      } finally {
        owner.stop();
      }
    });

    it('ends when the id of the session is another process’s now', async () => {
      let handedOut = false;
      const owner = start({ list: wrapped(), alive: () => true, other: () => handedOut });
      try {
        await expect(owner.verified).resolves.toBe(true);
        handedOut = true;
        await until(() => owner.signal.aborted);
        expect(owner.orphaned()).toBe(true);
      } finally {
        owner.stop();
      }
    });

    // A real process stands for the session, read as the system reads it: while the table says the
    // start it really has, the wait goes on; once the table says it started an hour before, the id is
    // another process's (handed out again), and the wait ends though the process runs.
    it('ends when the id of the session was handed out again: a real process that started later than the table says', async () => {
      const session = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      const pid = session.pid ?? 0;
      const owners: ReturnType<typeof watchOwner>[] = [];
      try {
        await until(() => processStart(pid) !== undefined, 30_000);
        const real = processStart(pid) as number;
        const table = (started: number) => async () => ({
          rows: [
            { pid: process.ppid, parent: pid, name: 'npm.cmd', started: real + 1000 },
            { pid, parent: 4, name: 'claude.exe', started },
            { pid: 4, parent: 1, name: 'explorer.exe', started: 100 },
          ],
          complete: true,
        });
        // The table says what the system says: the same process, and the wait goes on.
        // (The system is asked whether the id is another process's once every 60 checks: 6 s here.)
        const same = start({ list: table(real), everyMs: 100 });
        owners.push(same);
        await expect(same.verified).resolves.toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 8000));
        expect(same.signal.aborted).toBe(false);

        // The table says it started an hour earlier than the process under that id did.
        const other = start({ list: table(real - 3_600_000), everyMs: 100 });
        owners.push(other);
        await expect(other.verified).resolves.toBe(true);
        await until(() => other.signal.aborted, 30_000);
        expect(other.orphaned()).toBe(true);
        expect(processAlive(pid)).toBe(true);
      } finally {
        for (const owner of owners) owner.stop();
        session.kill();
      }
    }, 90_000);

    it('keeps watching only what it was asked to: a watch that did not ask ends for the chain alone', async () => {
      let session = true;
      const owner = start({
        list: wrapped(),
        alive: (pid) => pid !== harness || session,
        watchSession: false,
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        session = false;
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(owner.signal.aborted).toBe(false);
      } finally {
        owner.stop();
      }
    });
  });
});

// Windows hands process ids out again within a second, so the start time that tells a parent that
// ended from the process that took its id has to be finer than a second: a process that starts in
// the same second as a child it is taken for the parent of is told apart only by the milliseconds.
describe.runIf(process.platform === 'win32')('the start times Windows gives', () => {
  it('are to the millisecond, so a second is not the least that tells two processes apart', async () => {
    const table = await listProcesses(AbortSignal.timeout(60_000));

    const starts = (table?.rows ?? []).flatMap(({ started }) =>
      started === undefined ? [] : [started],
    );
    expect(starts.length).toBeGreaterThan(10);
    // Truncated to the second every one would end in 000: the odds of that for a hundred processes
    // started at random moments are nil.
    expect(starts.some((started) => started % 1000 !== 0)).toBe(true);
  }, 90_000);
});
