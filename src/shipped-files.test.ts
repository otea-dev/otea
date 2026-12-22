import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script, with no types.
import { buildCli } from '../scripts/build-cli.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const slashed = (path: string) => relative(root, path).replaceAll('\\', '/');

// A file of the tests: their helpers, their setup, their data.
const TEST_ONLY =
  /(^|\/)(test|fixtures)\/|\.test\.tsx?$|(^|\/)(testing[\w.-]*|[\w-]*-testing|test-(setup|hide-consoles|no-spawn|git-stderr))\.(ts|mjs)$/;

// What a test gives the person check in place of the machine's processes.
const INJECTS = /testing-table|testing-main|personsTerminal|agentsShell/;

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((each) =>
    each.isDirectory() ? filesUnder(join(folder, each.name)) : [join(folder, each.name)],
  );
}

// What the desktop app carries of src/ (desktop/scripts/stage-cli.mjs).
async function staged(): Promise<string[]> {
  // @ts-expect-error: a plain script, with no types.
  const { shipped } = await import('../desktop/scripts/stage-files.mjs');
  return filesUnder(join(root, 'src')).filter((file) => shipped(file));
}

describe('what Otea ships', () => {
  it('stages no file of the tests into the desktop app', async () => {
    const files = await staged();

    expect(files.map(slashed)).toContain('src/cli/main.ts');
    expect(files.map(slashed).filter((file) => TEST_ONLY.test(file))).toEqual([]);
    expect(files.filter((file) => INJECTS.test(readFileSync(file, 'utf8'))).map(slashed)).toEqual(
      [],
    );
  });

  it('stages every file that a staged one imports', async () => {
    const files = await staged();
    const there = new Set(files);

    const missing = files.flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(
          /(?:from|import\()\s*'(\.{1,2}\/[^']+\.(?:ts|mjs))'/g,
        ),
      ]
        .map((match) => resolve(dirname(file), match[1] as string))
        .filter((target) => target.startsWith(join(root, 'src')) && existsSync(target))
        .filter((target) => !there.has(target))
        .map((target) => `${slashed(file)} imports ${slashed(target)}`),
    );

    expect(missing).toEqual([]);
  });

  it('builds the npm package from no file of the tests', async () => {
    const { files } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      files: string[];
    };
    expect(files.filter((each) => /^(src|test)\b/.test(each))).toEqual([]);
    const out = mkdtempSync(join(tmpdir(), 'otea-build-'));
    try {
      await buildCli(join(out, 'cli'));

      const built = filesUnder(out).filter((file) => file.endsWith('.js'));
      expect(built.filter((file) => INJECTS.test(readFileSync(file, 'utf8')))).toEqual([]);
      // esbuild names each source file it took in.
      const taken = built.flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(/^\/\/ (src\/\S+|test\/\S+)$/gm)].map(
          (match) => match[1] as string,
        ),
      );
      expect(taken).toContain('src/cli/main.ts');
      expect(taken.filter((file) => TEST_ONLY.test(file))).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 60_000);
});
