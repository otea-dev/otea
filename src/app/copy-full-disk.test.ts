import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPY_PROBLEM, evidenceDir, evidenceFile, namedReadCopy } from './evidence.ts';

vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  copyFileSync: () => {
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  },
}));

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'otea-full-'));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe('a copy to read on a full disk', () => {
  it('is not given, with the full disk as the reason and nothing left aside', () => {
    const sha256 = createHash('sha256').update('bytes').digest('hex');
    mkdirSync(evidenceDir(dataDir));
    writeFileSync(evidenceFile(dataDir, sha256), 'bytes');

    const copy = namedReadCopy(dataDir, '1', { sha256, filename: 'a.txt' });

    expect(copy).toEqual({ problem: 'full' });
    expect(COPY_PROBLEM.full).toContain('the disk is full');
    expect(readdirSync(join(dataDir, 'files', '1'))).toEqual([]);
  });
});
