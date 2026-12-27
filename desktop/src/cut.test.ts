import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ProcessRow, withMsysParents } from '../../src/cli/owner.ts';
import { appRuns, createCut, lines, listRuns, type Runs } from './cut.ts';

const APP = 'C:\\Users\\ana\\AppData\\Local\\Programs\\Otea';
const SCRIPT = `${APP}\\resources\\otea\\src\\cli\\main.ts`;
const WINDOWS = { script: SCRIPT, windows: true };

const row = (
  pid: number,
  parent: number,
  name: string,
  command = name,
  started = pid,
): ProcessRow => ({ pid, parent, name, command, started });

// As the .cmd shim writes it: through `bin\..`.
const otea = (pid: number, parent: number, args: string) =>
  row(
    pid,
    parent,
    'Otea.exe',
    `"${APP}\\resources\\bin\\..\\..\\Otea.exe" --disable-warning=ExperimentalWarning "${APP}\\resources\\bin\\..\\otea\\src\\cli\\main.ts" ${args}`,
  );

const table: ProcessRow[] = [
  row(10, 1, 'claude.exe'),
  row(11, 10, 'cmd.exe'),
  otea(12, 11, 'wait --collection Bugs --as worker-b --timeout 30m'),
  // A shell that only carries the command in its own line is not one more.
  row(14, 10, 'cmd.exe', `cmd.exe /d /c ${APP}\\Otea.exe ${SCRIPT} mcp`),
  otea(13, 10, 'mcp --project bistro'),
  row(20, 1, 'node.exe', '"C:\\node\\node.exe" "C:\\npm\\@anthropic-ai\\claude-code\\cli.js"'),
  otea(21, 20, 'mcp'),
  row(30, 1, 'codex.exe'),
  otea(31, 30, 'handoff BUG-1 --wait'),
  // Not ours to tell: a command that ends at once, the app's own server, an otea from npm.
  otea(40, 10, 'show BUG-1'),
  otea(41, 2, 'serve --port 4400'),
  // The --wait of the program otea run runs is not a wait of Otea's.
  otea(43, 30, 'run -- docker compose up --wait'),
  row(42, 10, 'node.exe', '"node.exe" "C:\\npm\\@otea\\cli\\bin\\otea.mjs" wait'),
];

const runsOf = (rows: ProcessRow[]): Runs => ({ runs: appRuns(rows, WINDOWS), rows });

describe("the app's own otea that an update cuts", () => {
  it('lists each wait and MCP server by the name it gave, else the program that started it', () => {
    expect(lines(appRuns(table, WINDOWS))).toEqual([
      { kind: 'wait', who: 'worker-b', count: 1 },
      { kind: 'mcp', who: 'Claude Code', count: 2 },
      { kind: 'wait', who: 'Codex', count: 1 },
    ]);
  });

  it('reads a command whose arguments are quoted', () => {
    const quoted = [
      row(10, 1, 'claude.exe'),
      otea(12, 10, 'wait --collection "My Board" --as worker-b'),
      otea(13, 10, 'mcp --project "C:\\My Projects\\bistro"'),
      otea(14, 10, 'wait --collection "Two Words" --as "worker c"'),
      otea(15, 10, 'mcp --as="worker d"'),
    ];
    expect(appRuns(quoted, WINDOWS).map(({ kind, name }) => ({ kind, name }))).toEqual([
      { kind: 'wait', name: 'worker-b' },
      { kind: 'mcp', name: undefined },
      { kind: 'wait', name: 'worker c' },
      { kind: 'mcp', name: 'worker d' },
    ]);
  });

  it('finds the command where its options come first, as the CLI reads it', () => {
    const first = [
      row(10, 1, 'claude.exe'),
      otea(12, 10, '--as worker-e wait --collection Bugs'),
      otea(13, 10, '--project bistro mcp'),
      otea(14, 10, '--json --collection "My Board" --as=worker-h wait'),
      // A value that reads as a command is a value: this one only shows an item.
      otea(15, 10, '--as wait show BUG-1'),
    ];
    expect(appRuns(first, WINDOWS).map(({ kind, name }) => ({ kind, name }))).toEqual([
      { kind: 'wait', name: 'worker-e' },
      { kind: 'mcp', name: undefined },
      { kind: 'wait', name: 'worker-h' },
    ]);
  });

  // Claude Code → bash → a fork of it, long gone → what Windows names as the parent: the shell's
  // stub, or a program of Git Bash's own such as `timeout`. MSYS still links it, under that one's
  // id, to the bash that forked it.
  it.each([
    ['the shell’s stub', 'bash.exe'],
    ['timeout', 'timeout.exe'],
  ])(
    'finds the program a command run through %s is under, by Git Bash’s own list',
    async (_, left) => {
      const windows = [
        row(10, 1, 'claude.exe'),
        row(11, 10, 'bash.exe'),
        row(16, 15, left),
        otea(17, 16, 'wait BUG-1'),
      ];
      const posix = ['      100     1     100     11  ?  1000 10:00:00 /usr/bin/bash']
        .concat('      101   100     101     16  ?  1000 10:00:01 /usr/bin/bash')
        .join('\n');
      // As the system is asked: program files only of the process the listing starts from, and above.
      const list = async (signal: AbortSignal, start = 1) => {
        const rows = windows.map((one) =>
          one.pid === start ? { ...one, path: 'C:\\Git\\usr\\bin\\bash.exe' } : one,
        );
        return withMsysParents(
          rows,
          start,
          signal,
          async () => posix,
          false,
          () => 'ps.exe',
        );
      };
      const runs = await listRuns(WINDOWS, list);
      expect(lines(runs?.runs ?? [])).toEqual([{ kind: 'wait', who: 'Claude Code', count: 1 }]);
      expect(runs?.runs[0]?.starter?.pid).toBe(10);
    },
  );

  // Another shell of the same name (WSL's, another tool's) knows nothing of the Git Bash processes.
  it('asks another shell when the first in the table is not the Git Bash that knows', async () => {
    const windows = [
      row(5, 1, 'bash.exe'),
      row(10, 1, 'claude.exe'),
      row(11, 10, 'bash.exe'),
      row(16, 15, 'timeout.exe'),
      otea(17, 16, 'wait BUG-1'),
    ];
    const posix = ['      100     1     100     11  ?  1000 10:00:00 /usr/bin/bash']
      .concat('      101   100     101     16  ?  1000 10:00:01 /usr/bin/bash')
      .join('\n');
    const list = async (signal: AbortSignal, start = 1) => {
      const path = start === 5 ? 'C:\\Windows\\System32\\bash.exe' : 'C:\\Git\\usr\\bin\\bash.exe';
      return withMsysParents(
        windows.map((one) => (one.pid === start ? { ...one, path } : one)),
        start,
        signal,
        async () => posix,
        false,
        (shell) => (shell.includes('Git') ? 'ps.exe' : undefined),
      );
    };
    const runs = await listRuns(WINDOWS, list);
    expect(lines(runs?.runs ?? [])).toEqual([{ kind: 'wait', who: 'Claude Code', count: 1 }]);
  });

  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-cut-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const app = (current: string, rows: ProcessRow[], platform: NodeJS.Platform = 'win32') =>
    createCut({ userData: home, current, platform, list: async () => runsOf(rows) });

  it('says after the update which are not running again, never one whose program was closed', async () => {
    await app('1.0.0', table).record();
    const after = [
      // Claude Code is still open and started its MCP server again; its wait did not come back.
      row(10, 1, 'claude.exe'),
      otea(50, 10, 'mcp --project bistro'),
      // The other Claude is open, with nothing running. Codex was closed, its id taken since.
      row(20, 1, 'node.exe', '"C:\\node\\node.exe" "C:\\npm\\@anthropic-ai\\claude-code\\cli.js"'),
      row(30, 1, 'notepad.exe', 'notepad.exe', 999),
    ];
    const next = app('1.1.0', after);
    const stopped = [
      { kind: 'wait', who: 'worker-b', count: 1 },
      { kind: 'mcp', who: 'Claude Code', count: 1 },
    ];
    expect(await next.after()).toEqual(stopped);
    // Asked again by the same app: the same answer. A later start has nothing left to say.
    expect(await next.after()).toEqual(stopped);
    expect(await app('1.1.0', after).after()).toEqual([]);
  });

  it('says nothing after an update that did not happen', async () => {
    const same = app('1.0.0', table);
    await same.record();
    expect(await app('1.0.0', []).after()).toEqual([]);
    await same.record();
    same.forget();
    expect(await app('1.1.0', [row(10, 1, 'claude.exe')]).after()).toEqual([]);
  });

  it('keeps no record where the installer ends nothing', async () => {
    const mac = app('1.0.0', table, 'darwin');
    expect((await mac.before()).ends).toBe(false);
    await mac.record();
    expect(await app('1.1.0', [row(10, 1, 'claude.exe')], 'darwin').after()).toEqual([]);
    expect(mac.holdQuit(() => {})).toBe(false);
  });

  it('says it could not tell when the system gives no list, never that there is none', async () => {
    const blind = createCut({
      userData: home,
      current: '1.0.0',
      platform: 'win32',
      list: async () => undefined,
    });
    expect(await blind.before()).toEqual({ ends: true, lines: [], unknown: true });
    expect(await app('1.0.0', []).before()).toEqual({ ends: true, lines: [] });
  });

  it('keeps the list before a quit that installs on its own, and the next start says it', async () => {
    const quitting = app('1.0.0', table);
    await new Promise<void>((quit) => expect(quitting.holdQuit(quit)).toBe(true));
    // The quit that follows is not held again.
    expect(quitting.holdQuit(() => {})).toBe(false);
    expect(await app('1.1.0', [row(10, 1, 'claude.exe')]).after()).toEqual([
      { kind: 'wait', who: 'worker-b', count: 1 },
      { kind: 'mcp', who: 'Claude Code', count: 1 },
    ]);
  });

  it('never holds a quit on a list that does not come', async () => {
    vi.useFakeTimers();
    try {
      const silent = createCut({
        userData: home,
        current: '1.0.0',
        platform: 'win32',
        list: () => new Promise(() => {}),
      });
      let quit = false;
      silent.holdQuit(() => {
        quit = true;
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(quit).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
