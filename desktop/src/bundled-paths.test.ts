import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { unusedPresence } from '../scripts/unused-presence.mjs';

// The desktop workflow runs on a pull request only for the paths it lists. The app bundles files from
// outside its folder (the one reader of «what is new», the update state, the pending rules): a change to
// one of them must run it, and a file it no longer bundles must not stay listed.
const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

describe('what the desktop workflow runs for', () => {
  it('lists exactly the files outside desktop/ that the app bundles', async () => {
    const result = await build({
      entryPoints: [resolve(ROOT, 'desktop/src/main.ts'), resolve(ROOT, 'desktop/src/preload.ts')],
      bundle: true,
      write: false,
      outdir: 'unused',
      metafile: true,
      platform: 'node',
      format: 'esm',
      external: ['electron', 'electron-updater'],
      loader: { '.woff2': 'dataurl' },
      logLevel: 'error',
      plugins: [unusedPresence],
    });
    // Every file the entries reach, a module that only re-exports another among them (it has no bytes
    // of its own in what ships, and changing it changes what does). The one import not followed is the
    // one unused-presence marks as doing nothing, and only while nothing of it ships.
    const { inputs, outputs } = result.metafile;
    const ships = Object.values(outputs).flatMap((output) =>
      Object.entries(output.inputs).flatMap(([file, input]) =>
        input.bytesInOutput > 0 ? [file] : [],
      ),
    );
    const bundled = new Set(
      Object.values(outputs).flatMap((output) => (output.entryPoint ? [output.entryPoint] : [])),
    );
    for (const file of bundled)
      for (const { path, external } of inputs[file]?.imports ?? [])
        if (!external && !(path.endsWith('/app/presence.ts') && !ships.includes(path)))
          bundled.add(path);
    const outside = [...bundled]
      .map((input) => relative(ROOT, resolve(ROOT, input)).replaceAll('\\', '/'))
      .filter((path) => !path.startsWith('desktop/') && !path.includes('node_modules'))
      .sort();
    const yml = readFileSync(resolve(ROOT, '.github/workflows/desktop.yml'), 'utf8');
    const block = /pull_request:\n\s+paths:\n((?:\s+(?:#.*|- ".*")\n)+)/.exec(yml)?.[1] ?? '';
    const listed = [...block.matchAll(/- "([^"]+)"/g)]
      .map((m) => m[1] ?? '')
      .filter((path) => path !== 'desktop/**' && !path.startsWith('.github/'))
      .sort();
    expect(listed).toEqual(outside);
  });
});
