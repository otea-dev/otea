import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restrictToOwner } from '../app/owner-only.ts';
import { powershellProgram } from '../app/process-start.ts';
import { processCommand } from './daemon.ts';
import { gitPsFor } from './git-ps.ts';
import { withMsysParents, withPosixParents } from './owner.ts';

const onWindows = process.platform === 'win32';

// A program a person check, the server's start or the browser trusts is the system's own: the
// caller's variables and the folder it runs in choose none of them.
describe('the programs whose answer is trusted', () => {
  let fake: string;
  beforeEach(() => {
    fake = mkdtempSync(join(tmpdir(), 'otea-fake-programs-'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(fake, { recursive: true, force: true, maxRetries: 10 });
  });

  it.runIf(onWindows)('takes the Windows folder from no variable', async () => {
    const before = powershellProgram();
    vi.stubEnv('SystemRoot', fake);
    vi.stubEnv('windir', fake);
    // Read anew, as a command started with these variables reads it.
    vi.resetModules();
    const fresh = await import('../app/process-start.ts');
    const opener = await import('./opener.ts');

    expect(fresh.powershellProgram().toLowerCase()).toBe(before.toLowerCase());
    expect(opener.openCommand('win32', 'http://127.0.0.1/').command.toLowerCase()).not.toContain(
      fake.toLowerCase(),
    );
  });

  it.runIf(onWindows)('asks what a process runs without looking on the PATH', () => {
    // A copy of node: it refuses PowerShell's options, so it says nothing.
    copyFileSync(process.execPath, join(fake, 'powershell.exe'));
    vi.stubEnv('PATH', `${fake}${delimiter}${process.env.PATH}`);

    expect(processCommand(process.pid)).toContain('node');
  });

  it.runIf(onWindows)('keeps a file to its owner with the system’s own program', () => {
    const ran: string[] = [];
    vi.stubEnv('USERNAME', 'ana');

    restrictToOwner(join(fake, 'ui-token'), { run: (file) => ran.push(file) });

    expect(ran[0]).toMatch(/^[A-Z]:\\.*\\System32\\icacls\.exe$/i);
  });

  // A reg.exe that hangs would hold everything, a quit's limit among it, if it were waited for on
  // the thread.
  it.runIf(onWindows)('reads the registry for a shell without holding the thread', async () => {
    let turned = false;
    setImmediate(() => {
      turned = true;
    });

    await gitPsFor('C:\\nowhere\\bin\\sh.exe', () => true);

    expect(turned).toBe(true);
  });

  // Git Bash's ps says who is above a shell. One lying beside whatever is called sh.exe is not it.
  it('does not run a ps beside a shell that is in no Git installation', async () => {
    writeFileSync(join(fake, 'ps.exe'), '');
    const rows = [{ pid: 300, parent: 310, name: 'bash.exe', path: join(fake, 'bash.exe') }];
    const asked: string[] = [];

    const table = await withMsysParents(rows, 300, new AbortController().signal, async (ps) => {
      asked.push(ps);
      return '';
    });

    expect(asked).toEqual([]);
    expect(table).toEqual({ rows, complete: false });
  });

  // Git, MSYS2 and Cmder where their installers put them, and whatever an administrator put on the
  // computer's own PATH (a portable Git). A folder that is neither is not taken.
  it.each([
    ['MSYS2', 'C:\\msys64'],
    ['Scoop for all users', 'C:\\ProgramData\\scoop\\apps\\git\\current'],
    ['MSYS2 of Scoop for all users', 'C:\\ProgramData\\scoop\\apps\\msys2\\current'],
    ['Cmder', 'C:\\tools\\Cmder\\vendor\\git-for-windows'],
  ])('knows the ps of %s', async (_what, root) => {
    const shell = `${root}\\usr\\bin\\bash.exe`;

    expect((await gitPsFor(shell, () => true))?.toLowerCase()).toBe(
      `${root}\\usr\\bin\\ps.exe`.toLowerCase(),
    );
  });

  it('knows the ps of an installation on the computer’s PATH, and of no other', async () => {
    const onPath = () => ['D:\\PortableGit\\cmd', '%SystemRoot%\\system32', 'D:\\tools'];
    const ps = (shell: string) => gitPsFor(shell, () => true, onPath);

    expect(await ps('D:\\PortableGit\\usr\\bin\\sh.exe')).toBe('D:\\PortableGit\\usr\\bin\\ps.exe');
    expect(await ps('D:\\PortableGit\\bin\\bash.exe')).toBe('D:\\PortableGit\\usr\\bin\\ps.exe');
    expect(await ps('D:\\Downloads\\PortableGit\\usr\\bin\\sh.exe')).toBeUndefined();
  });

  // Its answer fills a parent the system lost. It never takes the place of one the system lists: a
  // table that shows an agent above the command goes on showing it.
  it('does not let Git Bash’s table replace a parent the system lists', () => {
    const rows = [
      { pid: 700, parent: 0, name: 'claude.exe' },
      { pid: 300, parent: 700, name: 'bash.exe' },
      { pid: 100, parent: 0, name: 'mintty.exe' },
      { pid: 400, parent: 999, name: 'sh.exe' },
    ];
    const msys = [
      { pid: 1, parent: 0, winpid: 100 },
      { pid: 2, parent: 1, winpid: 100 },
      { pid: 3, parent: 2, winpid: 300 },
      { pid: 4, parent: 3, winpid: 400 },
    ];

    const filled = withPosixParents(rows, msys);

    expect(filled.find(({ pid }) => pid === 300)?.parent).toBe(700);
    expect(filled.find(({ pid }) => pid === 400)?.parent).toBe(300);
  });
});
