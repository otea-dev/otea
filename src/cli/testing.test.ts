import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { leftBehind, untilWritten } from './testing.ts';

// The helpers the process tests lean on to be steady on a loaded runner.

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'otea-testing-'));
  folders.push(dir);
  return dir;
};

describe('untilWritten', () => {
  it('waits for the text of a file that exists before it has any', async () => {
    const file = join(scratch(), 'done');
    // A command that opens its file and writes into it a moment later: the file is there, empty.
    writeFileSync(file, '');
    setTimeout(() => writeFileSync(file, 'gone'), 150);

    // What a test that waited for the file alone read:
    expect(existsSync(file) && readFileSync(file, 'utf8')).toBe('');
    expect(await untilWritten(file, 10_000)).toBe('gone');
  });

  it('waits for a file that does not exist yet, and fails when it never comes', async () => {
    const file = join(scratch(), 'late');
    setTimeout(() => writeFileSync(file, 'here'), 100);
    expect(await untilWritten(file, 10_000)).toBe('here');

    await expect(untilWritten(join(scratch(), 'never'), 200)).rejects.toThrow('Timed out');
  });
});

describe('leftBehind', () => {
  const as = (platform: NodeJS.Platform, code: string) => {
    const was = process.platform;
    Object.defineProperty(process, 'platform', { value: platform });
    try {
      return leftBehind(Object.assign(new Error(code), { code }));
    } finally {
      Object.defineProperty(process, 'platform', { value: was });
    }
  };

  it('forgives a folder Windows still holds, and nothing else', () => {
    expect(as('win32', 'EPERM')).toBe(true);
    expect(as('win32', 'EBUSY')).toBe(true);
    expect(as('win32', 'ENOENT')).toBe(false);
    // Elsewhere an EPERM is a real refusal.
    expect(as('linux', 'EPERM')).toBe(false);
    expect(leftBehind('not an error')).toBe(false);
  });
});
