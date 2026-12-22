import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcessRow } from '../../src/cli/owner.ts';
import { appRuns, createCut, lines, type Runs } from './cut.ts';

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
