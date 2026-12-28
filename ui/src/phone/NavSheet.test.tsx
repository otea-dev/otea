import { describe, expect, it } from 'vitest';
import { renderIn, testApp } from '../shell/test-app.ts';
import { NavBody } from './NavSheet.tsx';

// The phone's Panel is its side menu: its number of every project says what it leaves out, as the
// desk's does.

describe('the row of every project on the phone', () => {
  it('says which project its number leaves out, and marks it', () => {
    const html = renderIn(
      testApp(),
      <NavBody
        route={{ view: 'toca' }}
        toca={0}
        everywhere={2}
        unread="No se pudo leer Gone."
        boards={[]}
        onGo={() => {}}
        onPrefs={() => {}}
      />,
    );
    expect(html).toContain('No se pudo leer Gone.');
    expect(html).toContain('unread-mark');
  });
});
