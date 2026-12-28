import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FaultPlace } from '../core/fault.ts';
import { errorLines, faultsDir, type Keeping, keepFault, recentFaults } from './fault-log.ts';

const AT = Date.parse('2026-12-28T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

// Everything a report must never carry.
const PRIVATE =
  /ana|Perez|secret|Plan de|acme|hunter2|ghp_|127\.0\.0\.1|192\.168|token|\?|\.ssh|Users|home\//i;

describe('the log of Otea’s own faults', () => {
  let home: string;
  const keep = (fault: Keeping['fault'], now = AT, where: FaultPlace = 'server', root?: string) =>
    keepFault(
      {
        home,
        where,
        version: '0.36.0',
        fault,
        built: (file) => file === 'assets/index-Ab12.js',
        ...(root ? { root } : {}),
      },
      now,
    );
  const stored = () =>
    readdirSync(faultsDir(home))
      .map((file) => readFileSync(join(faultsDir(home), file), 'utf8'))
      .join('\n');

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-faults-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

  it('keeps the class, the code and Otea’s own places, and nothing the message or stack quote', () => {
    const windows = new TypeError(
      "Cannot read properties of undefined (reading 'Plan de Ana: secret')\n    at C:\\Users\\Ana Perez\\acme\\src\\secret.ts:1:1",
    );
    windows.stack = [
      `TypeError: ${windows.message}`,
      '    at listItems (file:///C:/Program%20Files%20(x86)/otea/src/app/items.ts:120:5)',
      '    at C:\\Users\\Ana Perez\\acme\\src\\secret.ts:9:9',
      '    at file:///c:/program%20files%20(x86)/otea/node_modules/hono/dist/x.js:1:1',
      '    at async c:\\Program Files (x86)\\otea\\src\\server\\server.ts:88:3',
      '    at node:internal/process/task_queues:105:5',
    ].join('\n');
    keep({ error: windows }, AT, 'server', 'C:\\Program Files (x86)\\otea\\');

    const posix = Object.assign(
      new Error("ENOENT: no such file or directory, open '/home/ana/.ssh/acme?token=hunter2'"),
      { code: 'ENOENT', syscall: 'open', path: '/home/ana/.ssh/acme' },
    );
    posix.stack = `Error: ${posix.message}\n    at read (/opt/otea/dist/app/home.js:3:7)\n    at /home/ana/acme/dist/build.js:1:1`;
    keep({ error: posix }, AT + 1, 'server', '/opt/otea');

    // What a page sends, however it was thrown.
    keep(
      {
        error: {
          name: 'Plan de Ana',
          message: 'ghp_abcdefghijklmnopqrstuvwxyz1234 is not a function',
          code: 'secret_code',
          stack:
            'run@http://192.168.1.20:4400/assets/index-Ab12.js:4:900\n    at http://127.0.0.1:4400/p/acme-x1y2z3/?token=hunter2:1:1',
        },
      },
      AT + 2,
      'page',
    );
    // Words that only look like a class, a code or a built file.
    keep(
      {
        error: {
          name: 'AnaPerezAcmeError',
          message: '',
          stack: 'x\n    at x (http://h/assets/Ana_Perez_contract.js:1:1)',
        },
      },
      AT + 2.5,
      'page',
    );
    keep({ error: Object.assign(new Error('x'), { code: 'EANA_PEREZ', stack: '' }) }, AT + 2.7);
    keep({ error: 'secret thrown as a string' }, AT + 3);
    keep({ error: new Error('El item «Plan de Ana» no existe') }, AT + 4);

    expect(stored()).not.toMatch(PRIVATE);
    expect(errorLines(home, 10, AT + 5)).toEqual([
      // Thrown from this file, which is Otea's: its place is kept, its words are not.
      expect.stringMatching(/server 0\.36\.0 Error at src\/app\/fault-log\.test\.ts:\d+:\d+$/),
      '2026-12-28T12:00:00Z server 0.36.0 ThrownValueError',
      '2026-12-28T12:00:00Z server 0.36.0 Error',
      '2026-12-28T12:00:00Z page 0.36.0 Error',
      '2026-12-28T12:00:00Z page 0.36.0 Error: a value is not a function at assets/index-Ab12.js:4:900',
      '2026-12-28T12:00:00Z server 0.36.0 Error [ENOENT]: system call open failed at dist/app/home.js:3:7',
      '2026-12-28T12:00:00Z server 0.36.0 TypeError: Cannot read properties of undefined at src/app/items.ts:120:5 < src/server/server.ts:88:3',
    ]);
  });

  it('counts a repeat in its own entry, a loop included, and forgets what is old or too much', () => {
    const loop = new RangeError('Maximum call stack size exceeded');
    loop.stack = undefined as never;
    for (let i = 0; i < 1000; i++) keep({ error: loop }, AT + i);
    keep({ error: loop }, AT + 5_000);
    expect(readdirSync(faultsDir(home))).toHaveLength(1);
    expect(recentFaults(home, AT + 5_000)).toMatchObject([{ count: 1001 }]);
    expect(errorLines(home, 10, AT + 5_000)[0]).toContain(' x1001');

    // Each place has its share: a flood of a page's faults never takes the server's entry.
    for (let i = 0; i < 70; i++)
      keep({ own: { name: 'Error', message: `flood ${i}` } }, AT + 10_000 + i * 3_000, 'page');
    const after = recentFaults(home, AT + 400_000);
    expect(after.filter(({ where }) => where === 'page')).toHaveLength(60);
    expect(after.filter(({ where }) => where === 'server')).toHaveLength(1);

    // Fifteen days later nothing is told, and the next fault sweeps the files away.
    expect(errorLines(home, 10, AT + 15 * DAY)).toEqual([]);
    keep({ own: { name: 'Error', message: 'today' } }, AT + 15 * DAY);
    expect(readdirSync(faultsDir(home))).toHaveLength(1);
  });

  it('sweeps only its own files, and touches nothing behind a link', () => {
    const old = (path: string) => {
      writeFileSync(path, 'theirs');
      utimesSync(path, 0, 0);
    };
    const theirs = join(home, 'theirs');
    mkdirSync(theirs);
    old(join(theirs, 'photo.json'));
    symlinkSync(theirs, faultsDir(home), 'junction');
    keep({ error: new TypeError('x') });
    expect(readdirSync(theirs)).toEqual(['photo.json']);

    unlinkSync(faultsDir(home));
    mkdirSync(faultsDir(home));
    old(join(faultsDir(home), 'photo.json'));
    keep({ error: new TypeError('x') }, AT + 5_000);
    expect(readdirSync(faultsDir(home))).toHaveLength(2);
    expect(readdirSync(faultsDir(home))).toContain('photo.json');
  });

  it('never throws and never makes the Otea home', () => {
    const none = join(home, 'gone');
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw new Error('no');
        },
      },
    );
    expect(() => {
      keepFault({ home: none, where: 'server', version: '1.0.0', fault: { error: new Error() } });
      keepFault({ home, where: 'server', version: '1.0.0', fault: { error: hostile } });
    }).not.toThrow();
    expect(existsSync(none)).toBe(false);
    expect(errorLines(none)).toEqual([]);
  });
});
