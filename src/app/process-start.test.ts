import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { processStart, processStartAsync, startFromProc, useStartProbe } from './process-start.ts';

// Linux says when a process started in ticks since the boot; the date is those added to a boot time
// that moves when the clock is set (`ps lstart` moved an hour with the clock on a runner), and a live
// session noted before was then read as ended. The boot time is taken once for each boot.
describe('a start on Linux, after the clock is set', () => {
  // Field 22 (ticks) is 8675, 100 a second: 86 s after the boot.
  const line = `42 (node) S ${Array.from({ length: 18 }, () => 1).join(' ')} 8675 0 0\n`;
  const system = { stat: () => line, boot: () => 'boot-1', btime: () => 1_000_000 };
  const kept = () => join(mkdtempSync(join(tmpdir(), 'otea-boot-')), 'boot.json');

  it('reads the same, though the system’s boot time moved with it', () => {
    const file = kept();

    expect(startFromProc(42, system, file)).toBe(1_000_086_000);
    expect(startFromProc(42, { ...system, btime: () => 1_003_600 }, file)).toBe(1_000_086_000);
  });

  it('takes the boot time anew after another boot', () => {
    const file = kept();
    startFromProc(42, system, file);
    const rebooted = { ...system, boot: () => 'boot-2', btime: () => 2_000_000 };

    expect(startFromProc(42, rebooted, file)).toBe(2_000_086_000);
  });

  it('still reads it where nothing can be kept, and reads none of a process that is gone', () => {
    const nowhere = join(tmpdir(), 'otea-no-such-folder', 'boot.json');

    expect(startFromProc(42, system, nowhere)).toBe(1_000_086_000);
    expect(startFromProc(42, { ...system, stat: () => undefined }, nowhere)).toBeUndefined();
  });
});

// The start of a process, read from the system itself. The person's language must not change it: macOS
// writes the date in it, and one that could not be read made every session look unknown.
describe('when a process started', () => {
  const was = process.env.LC_ALL;
  afterEach(() => {
    if (was === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = was;
    useStartProbe();
  });

  it.each(['es_ES.UTF-8', 'ja_JP.UTF-8', 'C'])(
    'is read in %s',
    async (locale) => {
      process.env.LC_ALL = locale;
      useStartProbe();
      const about = Date.now() - process.uptime() * 1000;
      for (const started of [processStart(process.pid), await processStartAsync(process.pid)]) {
        expect(started).toBeDefined();
        expect(Math.abs((started ?? 0) - about)).toBeLessThan(60_000);
      }
    },
    40_000,
  );
});
