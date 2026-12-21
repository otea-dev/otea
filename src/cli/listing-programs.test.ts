import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { powershellProgram, psProgram } from '../app/system-programs.ts';
import { readRaw } from './listing.ts';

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
