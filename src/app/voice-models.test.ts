import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model } from '../../ui/src/voice/catalog.ts';
import { download } from '../../ui/src/voice/store.ts';
import { diskCache } from './voice-models.ts';

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, writeFile: vi.fn(real.writeFile) };
});

describe('a disk with no room for the model', () => {
  const bytes = new TextEncoder().encode('speech');
  const model = {
    repo: 'someone/tiny',
    revision: 'abc123',
    part: 1024,
    files: [
      {
        name: 'onnx/tiny.onnx',
        bytes: bytes.length,
        parts: [createHash('sha256').update(bytes).digest('hex')],
      },
    ],
  } as unknown as Model;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'otea-voice-full-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));

  const files = () =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) =>
      statSync(join(dir, name)).isFile(),
    );
  const get = () =>
    download(model, {
      caches: diskCache(dir),
      fetch: async () => new Response(bytes, { status: 206 }),
    });

  it('is said as full, leaves nothing half written, and takes the model once there is room', async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(
      Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }),
    );

    await expect(get()).rejects.toMatchObject({ code: 'full' });
    expect(files()).toEqual([]);

    await get();
    expect(files()).toHaveLength(1);
  });
});
