import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { errorLines } from '../../src/app/fault-log.ts';
import { watchDesktopFaults } from './faults.ts';

describe('the desktop app’s own faults', () => {
  const home = mkdtempSync(join(tmpdir(), 'otea-desktop-faults-'));
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

  it('keeps a rejection Electron only warns of and a page’s process that died', () => {
    const app = new EventEmitter();
    const process = new EventEmitter();
    watchDesktopFaults({ app, process, home, version: '0.36.0', root: '/opt/Otea/app.asar' });
    const warn = (message: string) =>
      process.emit('warning', { name: 'UnhandledPromiseRejectionWarning', message });
    // Electron's two warnings of one rejection, as measured on Electron 45.
    warn(
      'TypeError: secret is not a function\n    at open (file:///opt/Otea/app.asar/dist/main.mjs:10:2)',
    );
    warn('Unhandled promise rejection. This error originated either by throwing inside of …');
    app.emit('render-process-gone', {}, {}, { reason: 'clean-exit', exitCode: 0 });
    app.emit('render-process-gone', {}, {}, { reason: 'oom', exitCode: -36861 });

    expect(errorLines(home).map((line) => line.replace(/^\S+ /, ''))).toEqual([
      "desktop 0.36.0 RendererGoneError: the page's process oom, exit code -36861",
      'desktop 0.36.0 TypeError: a value is not a function at dist/main.mjs:10:2',
    ]);
  });
});
