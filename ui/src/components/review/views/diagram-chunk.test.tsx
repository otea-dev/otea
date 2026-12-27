// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { DiagramView } from './DiagramView.tsx';

// The canvas is fetched when there is one to draw: a fetch that fails leaves the still drawing.

vi.mock('./DiagramLive.tsx', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a canvas that cannot be loaded', () => {
  it('leaves the still drawing, with a line that says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('flowchart LR\n  a[Start] --> b[Pay]\n'));
    const after = {
      id: 4001,
      itemId: 'APP-1',
      filename: 'flow.mmd',
      kind: 'diagram',
      contentType: 'text/plain',
      size: 1,
      sha256: 'chunk',
    } as Evidence;
    const item = { key: 'k', kind: 'diagram', title: 'flow.mmd', after, round: 1 } as ReviewItem;
    const api: ReviewApi = {
      phone: false,
      pin: () => {},
      notesOf: () => [],
      draft: null,
      showing: () => () => {},
      size: () => {},
      renderFile: () => null,
      focus: null,
    };

    page = mount(
      <ReviewContext.Provider value={api}>
        <DiagramView item={item} />
      </ReviewContext.Provider>,
    );
    const still = () => page?.root.querySelector('.rv-diagram-pic .dl-box');
    for (let i = 0; i < 60 && !still(); i++) await settle();

    expect(still()).not.toBeNull();
    expect(page.root.textContent).toContain('could not be loaded');
  });
});
