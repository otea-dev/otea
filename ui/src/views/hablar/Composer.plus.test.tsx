// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { SUGGESTIONS } from '../../conversation.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { ROOM_QUERY } from '../../styles/phone-media.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// On a phone's page (room.css) the box has one button, the «+», and what else it offers (attach, pick
// up a topic, jot an idea, the suggestions) is a menu over it, as the app's other menus are. In an
// open topic there is only the clip to offer, so the clip stands in the «+»'s place.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('en');
  globalThis.localStorage?.clear();
  // A phone's page: the one query the layout reads, and a reader who asks for less motion (the menu's
  // choice then closes it at once).
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === ROOM_QUERY || query.includes('prefers-reduced-motion'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

async function open(props: Partial<Parameters<typeof Composer>[0]> = {}, onNew = vi.fn()) {
  const onTag = vi.fn();
  page = mount(
    <AppTestProvider value={testApp({ phone: true, newItem: onNew })}>
      <Composer onSent={() => undefined} onTag={onTag} {...props} />
    </AppTestProvider>,
  );
  await settle();
  const root = page.root;
  return {
    onTag,
    onNew,
    set: root.querySelector('.hb-composer') as HTMLElement,
    plus: () => root.querySelector('.hb-plus') as HTMLButtonElement | null,
    clip: () => root.querySelector('.hb-attach') as HTMLButtonElement | null,
    box: root.querySelector('.hb-composer textarea') as HTMLTextAreaElement,
    picker: root.querySelector('input[type="file"]') as HTMLInputElement,
    menu: () => document.querySelector('[role="menu"]') as HTMLElement | null,
    rows: () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')],
    row: (word: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
        (el) => el.textContent?.trim() === word,
      ),
  };
}

// Whether the «+» says its menu is shut (the menu itself stays in the page for the moment it takes
// to fold away).
const shut = (plus: () => HTMLButtonElement | null) =>
  plus()?.getAttribute('aria-expanded') === 'false';

describe('the box’s one button, and the menu behind it', () => {
  it('has the «+» and no clip, and says what it opens: attach, the topic, the jot, a line, the suggestions', async () => {
    const { plus, clip, rows, menu, set } = await open();
    expect(clip()).toBeNull();
    expect(set.querySelector('.hb-suggs')).toBeNull();
    expect(set.querySelector('.tm-resume')).toBeNull();
    expect(plus()?.getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();
    await press(plus());
    expect(plus()?.getAttribute('aria-expanded')).toBe('true');
    expect(menu()?.getAttribute('aria-label')).toBe('Suggestions');
    expect(rows().map((el) => el.textContent?.trim())).toEqual([
      'Attach files',
      'Pick up a topic',
      'Jot an idea',
      ...SUGGESTIONS.map((key) => t(key)),
    ]);
    // the three that are actions carry an icon, and a thin line stands before the suggestions
    expect(rows().filter((el) => el.querySelector('svg')).length).toBe(3);
    const line = menu()?.querySelector('.prule');
    expect(line?.nextElementSibling).toBe(rows()[3]);
  });

  it('opens the file picker in the tap of the attach row itself, with the input outside the menu', async () => {
    const { plus, row, picker } = await open();
    expect(picker.closest('[role="menu"]')).toBeNull();
    const clicks = vi.spyOn(picker, 'click');
    await press(plus());
    await act(async () => {
      row('Attach files')?.click();
      // before anything else runs: a browser refuses a picker that is opened later than the tap
      expect(clicks).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(shut(plus)).toBe(true);
  });

  it('puts a suggestion in the box after what was there, closes, and leaves the box focused', async () => {
    const { plus, row, box } = await open();
    await typeInto(box, 'primero');
    await press(plus());
    await press(row(t('hablar.sugg.done')));
    await settle();
    expect(box.value).toBe(`primero ${t('hablar.sugg.done')}`);
    expect(shut(plus)).toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it('jots an idea and closes', async () => {
    const { plus, row, onNew } = await open();
    await press(plus());
    await press(row('Jot an idea'));
    await settle();
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(shut(plus)).toBe(true);
  });

  it('asks for the topics picker from the «+», where it opens over the box, and closes', async () => {
    const { plus, row, onTag } = await open();
    await press(plus());
    await press(row('Pick up a topic'));
    await settle();
    expect(onTag).toHaveBeenCalledTimes(1);
    expect(onTag.mock.calls[0]?.[0]).toBe(plus());
    expect(shut(plus)).toBe(true);
  });

  it('has no row for topics where there are none to pick up, and none while one is picked', async () => {
    const without = await open({ onTag: undefined });
    await press(without.plus());
    expect(without.row('Pick up a topic')).toBeUndefined();
    expect(without.rows().length).toBe(5);
    page?.unmount();
    const picked = await open({ topic: { id: 't1', name: 'Pagos' }, onUntag: () => undefined });
    await press(picked.plus());
    expect(picked.row('Pick up a topic')).toBeUndefined();
    // what the message already carries stays over the box, never in the menu
    expect(picked.set.querySelector('.tm-chip')?.textContent).toContain('Pagos');
  });

  it('closes on Escape, on a tap outside and on sending', async () => {
    const { plus, menu, box, set } = await open();
    await press(plus());
    expect(menu()).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle();
    expect(shut(plus)).toBe(true);

    await press(plus());
    expect(shut(plus)).toBe(false);
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    await settle();
    expect(shut(plus)).toBe(true);

    const sent = stubServer();
    await typeInto(box, 'hola');
    await press(plus());
    expect(shut(plus)).toBe(false);
    await press(set.querySelector('.hb-send'));
    await wait(30);
    expect(sent.some(({ method }) => method === 'POST')).toBe(true);
    expect(shut(plus)).toBe(true);
  });

  it('disables the attach row, as the clip is, once ten files are in the box', async () => {
    const { plus, row, picker } = await open();
    const files = Array.from({ length: 10 }, (_, i) => new File(['x'], `f${i}.txt`));
    Object.defineProperty(picker, 'files', { value: files, configurable: true });
    await act(async () => {
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    await press(plus());
    expect(row('Attach files')?.disabled).toBe(true);
    expect(row('Jot an idea')?.disabled).toBe(false);
  });
});

describe('an open topic', () => {
  it('shows the clip itself in the «+»’s place, and no menu of one row', async () => {
    const { plus, clip, picker, menu } = await open({ topic: { id: 't1', name: 'Pagos' } });
    expect(plus()).toBeNull();
    expect(clip()?.getAttribute('aria-label')).toBe('Attach files');
    const clicks = vi.spyOn(picker, 'click');
    await press(clip());
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
  });
});

describe('the desk and a page that is not a phone’s', () => {
  it('keeps the clip and the chips as they were', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const { plus, clip, set } = await open();
    expect(plus()).toBeNull();
    expect(clip()).not.toBeNull();
    expect(set.querySelectorAll('.hb-suggs button').length).toBe(4);
    expect(set.querySelector('.tm-resume')).not.toBeNull();
  });
});
