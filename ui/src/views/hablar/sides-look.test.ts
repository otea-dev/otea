// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepLook, storedLook } from './sides-look.ts';

// A browser whose storage reads but does not write (site data blocked, a full quota) still switches
// for this page: the choice is not lost to the old value it reads back.

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a storage that does not write', () => {
  it('keeps the choice for this page, whatever the storage still reads', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'together',
      setItem: () => {
        throw new Error('quota');
      },
    });
    keepLook('apart');
    expect(storedLook()).toBe('apart');
  });
});
