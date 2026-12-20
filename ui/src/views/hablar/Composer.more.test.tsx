// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// On a short phone page the suggestions and «Retomar un tema» stand behind one button in the box
// (room.css draws the rest). The button is the only way to them there, so it must open and close
// them, say which it is doing, and never cost what is typed or where the focus is.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('en');
  globalThis.localStorage?.clear();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

async function open(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  page = mount(
    <AppTestProvider value={testApp({ phone: true })}>
      <Composer onSent={() => undefined} onTag={() => undefined} {...props} />
    </AppTestProvider>,
  );
  await settle();
  const root = page.root;
  return {
    set: root.querySelector('.hb-composer') as HTMLElement,
    more: root.querySelector('.hb-more') as HTMLButtonElement,
    box: root.querySelector('.hb-composer textarea') as HTMLTextAreaElement,
    chips: () => [...root.querySelectorAll<HTMLButtonElement>('.hb-suggs button')],
  };
}

describe('the suggestions behind the box’s button', () => {
  it('opens and closes them, and says which in its state, under the suggestions’ own name', async () => {
    const { set, more } = await open();
    expect(more.getAttribute('aria-label')).toBe('Suggestions');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(set.dataset.more).toBeUndefined();
    await press(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(set.dataset.more).toBeDefined();
    await press(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(set.dataset.more).toBeUndefined();
  });

  it('keeps what is typed, and the suggestions in the page for a reader, whether open or not', async () => {
    const { more, box, chips } = await open();
    const all = chips().length;
    expect(all).toBeGreaterThan(1);
    await typeInto(box, 'revisa los pagos');
    await press(more);
    await press(more);
    expect(box.value).toBe('revisa los pagos');
    expect(chips().length).toBe(all);
  });

  it('closes when a suggestion is taken, adds it to the words and leaves the box focused', async () => {
    const { set, more, box, chips } = await open();
    await typeInto(box, 'primero');
    await press(more);
    const first = chips().find((chip) => !chip.classList.contains('hb-jot'));
    await press(first);
    expect(set.dataset.more).toBeUndefined();
    expect(box.value.startsWith('primero ')).toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it('is not offered where the box writes in an open topic, which has no suggestions of its own', async () => {
    const { more } = await open({ topic: { id: 't1', name: 'Pagos' } });
    expect(more).toBeNull();
  });
});
