import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The hand-over between two programs (scripts/handover.mjs), with fakes in place of the models: one
// leaves an item half done and ends, another takes it and is told who held it, what its copy holds
// and what the first one left written. It runs with the suite, so no release goes out without it.
const SCRIPT = fileURLToPath(new URL('../../scripts/handover.mjs', import.meta.url));

const relay = () =>
  new Promise<{ code: number; said: string }>((resolve) => {
    execFile(
      process.execPath,
      [SCRIPT],
      { windowsHide: true, timeout: 200_000 },
      (error, stdout, stderr) =>
        resolve({
          code: error === null ? 0 : Number(error.code ?? 1),
          said: `${stdout}${stderr}`,
        }),
    );
  });

describe('an item handed over from one program to another', () => {
  it('reaches the second with who held it, its copy and the note', async () => {
    const { code, said } = await relay();
    expect(said).toContain('hand-over ok');
    expect(code).toBe(0);
  }, 240_000);
});
