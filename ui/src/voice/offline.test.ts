import { describe, expect, it } from 'vitest';
import { precacheList, runtimeList } from '../offline/sw-build.ts';
import { swRoute } from '../offline/sw-routes.ts';

// The speech engine is large and only for who dictates: installing the app does not download it,
// and once it was used it opens without the PC.

const BUILT = [
  'index.html',
  'assets/index-abc.js',
  'assets/dictation.worker-x.js',
  'assets/ort-wasm-simd-threaded-y.wasm',
  'assets/ort-wasm-simd-threaded-z.mjs',
];

describe('the speech engine and the installed app', () => {
  it('is left out of what the install downloads', () => {
    expect(precacheList(BUILT, [])).toEqual(['/index.html', '/assets/index-abc.js']);
    expect(runtimeList(BUILT)).toEqual([
      '/assets/dictation.worker-x.js',
      '/assets/ort-wasm-simd-threaded-y.wasm',
      '/assets/ort-wasm-simd-threaded-z.mjs',
    ]);
  });

  it('is kept the first time it is used', () => {
    const runtime = new Set(runtimeList(BUILT));
    const route = (path: string) =>
      swRoute(
        { method: 'GET', url: `https://pc.example${path}`, mode: 'same-origin' },
        'https://pc.example',
        new Set(precacheList(BUILT, [])),
        runtime,
      );
    expect(route('/assets/ort-wasm-simd-threaded-y.wasm')).toBe('runtime');
    expect(route('/assets/index-abc.js')).toBe('static');
  });
});
