import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_EVIDENCE_BYTES } from '../core/evidence.ts';
import { readEvidence } from './evidence.ts';
import { stageCopy } from './file-content.ts';

// The copy a command makes of the file it names. A file can grow between being measured and being
// copied: `grown` is one that is measured small here. What the copy writes is counted.
const grown = vi.hoisted(() => ({ path: '', written: 0 }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    statSync: (...args: Parameters<typeof fs.statSync>) => {
      const stats = fs.statSync(...args);
      if (args[0] === grown.path && stats) stats.size = 1;
      return stats;
    },
    writeSync: (fd: number, bytes: Uint8Array, at?: number) => {
      const written = fs.writeSync(fd, bytes, at);
      grown.written += written;
      return written;
    },
  };
});

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-copy-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

describe('the copy of a file a command names', () => {
  it('stops at the limit when the file grew, and is refused as one over it', () => {
    const path = join(root, 'run.log');
    writeFileSync(path, Buffer.alloc(MAX_EVIDENCE_BYTES + 5 * 1024 * 1024));
    Object.assign(grown, { path, written: 0 });

    expect(() => readEvidence(root, path)).toThrow('run.log is over the 50 MB evidence limit');

    expect(grown.written).toBeLessThanOrEqual(MAX_EVIDENCE_BYTES + 1);
    expect(existsSync(join(root, 'incoming')) ? readdirSync(join(root, 'incoming')) : []).toEqual(
      [],
    );
  });

  it('never makes the data folder of a project that is gone', () => {
    const path = join(root, 'run.log');
    writeFileSync(path, 'ran');
    const gone = join(root, 'gone');

    expect(() => stageCopy(gone, path)).toThrow('nothing was stored');

    expect(existsSync(gone)).toBe(false);
  });
});
