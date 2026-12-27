// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount } from '../../test-dom.tsx';
import { Answer } from './Answer.tsx';

vi.mock('../../diagram-live/Said.tsx', () => ({
  default: () => {
    throw new Error('the piece did not load');
  },
}));
vi.mock('../../app/context.tsx', async (original) => {
  const known = new Set<string>();
  return {
    ...(await original<typeof import('../../app/context.tsx')>()),
    useAppPick: (pick: (app: unknown) => unknown) => pick({ openItem: () => undefined }),
    useKnownItems: () => known,
  };
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguage('en');
});

it('a drawing that fails shows its source, and the words round it stay', async () => {
  setLanguage('es');
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  page = mount(<Answer text={'Mira:\n\n```diagram\n{"nodes": 1}\n```\n\nY sigue.'} />);
  const root = page.root;
  const limit = Date.now() + 5000;
  while (!root.querySelector('.hb-unread') && Date.now() < limit)
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(root.querySelector('.hb-unread')?.textContent).toContain('"nodes": 1');
  expect(root.textContent).toContain('Mira:');
  expect(root.textContent).toContain('Y sigue.');
});
