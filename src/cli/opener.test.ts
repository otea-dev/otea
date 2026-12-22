import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { openCommand, systemOpener } from './opener.ts';

const URL = 'http://127.0.0.1:4400/auth?token=a&b=c';

function fakeSpawn(outcome: 'spawn' | 'error') {
  const unref = vi.fn();
  const spawn = vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { unref });
    queueMicrotask(() => child.emit(outcome, new Error('ENOENT')));
    return child;
  });
  return { spawn, unref };
}

describe('opener', () => {
  // The url carries a sign-in: the program that gets it is the system's own, by its whole path. A
  // name would be looked for on the PATH, and on Windows in the folder the command runs in first.
  it.each([
    ['win32', /^[A-Z]:\\.*\\System32\\rundll32\.exe$/i, ['url.dll,FileProtocolHandler', URL]],
    ['darwin', /^\/usr\/bin\/open$/, [URL]],
    ['linux', /^\/usr\/bin\/xdg-open$/, [URL]],
    ['freebsd', /^\/usr\/local\/bin\/xdg-open$/, [URL]],
  ] as const)(
    'opens the url on %s with the system’s program, without a shell',
    (platform, command, args) => {
      const there = (path: string) =>
        path === (platform === 'freebsd' ? '/usr/local/bin/xdg-open' : '/usr/bin/xdg-open');

      const found = openCommand(platform, URL, there);

      expect(found.command).toMatch(command);
      expect(found.args).toEqual(args);
    },
  );

  it('spawns the command detached and lets the process exit without it', async () => {
    const { spawn, unref } = fakeSpawn('spawn');

    await systemOpener('linux', spawn)(URL);

    expect(spawn).toHaveBeenCalledWith(expect.stringMatching(/^\/.*\/xdg-open$/), [URL], {
      detached: true,
      stdio: 'ignore',
    });
    expect(unref).toHaveBeenCalled();
  });

  it('rejects when the command cannot be started', async () => {
    const { spawn } = fakeSpawn('error');

    await expect(systemOpener('linux', spawn)(URL)).rejects.toThrow('ENOENT');
  });
});
