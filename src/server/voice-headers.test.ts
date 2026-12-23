import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OteaEnv } from './session.ts';
import { mountUi } from './ui.ts';

// Dictation runs in the page: the desk's own headers say where the page and its workers may
// connect (itself, and the model's public source), and isolate it so the speech engine can use the
// device's cores.

describe('the headers of the page and its files', () => {
  let dir: string;
  const app = () => {
    const made = new Hono<OteaEnv>();
    mountUi(made, dir);
    return made;
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'otea-voice-headers-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Otea</title>');
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'dictation.worker-x.js'), 'self.onmessage = null;');
    writeFileSync(join(dir, 'sw.js'), '');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));

  it.each(['/p/alpha-aaaaaa/', '/pair', '/assets/dictation.worker-x.js', '/sw.js'])(
    '%s connects only to itself and the model source, and is isolated',
    async (path) => {
      const response = await app().request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-security-policy')).toBe(
        "connect-src 'self' blob: data: https://huggingface.co https://*.huggingface.co https://*.hf.co",
      );
      expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(response.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
    },
  );
});
