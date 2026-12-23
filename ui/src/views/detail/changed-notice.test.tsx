// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveItem } from '../../api.ts';
import { mv } from '../../components/review/words-media.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { type Mounted, mount } from '../../test-dom.tsx';
import { ReviewNotices } from './ReviewNotices.tsx';
import { useReviewNotices } from './review-notices.ts';

// The notice beside Aprobar of a file that is no longer the one handed in, and what lets an approval
// through: only a move made while a page shows it says the person was told.

const bodies: Record<string, unknown>[] = [];
let shown: Mounted | undefined;

beforeEach(() => {
  setLanguage('en');
  bodies.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/move')) bodies.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200 });
    }),
  );
});
afterEach(() => {
  shown?.unmount();
  shown = undefined;
  vi.unstubAllGlobals();
});

const item = {
  id: 'CRI-1',
  updatedAt: '2026-11-17T09:00:00.000Z',
  altered: [
    { id: 4, filename: 'art.png' },
    { id: 7, filename: 'run.diff' },
  ],
};
function Page() {
  const notices = useReviewNotices(item, false, 0);
  return <ReviewNotices item={item.id} notices={notices} />;
}

describe('a changed file, beside Aprobar', () => {
  it('is named, and a move says it was shown only while the notice stands', async () => {
    shown = mount(<Page />);
    expect(document.body.textContent).toContain('art.png, run.diff');
    expect(document.body.textContent).toMatch(/changed after it was handed in/);

    await moveItem('CRI-1', 'done', '');
    await moveItem('CRI-2', 'done', '');
    shown.unmount();
    shown = undefined;
    await moveItem('CRI-1', 'done', '');

    expect(bodies).toEqual([{ to: 'done', shownChanged: [4, 7] }, { to: 'done' }, { to: 'done' }]);
  });

  it.each(['en', 'es'] as const)('has the same words on the desk and the phone, in %s', (lang) => {
    setLanguage(lang);

    expect(t('evidence.changed')).toBe(`${mv('unshown.changed')} ${mv('unshown.changed.then')}`);
  });
});
