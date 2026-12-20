import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { expect, it } from 'vitest';
import { processAlive } from '../app/presence.ts';
import { endTree, until } from './testing.ts';

// The clean-up of a test ended processes by their id, and one whose id Windows
// had given to another test's process took that one down in the middle of its work.
it('ends the process that was noted, and never one that began after it under the same id', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  const pid = child.pid as number;
  const program = basename(process.execPath);
  try {
    endTree(pid, program, Date.now() - 60_000);
    expect(processAlive(pid)).toBe(true);

    endTree(pid, program, Date.now());
    await until(() => !processAlive(pid), 15_000);
  } finally {
    child.kill();
  }
}, 60_000);
