// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { ItemReview } from '../evidence/item-evidence.ts';
import { type ReviewApi, ReviewContext } from './context.tsx';
import { ItemBody } from './ItemBody.tsx';
import type { ReviewItem } from './model.ts';

// A file of an earlier round, opened in the reader of round 3, is named by its own round, and by no
// round (and never as the present one, «Now») when it was handed in none.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const api: ReviewApi = {
  phone: false,
  pin: () => undefined,
  notesOf: () => [],
  draft: null,
  showing: () => () => undefined,
  size: () => undefined,
  renderFile: () => null,
  focus: null,
};

// Each case has a file of its own: a file never changes under its address.
let id = 700;
const open = async (
  kind: ReviewItem['kind'],
  filename: string,
  round: number | undefined,
  more: Partial<Evidence> = {},
) => {
  id += 1;
  const after = { id, filename, kind: 'file', size: 1, sha256: `${id}`, ...more } as Evidence;
  const item: ReviewItem = {
    key: `f${id}`,
    kind,
    title: filename,
    after,
    change: 'new',
    round: 3,
    outside: true,
    files: [],
  };
  vi.stubGlobal('fetch', async () => new Response('{bad'));
  page = mount(
    <ItemReview.Provider value={{ roundOf: new Map(round ? [[id, round]] : []) }}>
      <ReviewContext.Provider value={api}>
        <ItemBody item={item} compact={false} />
      </ReviewContext.Provider>
    </ItemReview.Provider>,
  );
  await act(() => new Promise<void>((done) => setTimeout(done, 100)));
  await settle();
  return page.root;
};
const close = () => {
  page?.unmount();
  page = undefined;
};

const cases: [string, ReviewItem['kind'], string, string, Partial<Evidence>][] = [
  ['a video', 'video', 'demo.mp4', '.rv-vchip', {}],
  ['a JSON that is not valid', 'data', 'data.json', '.rv-notjson > p', {}],
  ['a picture', 'picture', 'shot.png', '.vw-chip', {}],
  ['a file removed to free space', 'other', 'run.log', '.rv-item, div', { freedAt: '2026-01-01' }],
];

describe('the round a file of an earlier round is named by', () => {
  it.each(cases)('%s', async (_, kind, filename, where, more) => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(20);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(20);
    const said = async (round: number | undefined) => {
      const root = await open(kind, filename, round, more);
      const text = root.querySelector(where)?.textContent ?? '';
      close();
      return text;
    };
    const known = await said(1);
    expect(known).toMatch(/round 1/i);
    expect(known).not.toMatch(/round 3/i);
    const none = await said(undefined);
    expect(none).not.toBe('');
    expect(none).not.toMatch(/round|Now/);
  });
});
