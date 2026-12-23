import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// Builds the service worker (sw.ts) into /sw.js beside the app, on its own, as one classic script:
// the files the app is made of, listed at build time, are what it keeps for opening without the
// PC; their names (hashed by content) make the version, so any change makes a new version.

// The speech engine of dictation (its worker and ONNX Runtime): large, and only for who dictates.
const RUNTIME = /^assets\/(dictation\.worker|ort)[^/]*\.(js|mjs|wasm)$/;

// What the app opens with: the page, its built files, its icons and its manifest. Not the source
// maps, not the old .woff fonts (every browser that runs a service worker takes .woff2), not the
// speech engine (kept when it is first used, runtimeList), and not the service worker itself.
export function precacheList(bundled: readonly string[], publicFiles: readonly string[]): string[] {
  const files = [...bundled, ...publicFiles]
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => !/\.(map|woff)$/.test(name) && name !== 'sw.js' && name !== 'index.html')
    .filter((name) => !RUNTIME.test(name))
    .map((name) => `/${name}`);
  return ['/index.html', ...[...new Set(files)].sort()];
}

// What the service worker keeps the first time it is asked for, so that dictation opens without
// the PC afterwards.
export function runtimeList(bundled: readonly string[]): string[] {
  return bundled
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => RUNTIME.test(name))
    .map((name) => `/${name}`)
    .sort();
}

// The files the app is made of and the worker's own code: a change to either is a new version.
export function versionOf(list: readonly string[], code = ''): string {
  return createHash('sha256').update(list.join('\n')).update(code).digest('hex').slice(0, 12);
}

// What the worker is built with in place of its version, then swapped for it.
const UNVERSIONED = 'otea-unversioned';

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join('/'));
    }
  };
  walk(dir);
  return out;
}

const ENTRY = fileURLToPath(new URL('./sw.ts', import.meta.url));

export function serviceWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'otea-service-worker',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async generateBundle(_options, bundle) {
      const list = precacheList(Object.keys(bundle), publicDir ? filesUnder(publicDir) : []);
      const runtime = runtimeList(Object.keys(bundle));
      const { rolldown } = await import('rolldown');
      const build = await rolldown({
        input: ENTRY,
        transform: {
          define: {
            __OTEA_VERSION__: JSON.stringify(UNVERSIONED),
            __OTEA_PRECACHE__: JSON.stringify(list),
            __OTEA_RUNTIME__: JSON.stringify(runtime),
          },
        },
      });
      const { output } = await build.generate({ format: 'iife', minify: true });
      await build.close();
      const [chunk] = output;
      if (!chunk || chunk.type !== 'chunk') throw new Error('The service worker did not build');
      // The engine's names are in the worker's code, so a new engine is a new version too.
      const source = chunk.code.replaceAll(UNVERSIONED, versionOf(list, chunk.code));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
