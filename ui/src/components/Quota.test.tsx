// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantLink } from '../../../src/core/assistant-link.ts';
import { AppTestProvider } from '../app/context.tsx';
import { workspace } from '../app/workspace.ts';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press } from '../test-dom.tsx';
import { QuotaLine, useQuotaLow } from './Quota.tsx';

const QuotaLow = () => <span className="quota-low">{useQuotaLow()}</span>;

let page: Mounted | undefined;
beforeEach(() => setLanguage('es'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  document.body.textContent = '';
  workspace.set({ folded: false });
  setLanguage('en');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const DAY = 24 * 60 * 60_000;
const linked = (percent: number): AssistantLink => ({
  mode: 'direct',
  chosen: true,
  plan: {
    windows: [
      { minutes: 10_080, percent, resetsAt: new Date(NOW + 2 * DAY).toISOString() },
      { minutes: 300, percent: 12, resetsAt: new Date(NOW + 60_000).toISOString() },
    ],
  },
});

let show: (link: AssistantLink | undefined) => void;
function Page({ first }: { first: AssistantLink | undefined }) {
  const [assistantLink, set] = useState(first);
  show = set;
  return (
    <AppTestProvider value={testApp({ now: NOW, assistantLink })}>
      <QuotaLine />
      <QuotaLow />
    </AppTestProvider>
  );
}
const draw = (first: AssistantLink | undefined) => {
  page = mount(<Page first={first} />);
  return page.root;
};

describe('the quota line', () => {
  it('is not there while no window is known: never a zero', () => {
    expect(draw(undefined).textContent).toBe('');
    page?.unmount();
    expect(draw({ mode: 'direct', chosen: true }).textContent).toBe('');
    page?.unmount();
    expect(draw({ ...linked(62), mode: 'manual' }).textContent).toBe('');
  });

  it('says the most used window, and opens where it is with every one of them, each said once', async () => {
    const root = draw(linked(62));
    const line = root.querySelector('button.quota');
    expect(line?.textContent).toBe('Semana62 %');
    expect(line?.getAttribute('aria-label')).toBe('Cuota de la semana: 62 % usado');
    // Much left: nothing for the phone's title.
    expect(root.querySelector('.quota-low')?.textContent).toBe('');
    await press(line);
    expect(line?.getAttribute('aria-expanded')).toBe('true');
    // In the rail itself, under its own line: no window over the page.
    const more = root.querySelector('.quota-more');
    expect(more?.id).toBe(line?.getAttribute('aria-controls'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(more?.textContent).toContain('5 horas12 %');
    expect(root.textContent?.match(/62 %/g)).toHaveLength(1);
  });

  it('goes back to its line with a press on it, a press anywhere else, or Escape', async () => {
    const root = draw(linked(62));
    const line = root.querySelector('button.quota');
    const ways = [
      () => press(line),
      () => act(async () => void document.body.dispatchEvent(new Event('pointerdown'))),
      () =>
        act(
          async () =>
            void document.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
            ),
        ),
    ];
    for (const close of ways) {
      await press(line);
      expect(root.querySelector('.quota-more')).not.toBeNull();
      await close();
      expect(line?.getAttribute('aria-expanded')).toBe('false');
      await vi.waitFor(async () => {
        await act(async () => undefined);
        expect(root.querySelector('.quota-more')).toBeNull();
      }, 3000);
      expect(line?.textContent).toBe('Semana62 %');
    }
  });

  it('taken off the page while it opens, does nothing more when the move ends', async () => {
    vi.useFakeTimers();
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    const open = async (root: HTMLElement) =>
      act(async () => void root.querySelector<HTMLElement>('button.quota')?.click());
    const moveEnds = () => act(() => vi.advanceTimersByTimeAsync(5_000));

    await open(draw(linked(62)));
    page?.unmount();
    await moveEnds();
    expect(scrolled).not.toHaveBeenCalled();

    // Left on the page, the same move ends by bringing it into view.
    await open(draw(linked(62)));
    await moveEnds();
    expect(scrolled).toHaveBeenCalled();
  });

  it('keeps the window it opened with, whichever is used up more meanwhile', async () => {
    const root = draw(linked(11));
    expect(root.querySelector('.quota-name')?.textContent).toBe('5 horas');
    await press(root.querySelector('button.quota'));
    await act(async () => show(linked(62)));
    expect(root.querySelector('.quota-name')?.textContent).toBe('5 horas');
    expect(root.querySelector('.quota-more')?.textContent).toContain('Semana62 %');
  });

  it('opens beside its ring while the rail is folded, where there is no line', async () => {
    workspace.set({ folded: true });
    const root = draw(linked(62));
    await press(root.querySelector('button.quota'));
    expect(root.querySelector('.quota-more')).toBeNull();
    const text = document.querySelector('[role="dialog"]')?.textContent;
    expect(text).toContain('Semana62 %');
    expect(text).toContain('5 horas12 %');
  });

  it('says what is left once it runs low, on the line and beside the title', () => {
    const root = draw(linked(92));
    expect(root.querySelector('button.quota')?.textContent).toBe('Semanaqueda 8 %');
    expect(root.querySelector('.quota-low')?.textContent).toBe('queda 8 % de la semana');
  });
});
