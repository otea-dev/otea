// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  autoLanguageTag,
  chooseLanguageSetting,
  languageSettled,
  setLanguage,
  startLanguage,
} from './i18n.ts';

// What the guide's moment about the language goes by: whether Otea chose the language by itself on
// this device, and so has something to tell.

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  setLanguage('en');
  window.localStorage.clear();
});

const opens = (languages: string[]) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  window.localStorage.clear();
  startLanguage();
};

describe('a language Otea took from the browser', () => {
  it('names the tag the browser asked for', () => {
    opens(['fr-FR', 'es-AR', 'en']);
    expect(autoLanguageTag()).toBe('es-AR');
    expect(languageSettled()).toBe(false);
  });

  it('has nothing to tell in English', () => {
    opens(['en-GB']);
    expect(autoLanguageTag()).toBeUndefined();
  });

  it('is settled once the person chooses one, also back to the browser’s', () => {
    opens(['es-AR']);
    chooseLanguageSetting('es');
    expect(autoLanguageTag()).toBeUndefined();
    chooseLanguageSetting('auto');
    expect(languageSettled()).toBe(true);
    expect(autoLanguageTag()).toBeUndefined();
  });

  it('is settled on a device that had the first-run card', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-AR']);
    window.localStorage.setItem('otea.languageNote', 'seen');
    startLanguage();
    expect(languageSettled()).toBe(true);
    expect(autoLanguageTag()).toBeUndefined();
  });
});
