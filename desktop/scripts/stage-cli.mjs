// Lays out in stage/otea the Otea CLI the packaged app carries (electron-builder copies it to the
// app's resources/otea): the checkout's root files (stage-files.mjs: the package and its lock, the
// license and the third-party notices), src without its tests, the built web UI, the presets and
// the schemas, and the production dependencies (all plain JavaScript). The app
// runs src/cli/main.ts on its own Electron as Node, which strips the types as Node does, so the
// files keep the paths they have in a checkout (src/server/ui.ts finds ../../ui/dist, and so on).
// Dictation on this computer runs some of the page's code: the files of ui/src the CLI imports are
// copied, and the speech model's process (src/app/voice-transcriber.ts) is bundled into one file,
// with ONNX Runtime's loader and parakeet.js inside (no production dependency; the runtime's
// WebAssembly is in ui/dist already).
// Needs the root's `npm ci` and `npm run build:ui` first. Run: node scripts/stage-cli.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ROOT_FILES } from './stage-files.mjs';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(desktop, '..');
const stage = join(desktop, 'stage', 'otea');

if (!existsSync(join(repo, 'ui', 'dist', 'index.html'))) {
  throw new Error('No built UI in ui/dist: run npm run build:ui at the root first');
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const file of ROOT_FILES) {
  cpSync(join(repo, file), join(stage, file));
}
const notTest = (path) => !/\.test\.ts$|[\\/]test-setup\.ts$/.test(path);
cpSync(join(repo, 'src'), join(stage, 'src'), { recursive: true, filter: notTest });
cpSync(join(repo, 'ui', 'dist'), join(stage, 'ui', 'dist'), { recursive: true });
cpSync(join(repo, 'presets'), join(stage, 'presets'), { recursive: true });
cpSync(join(repo, 'schemas'), join(stage, 'schemas'), { recursive: true });

const esm = {
  absWorkingDir: repo,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
};
const { metafile } = await build({
  ...esm,
  entryPoints: ['src/cli/main.ts'],
  outdir: 'unused',
  write: false,
  metafile: true,
  packages: 'external',
  logLevel: 'error',
});
for (const file of Object.keys(metafile.inputs).filter((path) => path.startsWith('ui/'))) {
  cpSync(join(repo, file), join(stage, file));
}
await build({
  ...esm,
  entryPoints: ['src/app/voice-transcriber.ts'],
  outfile: join(stage, 'src', 'app', 'voice-transcriber.js'),
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  legalComments: 'eof',
  logLevel: 'error',
});
// The bundle stands in for it.
rmSync(join(stage, 'src', 'app', 'voice-transcriber.ts'));

execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: stage,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
