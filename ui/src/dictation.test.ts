import { describe, expect, it } from 'vitest';
import { dictationOf } from './dictation.ts';

describe('the dictation a computer has of its own', () => {
  it('is told on Windows (a touch laptop too) and on a Mac, never on an iPad, a phone or Linux', () => {
    expect(dictationOf('Win32', 10)).toBe('windows');
    expect(dictationOf('MacIntel', 0)).toBe('mac');
    expect(dictationOf('MacIntel', 5)).toBeNull();
    expect(dictationOf('iPhone', 5)).toBeNull();
    expect(dictationOf('Linux x86_64', 0)).toBeNull();
  });
});
