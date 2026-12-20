import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { orbStatusText } from './orb-words.ts';

afterEach(() => setLanguage('en'));

// The badge on the assistant's button counts what the assistant asked the person (pending's own
// entries, `askedOf`). Away, those questions still wait for the person, so the words say that: never
// as something that waits for the assistant, and never silent beside a number.
describe('what the mark says in words beside its number', () => {
  const offline = { name: 'sol', state: 'offline' } as const;
  const listening = { name: 'sol', state: 'listening' } as const;

  it('says that questions of the assistant are left unanswered while it is away', () => {
    setLanguage('en');
    expect(orbStatusText(offline, 2)).toBe('sol is offline. It left you 2 questions unanswered');
    expect(orbStatusText(offline, 1)).toBe('sol is offline. It left you 1 question unanswered');
    expect(orbStatusText(offline, 0)).toBe('sol is offline');
  });

  it('says that it asks while it listens', () => {
    setLanguage('en');
    expect(orbStatusText(listening, 2)).toBe('sol is listening. It asks you 2 questions');
  });
});
