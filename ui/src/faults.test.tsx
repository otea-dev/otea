// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Refused } from './api.ts';
import { PageBoundary } from './components/PageBoundary.tsx';
import { faultReporter, watchPageFaults } from './faults.ts';
import { mount } from './test-dom.tsx';

function Broken(): never {
  throw new TypeError('a page that broke');
}

describe('what a page says of its own faults', () => {
  const posted: { url: string; body: Record<string, string> }[] = [];
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    posted.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(null, { status: 204 });
  });
  afterEach(() => {
    posted.length = 0;
    vi.unstubAllGlobals();
  });

  it('sends a crash once, to its project, by the view’s name alone', () => {
    vi.stubGlobal('fetch', send);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.history.replaceState(null, '', '/p/demo-abc123/#/b/Errores/i/ERR-214');
    mount(
      <PageBoundary>
        <Broken />
      </PageBoundary>,
    ).unmount();

    expect(posted).toEqual([
      {
        url: '/p/demo-abc123/api/errors',
        body: expect.objectContaining({ name: 'TypeError', view: 'board' }),
      },
    ]);
    vi.restoreAllMocks();
  });

  it('hears what nothing caught, never a refusal or a lost connection, and stops at twenty', () => {
    vi.stubGlobal('fetch', send);
    const target = new EventTarget();
    watchPageFaults(target, faultReporter());
    const rejected = (reason: unknown) =>
      target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));

    rejected(new Refused('Only you approve', 'desk_only'));
    rejected(new TypeError('Failed to fetch'));
    rejected(new DOMException('cut', 'AbortError'));
    target.dispatchEvent(Object.assign(new Event('error'), { error: null }));
    expect(posted).toEqual([]);

    const same = new RangeError('one');
    rejected(same);
    target.dispatchEvent(Object.assign(new Event('error'), { error: same }));
    expect(posted).toHaveLength(1);

    for (let i = 0; i < 50; i++) rejected(new Error(`loop ${i}`));
    expect(posted).toHaveLength(20);
  });
});
