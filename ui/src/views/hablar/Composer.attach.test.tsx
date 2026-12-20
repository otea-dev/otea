// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// The attach button stands at the right of the field, beside Enviar, so the words are not boxed
// between two controls (the owner's call, on the desk, in the panel and on the phone).

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

describe('the composer', () => {
  it('has the field first, then the attach button, then Enviar (the suggestions button, drawn only on a short phone page, stands between them)', async () => {
    page = mount(
      <AppTestProvider value={testApp()}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    const row = page.root.querySelector('.hb-input');
    const order = [...(row?.children ?? [])]
      .filter((el) => !(el instanceof HTMLInputElement))
      .map((el) => el.className || el.tagName.toLowerCase());
    expect(order).toEqual(['textarea', 'hb-more', 'hb-attach', 'hb-send']);
  });
});
