import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTools, forbiddenPlace, runTool, stopTools } from './facts-tools.ts';

const REAL_ENV = { ...process.env, OTEA_FACTS_TOOLS: undefined };
const real = findTools(REAL_ENV);
const withFfmpeg = real.ffmpeg === undefined ? it.skip : it;
const exe = process.platform === 'win32' ? '.exe' : '';
// What the system's own folders hold (a CI image may have ffmpeg in /usr/bin): a planted tool must
// leave the answer exactly as this, never with the planted file in it.
const baseline = findTools({ PATH: '', OTEA_FACTS_TOOLS: undefined }, []);
// An explicit path that is refused is final for its tool: no system folder stands in for it.
const { ffmpeg: _systemFfmpeg, ...baselineButFfmpeg } = baseline;

// Where a tool may come from: only where the person put it, never where an agent can plant one.
describe('finding the tools', () => {
  let root: string;

  // A file with the name of a tool, executable, where an agent could have left it.
  const plant = (folder: string, name = 'ffmpeg') => {
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${name}${exe}`);
    writeFileSync(file, '#!/bin/sh\necho planted\n');
    chmodSync(file, 0o755);
    return file;
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'otea-tools-')));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  it('takes none from a relative entry, a node_modules, the project, a temporary folder, or a link into one', () => {
    plant(join(root, 'node_modules', '.bin'));
    plant(join(root, 'bin'));
    plant(join(root, 'tools'));
    const path = ['.', 'node_modules/.bin', join(root, 'node_modules', '.bin'), join(root, 'bin')];
    const found = findTools({ PATH: path.join(delimiter), OTEA_FACTS_TOOLS: undefined }, [root]);
    expect(found.ffmpeg).toBe(baseline.ffmpeg);
    // Not even when the person's PATH is nothing but the planted folder, and the project is not named.
    const only = findTools({ PATH: join(root, 'tools'), OTEA_FACTS_TOOLS: undefined }, []);
    expect(only.ffmpeg).toBe(baseline.ffmpeg);
    // A link in a folder that is allowed to a planted file under the project is the project's.
    const elsewhere = mkdtempSync(join(realpathSync(process.cwd()), '.tools-test-'));
    try {
      symlinkSync(plant(join(root, 'linked')), join(elsewhere, `ffmpeg${exe}`));
      const linked = findTools({ PATH: elsewhere, OTEA_FACTS_TOOLS: undefined }, [root]);
      expect(linked.ffmpeg).toBe(baseline.ffmpeg);
    } catch {
      // a computer that lets no link be made says nothing of this
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('takes none from an explicit path under the project or a temporary folder, or one that is no executable', () => {
    const planted = plant(join(root, 'bin'));
    expect(findTools({ OTEA_FFMPEG: planted, PATH: '', OTEA_FACTS_TOOLS: undefined }, [])).toEqual(
      baselineButFfmpeg,
    );
    expect(findTools({ OTEA_FFMPEG: 'ffmpeg', PATH: '', OTEA_FACTS_TOOLS: undefined }, [])).toEqual(
      baselineButFfmpeg,
    );
    expect(
      findTools({ OTEA_FFMPEG: join(root, 'missing'), PATH: '', OTEA_FACTS_TOOLS: undefined }, []),
    ).toEqual(baselineButFfmpeg);
  });

  withFfmpeg('takes the real one behind a planted one that comes first on the PATH', () => {
    plant(join(root, 'first'));
    const folder = real.ffmpeg?.replace(/[\\/][^\\/]*$/, '') as string;
    const found = findTools(
      {
        PATH: [join(root, 'first'), 'node_modules/.bin', folder].join(delimiter),
        OTEA_FACTS_TOOLS: undefined,
      },
      [root],
    );
    expect(found.ffmpeg).toBe(real.ffmpeg);
  });

  it('takes a folder named ..x inside the project for inside it, and a sibling that only shares its name for outside', () => {
    // A project outside the temporary folder, so that only the project decides.
    const project = mkdtempSync(join(realpathSync(process.cwd()), '.tools-project-'));
    try {
      expect(forbiddenPlace(join(project, '..x', 'ffmpeg'), [project])).toBe(true);
      expect(forbiddenPlace(join(project, 'sub', 'ffmpeg'), [project])).toBe(true);
      expect(forbiddenPlace(join(project, '..', 'ffmpeg'), [project])).toBe(false);
      expect(forbiddenPlace(join(`${project}-other`, 'ffmpeg'), [project])).toBe(false);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('looks again when the tool it found is no longer there', () => {
    const folder = mkdtempSync(join(realpathSync(process.cwd()), '.tools-gone-'));
    try {
      const tool = join(folder, 'ffmpeg-here');
      writeFileSync(tool, 'x');
      chmodSync(tool, 0o755);
      const env = { PATH: '', OTEA_FFMPEG: tool, OTEA_FACTS_TOOLS: undefined };
      expect(findTools(env, []).ffmpeg).toBe(tool);
      rmSync(tool);
      expect(findTools(env, []).ffmpeg).toBeUndefined();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('knows what a forbidden place is', () => {
    expect(forbiddenPlace(join(root, 'a', 'ffmpeg'), [root])).toBe(true);
    expect(forbiddenPlace(join(tmpdir(), 'x', 'ffmpeg'), [])).toBe(true);
    expect(forbiddenPlace(join('C:', 'apps', 'node_modules', '.bin', 'ffmpeg'), [])).toBe(true);
    expect(forbiddenPlace(join(root, 'ffmpeg'), [join(root, 'other')])).toBe(true);
  });
});

// A tool that never ends is killed at its time, and every tool still running is killed when the server stops.
describe('running a tool', () => {
  const sleeper = ['-e', 'setTimeout(() => {}, 60000)'];

  it('kills it when its time is up, with no asking, and says it took too long', async () => {
    const started = performance.now();
    const ran = await runTool(process.execPath, sleeper, 300);
    expect(ran).toMatchObject({ ok: false });
    expect(ran.ok === false && ran.why).toMatch(/took longer/);
    // It did not wait for the sixty seconds it asked for.
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it('kills what is running when the server stops', async () => {
    const running = runTool(process.execPath, sleeper, 60_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    stopTools();
    const ran = await running;
    expect(ran.ok).toBe(false);
  });

  it('answers with what a tool says when it fails, cut to a line', async () => {
    const ran = await runTool(
      process.execPath,
      ['-e', 'console.error("first\\nlast words"); process.exit(3)'],
      10_000,
    );
    expect(ran).toEqual({ ok: false, why: 'last words' });
  });
});
