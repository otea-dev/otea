// What dictation on this computer needs staged beside the CLI's source (stage-cli.mjs): it runs some
// of the page's code, so the files of ui/src the CLI imports are copied, and the speech model's
// process (src/app/voice-transcriber.ts) is bundled into one file, with ONNX Runtime's loader and
// parakeet.js inside (no production dependency; the runtime's WebAssembly is in ui/dist already).
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

export async function stageVoice(repo, stage) {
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
  rmSync(join(stage, 'src', 'app', 'voice-transcriber.ts'), { force: true });
}
