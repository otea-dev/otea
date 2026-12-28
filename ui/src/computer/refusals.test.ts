// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postComputerFree, postComputerMode, postComputerSwitch } from '../api.ts';
import { setLanguage, t } from '../i18n/i18n.ts';

// What the turns refuse is said in the page's language, never with the database's own words.

afterEach(() => {
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('a refusal of the turns', () => {
  it.each([
    ['turns_unreadable', 'computer.refused.unreadable', () => postComputerSwitch(true)],
    ['turns_off', 'computer.refused.off', () => postComputerMode('all')],
    ['turn_held', 'computer.refused.held', () => postComputerFree(3)],
  ] as const)('words %s for the person', async (code, key, act) => {
    setLanguage('es');
    const message = 'Otea cannot use its turns file (database disk image is malformed)';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: { code, message } }, { status: 409 })),
    );
    await expect(act()).rejects.toMatchObject({ code, message: t(key) });
    expect(t(key)).not.toMatch(/database|turns file/);
  });
});
