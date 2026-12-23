import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// A signed Mac build runs with the hardened runtime, which gives no microphone without its
// entitlement: dictation would fail there and nowhere else.

const desktop = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, desktop), 'utf8');

describe('the signed Mac build', () => {
  const { mac } = parse(read('electron-builder.yml')) as {
    mac: { entitlements?: string; entitlementsInherit?: string };
  };

  it.each(['entitlements', 'entitlementsInherit'] as const)(
    'may use the microphone and keeps what Electron needs (%s)',
    (key) => {
      const path = mac[key];
      expect(path).toBeDefined();
      const granted = [...read(path as string).matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map(
        (m) => m[1],
      );
      expect(granted.sort()).toEqual([
        'com.apple.security.cs.allow-jit',
        'com.apple.security.cs.allow-unsigned-executable-memory',
        'com.apple.security.cs.disable-library-validation',
        'com.apple.security.device.audio-input',
      ]);
    },
  );
});
