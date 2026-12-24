import { describe, expect, it } from 'vitest';
import type { Noted } from '../app/session-bound.ts';
import type { ProcessRow } from './owner.ts';
import { callerIn, judgeCaller, readMsOf } from './session-guard.ts';

// Field study 5, V8: an orphan background process (no live parent, so no harness resolves from it)
// said as the assistant while the real one ran. While the noted session runs, a caller the table
// reads but cannot tie to it is not it, over the command line and over MCP.
const rows: ProcessRow[] = [
  { pid: 100, parent: 1, name: 'claude', started: 1_000_000 },
  { pid: 150, parent: 100, name: 'bash' },
  { pid: 160, parent: 150, name: 'node', started: 1_100_000 },
  // The orphan: its parent (999) is gone, so the table never reaches a harness from it.
  { pid: 200, parent: 999, name: 'node', started: 1_200_000 },
];

describe('the verdict on a caller read from the processes', () => {
  const cli: Noted = { kind: 'cli', pid: 100, started: 1_000_000 };
  const mcp: Noted = { kind: 'mcp', session: 300, launcher: 100 };

  it('takes a command under the noted harness for the session', () => {
    expect(judgeCaller(cli, callerIn(rows, 150)).verdict).toBe('bound');
    expect(judgeCaller(mcp, callerIn(rows, 150)).verdict).toBe('bound');
  });

  // A shell whose parent ended proves nothing about whose command it is: `bash -c 'nohup bash -c
  // "otea say ..." &'` leaves exactly that, and so does any process an impostor detaches. While the
  // noted session runs, only a command that stands below it, by parent links that hold, is its own:
  // however late the shell started, and whether or not the table says its parents are the real ones.
  it('does not take a command whose shells have a dead parent for the session, however late they began', () => {
    const broken = (shellStarted: number): ProcessRow[] => [
      ...rows,
      { pid: 300, parent: 888, name: 'bash', started: shellStarted },
      { pid: 310, parent: 300, name: 'node', started: shellStarted + 1000 },
    ];
    expect(judgeCaller(cli, callerIn(broken(1_300_000), 300, true)).verdict).toBe('other');
    expect(judgeCaller(cli, callerIn(broken(900_000), 300, true)).verdict).toBe('other');
    expect(judgeCaller(cli, callerIn(broken(1_300_000), 300, false)).verdict).toBe('other');
    expect(judgeCaller(cli, callerIn(broken(1_300_000), 310, true)).verdict).toBe('other');
  });

  // In a container the harness may be the first process: its MCP server's launcher is process 1.
  it('still judges by a known harness that is process 1', () => {
    const container: ProcessRow[] = [
      { pid: 1, parent: 0, name: 'claude' },
      { pid: 20, parent: 1, name: 'node' },
      { pid: 25, parent: 1, name: 'bash' },
      { pid: 30, parent: 999, name: 'node' },
    ];
    const noted: Noted = { kind: 'mcp', session: 20, launcher: 1 };
    expect(judgeCaller(noted, callerIn(container, 25)).verdict).toBe('bound');
    expect(judgeCaller(noted, callerIn(container, 30)).verdict).toBe('other');
  });

  // An earlier Otea could note one of the system's own processes: it is nobody's session.
  it('does not believe a system process that was noted', () => {
    const system = [...rows, { pid: 60, parent: 1, name: 'systemd' }];
    expect(judgeCaller({ kind: 'cli', pid: 60 }, callerIn(system, 150)).verdict).toBe('unverified');
  });

  it('takes a command of another harness for another session', () => {
    const other = [...rows, { pid: 400, parent: 1, name: 'codex' }];
    expect(judgeCaller(cli, callerIn(other, 400)).verdict).toBe('other');
  });

  it('refuses a caller that no harness resolves from while the noted one runs, as a command or an MCP server', () => {
    expect(judgeCaller(cli, callerIn(rows, 999)).verdict).toBe('other');
    expect(judgeCaller(mcp, callerIn(rows, 999)).verdict).toBe('other');
  });

  // D-6f56ce: the assistant's own wait was refused as «another session» and the assistant, told so,
  // retired. A process of the harness that is a harness itself (claude below claude) holds the
  // command: its first harness is not the noted one, but the noted one is above it.
  it('takes a command under a harness the noted one started for the same session', () => {
    const nested: ProcessRow[] = [
      ...rows,
      { pid: 170, parent: 100, name: 'claude', started: 1_050_000 },
      { pid: 175, parent: 170, name: 'bash' },
      { pid: 180, parent: 175, name: 'node', started: 1_060_000 },
    ];
    expect(judgeCaller(cli, callerIn(nested, 175)).verdict).toBe('bound');
    expect(judgeCaller(mcp, callerIn(nested, 175)).verdict).toBe('bound');
  });

  // The noted session does not cover whatever started later under a process id it never had: a
  // parent that started after its child is a process id handed out again, not an ancestor.
  it('does not take a harness for the session through a process id handed out again', () => {
    const recycled: ProcessRow[] = [
      { pid: 100, parent: 1, name: 'claude', started: 1_000_000 },
      { pid: 170, parent: 100, name: 'claude', started: 3_000_000 },
      { pid: 175, parent: 170, name: 'bash', started: 2_000_000 },
    ];
    expect(judgeCaller(cli, callerIn(recycled, 175)).verdict).toBe('other');
  });

  // The noted harness itself may be a process id handed out again: a session that ended left its
  // shells running, Windows keeps their parent id, and a process that started later under that id
  // would be taken for the parent of a command that began before it. Where the noted session says no
  // start time (an MCP server's launcher, a harness noted without one) only the table says so.
  it('does not take a process id handed out again for the noted harness of a command that began before it', () => {
    const reused: ProcessRow[] = [
      { pid: 100, parent: 1, name: 'claude', started: 3_000_000 },
      { pid: 175, parent: 100, name: 'bash', started: 2_000_000 },
      { pid: 180, parent: 175, name: 'node', started: 2_100_000 },
    ];
    expect(judgeCaller(mcp, callerIn(reused, 175)).verdict).toBe('other');
    expect(judgeCaller(mcp, callerIn(reused, 180)).verdict).toBe('other');
    expect(judgeCaller({ kind: 'cli', pid: 100 }, callerIn(reused, 180)).verdict).toBe('other');
    // A command that starts below the harness, after it, is its own.
    const real = reused.map((row) => (row.pid === 100 ? { ...row, started: 1_000_000 } : row));
    expect(judgeCaller(mcp, callerIn(real, 180)).verdict).toBe('bound');
    expect(judgeCaller({ kind: 'cli', pid: 100 }, callerIn(real, 180)).verdict).toBe('bound');
  });

  // Field study rc18, t05 F4: on a slow machine the process table did not come in time, and the
  // assistant's own messages were marked like a stranger's. A check that did not finish is its own
  // verdict: nothing was found against the command.
  it('says a table that did not come in time was not checked, which is not a stranger', () => {
    expect(judgeCaller(cli, undefined).verdict).toBe('unchecked');
    expect(judgeCaller(mcp, undefined).verdict).toBe('unchecked');
  });

  // A table that does not list a harness whose process answers is partial or older than the harness,
  // not proof that it ended: «gone» lets the command through and forgets the real session.
  it('says a table without a harness that still runs was not checked, never that it is gone', () => {
    const partial = rows.filter((row) => row.pid !== 100);
    expect(judgeCaller(cli, callerIn(partial, 999), (pid) => pid === 100).verdict).toBe(
      'unchecked',
    );
    expect(judgeCaller(cli, callerIn(partial, 200), () => false).verdict).toBe('gone');
  });

  // The same table with the real shell in it (its start is listed) and its harness not: the shell's
  // parent «ended» only as far as this table says. A harness whose process answers has not ended, so
  // its command is never the leftover of an ended session and never told «the session has ended».
  it('never reads a command of a harness that still runs as the leftover of an ended session', () => {
    const partial = rows.filter((row) => row.pid !== 100);

    for (const complete of [true, false]) {
      expect(judgeCaller(cli, callerIn(partial, 150, complete), (pid) => pid === 100)).toEqual({
        verdict: 'unchecked',
      });
    }
    // Ended for real: the same table is the leftover of the session.
    expect(judgeCaller(cli, callerIn(partial, 150, true), () => false).verdict).toBe('other');
  });

  // The same for an MCP server's launcher: a table without it while it answers is partial or older
  // than the launcher, which says nothing of who calls.
  it('says a table without a launcher that still runs was not checked', () => {
    const partial = rows.filter((row) => row.pid !== 100);

    expect(judgeCaller(mcp, callerIn(partial, 200), (pid) => pid === 100).verdict).toBe(
      'unchecked',
    );
    expect(judgeCaller(mcp, callerIn(partial, 200), () => false).verdict).toBe('unverified');
  });

  // The launcher is a wrapper and the harness above it is what the table lacks: partial all the same.
  it('says a table without what stands above a launcher, still running, was not checked', () => {
    const wrapped: ProcessRow[] = [
      { pid: 155, parent: 100, name: 'cmd' },
      { pid: 200, parent: 999, name: 'node' },
    ];
    const noted: Noted = { kind: 'mcp', session: 300, launcher: 155 };

    expect(judgeCaller(noted, callerIn(wrapped, 200), (pid) => pid === 100).verdict).toBe(
      'unchecked',
    );
    expect(judgeCaller(noted, callerIn(wrapped, 200), () => false).verdict).toBe('unverified');
  });

  // The noted session says when it started and the table does not say when the process under its id
  // did: nothing shows it is still that process.
  it('does not take an id whose start the table does not say for the noted session', () => {
    const untimed = rows.map((row) => (row.pid === 100 ? { pid: 100, parent: 1, name: 'x' } : row));

    expect(judgeCaller(cli, callerIn(untimed, 150)).verdict).toBe('unchecked');
    // A command that is not below that id is still another session's.
    expect(judgeCaller(cli, callerIn(untimed, 999)).verdict).toBe('other');
    // A session noted without a start is judged by the parent links alone.
    expect(judgeCaller({ kind: 'cli', pid: 100 }, callerIn(untimed, 150)).verdict).toBe('bound');
  });

  it('lets a command through, unverified, when the noted harness cannot be resolved', () => {
    // The harness an MCP server was started by is not listed: it cannot be resolved either.
    expect(
      judgeCaller({ kind: 'mcp', session: 300, launcher: 555 }, callerIn(rows, 150)).verdict,
    ).toBe('unverified');
  });

  it('lets a new session take over once the noted harness is gone', () => {
    const gone = rows.filter((row) => row.pid !== 100);
    // A new session's command stands below a harness of its own.
    const fresh = [
      ...gone,
      { pid: 500, parent: 1, name: 'claude', started: 5_000_000 },
      { pid: 550, parent: 500, name: 'bash' },
    ];
    expect(judgeCaller(cli, callerIn(fresh, 550)).verdict).toBe('gone');
  });

  it('does not let a command whose starter is not listed take the name over', () => {
    const gone = rows.filter((row) => row.pid !== 100);
    expect(judgeCaller(cli, callerIn(gone, 999))).toEqual({ verdict: 'other', orphan: true });
  });

  // The first process is nobody's session when it is an init or a program Otea does not know.
  it.each(['init', 'node'])('takes a command started by process 1 (%s) for nothing', (name) => {
    const rows: ProcessRow[] = [{ pid: 1, parent: 0, name }];
    expect(judgeCaller(cli, callerIn(rows, 1)).verdict).toBe('other');
  });

  // A harness known by name is the session also as process 1 (an agent as a container's entry point),
  // whether it runs the command itself or through a shell.
  it('takes a command of a known harness that is process 1 for a session of its own', () => {
    const entry: ProcessRow = { pid: 1, parent: 0, name: 'claude' };
    const fresh = { verdict: 'gone', harness: 100 };

    expect(judgeCaller(cli, callerIn([entry], 1))).toEqual(fresh);
    expect(judgeCaller(cli, callerIn([entry, { pid: 150, parent: 1, name: 'bash' }], 150))).toEqual(
      fresh,
    );
  });

  // The ended harness (100) is not listed; `starter` is what started the program above the command.
  const left = { verdict: 'other', orphan: true };
  const fresh = { verdict: 'gone', harness: 100 };
  it.each([
    ['a script the ended session left running', 'node', '', 100, left],
    ['a script of its named after a harness', 'node', 'node /x/claude-notify.js', 100, left],
    ['a known harness the ended session started', 'claude', '', 100, fresh],
    [
      'that harness run by node',
      'node',
      'node /x/node_modules/@anthropic-ai/claude-code/cli.js',
      100,
      fresh,
    ],
    ['an unknown harness started elsewhere', 'my-agent', '', 5, fresh],
  ])('judges a command under %s', (_what, name, command, starter, verdict) => {
    const rows: ProcessRow[] = [
      { pid: 700, parent: starter, name, ...(command ? { command } : {}) },
      { pid: 750, parent: 700, name: 'bash' },
    ];

    expect(judgeCaller(cli, callerIn(rows, 750))).toEqual(verdict);
  });

  // D-46af8a: what the killed harness left running (its shells, the rest of their command lines) is
  // no new session: it must not take the name over, forget the ended harness or count as a sign of
  // life.
  it('takes what the ended harness left behind for nothing, not for a new session', () => {
    const gone = rows.filter((row) => row.pid !== 100);
    // Windows keeps the parent id of a shell whose parent ended.
    expect(judgeCaller(cli, callerIn(gone, 150))).toEqual({ verdict: 'other', orphan: true });
    // macOS and Linux hand the shell to the system's own process.
    const handed: ProcessRow[] = [
      { pid: 1, parent: 0, name: 'init' },
      { pid: 150, parent: 1, name: 'bash' },
      { pid: 160, parent: 150, name: 'node' },
    ];
    expect(judgeCaller(cli, callerIn(handed, 150))).toEqual({ verdict: 'other', orphan: true });
    // A program that is no shell, started by something else, is no leftover of it.
    expect(
      judgeCaller(cli, callerIn([...gone, { pid: 700, parent: 1, name: 'node' }], 700)),
    ).toEqual({
      verdict: 'gone',
      harness: 100,
    });
  });
});

// The noted harness is gone or its id is another program's, and no harness is above the command.
describe('a command with no harness above it once the noted one ended', () => {
  const cli: Noted = { kind: 'cli', pid: 100, started: 1_000_000 };
  const orphan = { verdict: 'other', orphan: true };
  // The shell names a parent that ended with the harness (Windows), in a table that does not vouch.
  const leftRunning: ProcessRow[] = [{ pid: 300, parent: 250, name: 'cmd' }];
  const reused: ProcessRow = { pid: 100, parent: 1, name: 'node', started: 4_600_000 };

  it('is what the session left running, whether the id is free or taken again', () => {
    expect(judgeCaller(cli, callerIn(leftRunning, 300))).toEqual({ ...orphan, unplaced: true });
    expect(judgeCaller(cli, callerIn([reused, ...leftRunning], 300))).toEqual({
      ...orphan,
      unplaced: true,
    });
  });

  it('is a new session when the id is another’s and its shell came from outside', () => {
    const exec: ProcessRow[] = [reused, { pid: 300, parent: 0, name: 'sh' }];

    expect(judgeCaller(cli, callerIn(exec, 300, true))).toEqual({ verdict: 'gone', harness: 100 });
  });
});

// Windows hands a process id out again within seconds (a busy runner: a fifth of the ids within one
// second), and keeps the parent id of a process whose parent ended. A shell whose parent ended
// (`exec` in Git Bash, a detached shell) then names a parent that is another process by now, one that
// started after the shell did: it is no parent, and the walk up from the shell must not go on through
// it, or what the ended session left behind reads as standing below a live harness. CI saw it: a
// leftover command accepted six seconds after its siblings were refused (assistant-takeover).
describe('a parent id that was handed out again', () => {
  const cli: Noted = { kind: 'cli', pid: 100, started: 1_000_000 };
  // The ended session's shell: its parent (888) ended, and a node that started later has the id.
  const reused: ProcessRow[] = [
    { pid: 100, parent: 1, name: 'claude', started: 1_000_000 },
    { pid: 300, parent: 888, name: 'bash', started: 1_200_000 },
    { pid: 310, parent: 300, name: 'node', started: 1_201_000 },
    { pid: 888, parent: 1, name: 'node', started: 1_900_000 },
  ];

  it('reaches no harness through it, so a declaration from there is unproven', () => {
    expect(callerIn(reused, 300, true).pid).toBeUndefined();
  });

  it('is what a session left behind, not a new session taking the name over', () => {
    const ended = reused.filter((row) => row.pid !== 100);
    expect(judgeCaller(cli, callerIn(ended, 300, true))).toEqual({
      verdict: 'other',
      orphan: true,
    });
  });

  // The noted harness's own id handed out again: its shells that outlived it are still its
  // leftovers, whatever runs under the id now. The leftover's command that was taken for a new
  // session's forgot the ended harness and was heard as the assistant (CI: «connected» after the kill).
  it('is not the noted harness, and what it left behind is still its leftover', () => {
    const idTaken = (shellStarted: number): ProcessRow[] => [
      { pid: 100, parent: 1, name: 'node', started: 1_900_000 },
      { pid: 300, parent: 100, name: 'cmd', started: shellStarted },
    ];
    expect(judgeCaller(cli, callerIn(idTaken(1_200_000), 300, true))).toEqual({
      verdict: 'other',
      orphan: true,
    });
    // A shell that started after the process now holding the id is that process's own: a new
    // session's, which takes the name over.
    expect(judgeCaller(cli, callerIn(idTaken(2_000_000), 300, true)).verdict).toBe('gone');
  });

  it('still reaches the harness through a parent that started before its child', () => {
    const real = reused.map((row) => (row.pid === 888 ? { ...row, started: 1_100_000 } : row));
    expect(callerIn(real, 300, true).pid).toBe(888);
  });
});

// The environment may raise the wait for the process listing, never shorten it: a listing that runs
// out of time checks nothing.
describe('how long the guard waits for the process listing', () => {
  it('may be raised by the environment, never lowered below 3 s, and is capped', () => {
    expect(readMsOf({})).toBe(3000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: '60000' })).toBe(60_000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: '1' })).toBe(3000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: '0' })).toBe(3000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: '-5' })).toBe(3000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: 'soon' })).toBe(3000);
    expect(readMsOf({ OTEA_SESSION_READ_MS: '99999999' })).toBe(120_000);
  });
});
