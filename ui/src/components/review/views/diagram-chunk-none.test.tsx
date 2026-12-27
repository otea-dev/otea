// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { DiagramView } from './DiagramView.tsx';

// Neither the canvas nor its still picture can be fetched: nothing is said to be drawn.

const gone = vi.hoisted(() => () => {
  throw new Error('Failed to fetch dynamically imported module');
});
vi.mock('./DiagramLive.tsx', gone);
vi.mock('../../../diagram-live/Still.tsx', gone);

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a drawing that cannot be loaded at all', () => {
  it('says so, and never that the still drawing stands there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('flowchart LR\n  a[Start] --> b[Pay]\n'));
    const after = {
      id: 4002,
      itemId: 'APP-1',
      filename: 'flow.mmd',
      kind: 'diagram',
      contentType: 'text/plain',
      size: 1,
      sha256: 'no-chunk',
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
    const said = () => page?.root.textContent ?? '';
    for (let i = 0; i < 60 && !said().includes('could not be loaded'); i++) await settle();
    for (let i = 0; i < 10; i++) await settle();

    expect(said()).toContain('The drawing could not be loaded');
    expect(said()).not.toContain('this is the still drawing');
  });
});
