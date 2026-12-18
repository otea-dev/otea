import { afterEach, describe, expect, it } from 'vitest';
import { processStart, processStartAsync, useStartProbe } from './process-start.ts';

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
