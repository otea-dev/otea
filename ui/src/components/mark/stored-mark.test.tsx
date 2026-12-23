// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PictureMarks } from '../../../../src/core/marks.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { AttachFile } from '../../views/detail/Body.tsx';
import { EvidenceList } from '../EvidenceList.tsx';
import { ImageGallery, ImageSingle, OpenFile } from '../evidence/ImageViews.tsx';
import { READ_AT } from '../evidence/reader-pick.ts';
import type { Marking } from './marks.ts';

// A picture the person attached to an item is stored at once and carries the pencil afterwards.
// The editor itself needs a real page (scripts and captures): here it is two buttons, one that
// marks and one that is «Done».

const MARKING: Marking = {
  w: 1000,
  h: 500,
  marks: [{ id: 1, spot: { x: 10, y: 20, w: 30, h: 40 }, text: 'cut here' }],
};
const SENT = { w: 1000, h: 500, marks: [{ x: 100, y: 100, w: 300, h: 200, text: 'cut here' }] };
const STORED: PictureMarks = {
  w: 1000,
  h: 500,
  over: true,
  marks: [{ n: 1, x: 100, y: 100, w: 300, h: 200, text: 'cut here' }],
};

let opened: FileDraft | undefined;

vi.mock('./MarkEditor.tsx', () => ({
  MarkEditor: (props: {
    drafts: readonly FileDraft[];
    at: string | null;
    onMarks: (key: string, marking: Marking) => void;
    onClose: () => void;
  }) => {
    const draft = props.drafts.find(({ key }) => key === props.at);
    if (!draft) return null;
    opened = draft;
    return (
      <div role="dialog">
        <button type="button" className="do-mark" onClick={() => props.onMarks(draft.key, MARKING)}>
          mark
        </button>
        <button
          type="button"
          className="do-clear"
          onClick={() => props.onMarks(draft.key, { ...MARKING, marks: [] })}
        >
          clear
        </button>
        <button type="button" className="do-done" onClick={props.onClose}>
          done
        </button>
      </div>
    );
  },
}));

const picture = (extra: Partial<Evidence> = {}): Evidence => ({
  id: 7,
  itemId: 'T-1',
  role: 'single',
  module: null,
  kind: 'image',
  filename: 'shot.png',
  contentType: 'image/png',
  size: 40,
  sha256: 'a',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'human', name: 'human' },
  channel: 'ui',
  ...extra,
});

let page: Mounted | undefined;
let posted: { url: string; body: unknown }[] = [];

beforeEach(() => {
  setLanguage('en');
  posted = [];
  opened = undefined;
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['drawn'], { type: 'image/png' })),
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') posted.push({ url: String(url), body: init.body });
    return new Response(JSON.stringify(picture()), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const later = async () => {
  await new Promise((done) => setTimeout(done, 40));
  await settle();
};
const one = <T extends Element>(selector: string) => document.querySelector<T>(selector);
const tap = async (selector: string) => {
  await press(one<HTMLButtonElement>(selector));
  await later();
};
const bodyOf = (at: number) => JSON.parse(String(posted[at]?.body));

describe('a picture the person attached', () => {
  it('goes at once from «Attach», with nothing between picking it and storing it', async () => {
    page = mount(<AttachFile id="T-1" />);
    const input = page.root.querySelector<HTMLInputElement>('input[type=file]');
    const file = new File(['png'], 'shot.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input?.dispatchEvent(new Event('change', { bubbles: true }));
    await later();

    expect(one('[role=dialog]')).toBeNull();
    expect(posted).toHaveLength(1);
    const sent = posted[0]?.body as FormData | undefined;
    expect(sent?.has('evidence')).toBe(false);
  });

  it('has the pencil, and «Done» keeps what was marked', async () => {
    page = mount(<ImageSingle evidence={picture({ markable: true })} />);
    await tap('button[aria-label="Mark shot.png"]');
    await tap('.do-mark');
    expect(posted).toEqual([]);
    await tap('.do-done');

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toContain('/items/T-1/evidence/7/marks');
    expect(bodyOf(0)).toEqual({ marks: SENT });
  });

  it('opens with what is marked on it, sends nothing unchanged, and can take it all off', async () => {
    page = mount(<ImageSingle evidence={picture({ markable: true, marks: STORED })} />);
    await tap('button.zm-stored');
    expect(opened?.marking?.marks.map(({ spot, text }) => ({ spot, text }))).toEqual(
      MARKING.marks.map(({ spot, text }) => ({ spot, text })),
    );
    await tap('.do-done');
    expect(posted).toEqual([]);

    await tap('button.zm-stored');
    await tap('.do-clear');
    await tap('.do-done');
    expect(bodyOf(0)).toEqual({ marks: null });
  });

  it('has none when the server does not offer it', async () => {
    page = mount(<ImageSingle evidence={picture()} />);
    expect(one('button.zm-stored')).toBeNull();
  });

  it('is shown with the numbers of its later marks drawn on it', async () => {
    page = mount(<ImageSingle evidence={picture({ id: 8, marks: STORED })} />);
    await later();
    expect(page.root.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
  });

  it('says who has its marks', async () => {
    const said = async (marksSeen: Evidence['marksSeen']) => {
      page?.unmount();
      const extra = marksSeen ? { marksSeen } : {};
      page = mount(<ImageSingle evidence={picture({ id: 9, marks: STORED, ...extra })} />);
      await settle();
      return page.root.querySelector('.zm-seen')?.textContent;
    };
    expect(await said({ state: 'given', agent: 'sol' })).toBe('sol received your marks.');
    expect(await said({ state: 'next', agent: 'sol' })).toBe(
      'sol receives your marks at its next command.',
    );
    expect(await said({ state: 'done', agent: 'sol' })).toBe(
      'sol already handed this in: it receives your marks if it runs another command, and so does whoever takes the item next.',
    );
    expect(await said({ state: 'waits' })).toBe('Whoever takes this item reads your marks.');
    expect(await said({ state: 'unread' })).toBe('No agent read your marks.');
  });
});

const loaded = async (width: number, height: number) => {
  const img = one<HTMLImageElement>('img');
  Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
  await act(async () => {
    img?.dispatchEvent(new Event('load'));
  });
};
// The item's page offers the reader; inside the reader there is none to offer.
const onPage = (children: ReactNode) => (
  <OpenFile.Provider value={() => undefined}>{children}</OpenFile.Provider>
);

describe('a very long capture', () => {
  it('shows its top on the item page, cut, with the pencil on the picture', async () => {
    page = mount(onPage(<ImageSingle evidence={picture({ markable: true })} />));
    await loaded(390, 4000);
    expect(one('.ev-shot[data-crop] img')).not.toBeNull();
    expect(one('.ev-shot[data-crop] button.zm-stored')).not.toBeNull();
  });

  it('does so in the list of files on the item page, where a tap reads it whole', async () => {
    page = mount(<EvidenceList evidence={[picture({ markable: true })]} canWrite />);
    await loaded(390, 4000);
    const asked = vi.fn();
    window.addEventListener(READ_AT, asked);
    expect(one('.ev-shot[data-crop] img')).not.toBeNull();
    await tap('.ev-shot[data-crop] .fig-open');
    window.removeEventListener(READ_AT, asked);
    const [event] = asked.mock.calls.flat() as CustomEvent[];
    expect(event?.detail).toEqual({ evidence: 7 });
  });

  it('does the same in a gallery', async () => {
    page = mount(onPage(<ImageGallery evidence={[picture({ markable: true })]} label="shots" />));
    await loaded(390, 4000);
    expect(one('.ev-shot[data-crop] button.zm-stored')).not.toBeNull();
  });

  it('is shown whole in the reader, and a screen-sized capture everywhere', async () => {
    page = mount(<ImageSingle evidence={picture({ markable: true })} />);
    await loaded(390, 4000);
    expect(one('[data-crop]')).toBeNull();
    page.unmount();
    page = mount(onPage(<ImageSingle evidence={picture({ markable: true })} />));
    await loaded(390, 844);
    expect(one('[data-crop]')).toBeNull();
    expect(one('.ev-shot button.zm-stored')).not.toBeNull();
  });
});
