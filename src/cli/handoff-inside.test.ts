import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { within } from './handoff-one.ts';

// A file the agent names is inside the copy only when it is below it: on Windows a path on another
// drive, or on a network share, has no relative path to the copy (path.relative answers the path
// itself), and that is no «inside».
describe('a file is inside the copy', () => {
  it('when it is below the copy', () => {
    expect(within(win32, 'C:\\repo\\wt', 'C:\\repo\\wt\\out\\a.txt')).toBe(true);
    expect(within(posix, '/repo/wt', '/repo/wt/out/a.txt')).toBe(true);
  });

  it('not when it is the copy itself, or beside it, or above it', () => {
    expect(within(posix, '/repo/wt', '/repo/wt')).toBe(false);
    expect(within(posix, '/repo/wt', '/repo/other/a.txt')).toBe(false);
    expect(within(posix, '/repo/wt', '/repo/a.txt')).toBe(false);
    expect(within(win32, 'C:\\repo\\wt', 'C:\\repo\\wt-two\\a.txt')).toBe(false);
  });

  it('not when it is on another drive or on a network path', () => {
    expect(within(win32, 'C:\\repo\\wt', 'D:\\repo\\wt\\a.txt')).toBe(false);
    expect(within(win32, 'C:\\repo\\wt', 'D:\\secrets.txt')).toBe(false);
    expect(within(win32, 'C:\\repo\\wt', '\\\\server\\share\\repo\\wt\\a.txt')).toBe(false);
  });
});
