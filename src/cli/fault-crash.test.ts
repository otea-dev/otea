import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errorLines } from '../app/fault-log.ts';

// The entry serve's tests use (test/testing-main.ts): the command refuses whom it cannot place.
const MAIN = fileURLToPath(new URL('../../test/testing-main.ts', import.meta.url));

describe('a crash of otea serve', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-crash-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

  it.each([
    ['an uncaught error', 'throw error;'],
    ['a rejection nothing handled', 'void Promise.reject(error);'],
  ])('ends it as before after %s, and is kept', (_what, fails) => {
    // Once the server serves, something in its process breaks.
    const boom = join(home, 'boom.mjs');
    writeFileSync(
      boom,
      `import { existsSync } from 'node:fs';
       const timer = setInterval(() => {
         if (!existsSync(${JSON.stringify(join(home, 'serve.json'))})) return;
         clearInterval(timer);
         const error = new TypeError('secret of Ana is not a function');
         ${fails}
       }, 50);`,
    );
    const { OTEA_AGENT: _agent, ...env } = process.env;
    const ended = spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--import',
        pathToFileURL(boom).href,
        MAIN,
        'serve',
        '--no-open',
        '--port',
        '0',
      ],
      { cwd: home, env: { ...env, OTEA_HOME: home }, encoding: 'utf8', timeout: 40_000 },
    );

    expect(ended.status).toBe(1);
    expect(ended.stderr).toContain('TypeError: secret of Ana is not a function');
    expect(ended.stderr).toContain(`Node.js ${process.version}`);
    expect(errorLines(home)).toEqual([
      expect.stringMatching(/ server \S+ TypeError: a value is not a function$/),
    ]);
  });
});
