// @vitest-environment happy-dom
import { act, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PictureMarks } from '../../../../src/core/marks.ts';
import { atWork } from '../../guide/calm.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { AttachFile } from '../../views/detail/Body.tsx';
import { EvidenceList } from '../EvidenceList.tsx';
import { ImageGallery, ImageSingle, OpenFile } from '../evidence/ImageViews.tsx';
import { READ_AT } from '../evidence/reader-pick.ts';
import type { Marking } from './marks.ts';
import { StoredMarkHost } from './StoredMarkHost.tsx';
import { closeSession, openSession, showKept } from './stored-marks.ts';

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
let noted: string | undefined;

vi.mock('./MarkEditor.tsx', () => ({
  MarkEditor: (props: {
    drafts: readonly FileDraft[];
    at: string | null;
    note?: string | undefined;
    onMarks: (key: string, marking: Marking) => void;
    onClose: () => void;
  }) => {
    const draft = props.drafts.find(({ key }) => key === props.at);
    if (!draft) return null;
    opened = draft;
    noted = props.note;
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
  localStorage.clear();
  posted = [];
  opened = undefined;
  noted = undefined;
  served = {};
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['drawn'], { type: 'image/png' })),
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') {
      posted.push({ url: String(url), body: init.body });
      if (served.save) return served.save();
    } else if (String(url).includes('/file') && served.file) return served.file(String(url));
    else if (String(url).includes('/api/items/T-1?') && served.item)
      return json(200, served.item());
    return json(200, picture());
  });
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
// What the server answers where a test needs other than «done».
let served: {
  save?: (() => Response | Promise<Response>) | undefined;
  file?: (url: string) => Response | Promise<Response>;
  item?: () => unknown;
} = {};
const refusal = (status: number, kind: string) =>
  json(status, { error: { code: kind, message: 'refused', details: { kind, item: 'T-1' } } });
afterEach(() => {
  page?.unmount();
  page = undefined;
  // The editor or the closed words a test left open are the module's: none of them for the next.
  // An editor is turned into closed words first, which end without sending anything.
  const left = openSession();
  if (left?.state === 'editing') showKept(left, left.marking);
  closeSession();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const later = async () => {
  await new Promise((done) => setTimeout(done, 40));
  await settle();
};
const one = <T extends Element>(selector: string) => document.querySelector<T>(selector);
// What is to be pressed is waited for, never a pause a slow machine outlasts; what stands in a
// dialog on its way out is not it.
const pressWhenThere = async (all: () => HTMLElement[]) => {
  const there = () => all().find((el) => !el.closest('[data-leaving]'));
  for (const end = Date.now() + 5000; !there() && Date.now() < end; ) await later();
  await press(there());
  await later();
};
const tap = (selector: string) =>
  pressWhenThere(() => [...document.querySelectorAll<HTMLElement>(selector)]);
const tapNamed = (name: string) =>
  pressWhenThere(() =>
    [...document.querySelectorAll('button')].filter((b) => b.textContent === name),
  );
const bodyOf = (at: number) => JSON.parse(String(posted[at]?.body));
// The editor of a stored picture stands outside the thumbnails, with the page's notices.
const show = (node: ReactNode) =>
  mount(
    <>
      {node}
      <StoredMarkHost />
      <ToastHost />
    </>,
  );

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
    page = show(<ImageSingle evidence={picture({ markable: true })} />);
    await tap('button[aria-label="Mark shot.png"]');
    await tap('.do-mark');
    expect(posted).toEqual([]);
    await tap('.do-done');

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toContain('/items/T-1/evidence/7/marks');
    expect(bodyOf(0)).toEqual({ marks: SENT, version: 0 });
  });

  it('opens with what is marked on it, sends nothing unchanged, and can take it all off', async () => {
    page = show(<ImageSingle evidence={picture({ markable: true, marks: STORED })} />);
    await tap('button.zm-stored');
    expect(opened?.marking?.marks.map(({ spot, text }) => ({ spot, text }))).toEqual(
      MARKING.marks.map(({ spot, text }) => ({ spot, text })),
    );
    await tap('.do-done');
    expect(posted).toEqual([]);

    await tap('button.zm-stored');
    await tap('.do-clear');
    await tap('.do-done');
    expect(bodyOf(0)).toEqual({ marks: null, version: 0 });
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

const OTHER: PictureMarks = {
  w: 1000,
  h: 500,
  over: true,
  marks: [{ n: 1, x: 600, y: 50, w: 100, h: 100, text: 'from the phone' }],
};

// The item's page as the server says it, which can change while the editor is open.
let page_: (evidence: Evidence | null) => void = () => undefined;
function Thumbnail({ first }: { first: Evidence }) {
  const [evidence, setEvidence] = useState<Evidence | null>(first);
  page_ = (next) => setEvidence(next);
  return evidence ? <ImageSingle evidence={evidence} /> : null;
}
const serverSays = (evidence: Evidence | null) => act(async () => page_(evidence));

const words = () => opened?.marking?.marks.map(({ text }) => text);

describe('what the person wrote on a stored picture is not lost', () => {
  it('sends nothing for an editor closed untouched, though the marks changed elsewhere', async () => {
    page = show(<Thumbnail first={picture({ id: 20, markable: true, marks: STORED })} />);
    await tap('button.zm-stored');
    await serverSays(picture({ id: 20, markable: true, marks: OTHER, marksVersion: 4 }));
    await tap('.do-done');

    expect(posted).toEqual([]);
  });

  it('says the version it opened with, and keeps both sets when the marks changed elsewhere', async () => {
    const theirs = picture({ id: 21, markable: true, marks: OTHER, marksVersion: 5 });
    served.save = () => refusal(409, 'marks_moved');
    served.item = () => ({ id: 'T-1', evidence: [theirs], events: [] });
    page = show(<ImageSingle evidence={picture({ id: 21, markable: true, marksVersion: 3 })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');

    expect(bodyOf(0)).toMatchObject({ version: 3 });
    expect(words()).toEqual(['from the phone', 'cut here']);
    expect(noted).toContain('changed on another device');

    served.save = undefined;
    await tap('.do-done');
    expect(bodyOf(1)).toMatchObject({ version: 5 });
    expect(bodyOf(1).marks.marks.map(({ text }: { text: string }) => text)).toEqual([
      'from the phone',
      'cut here',
    ]);
  });

  it('keeps the editor open when the thumbnail goes, and saves what was marked', async () => {
    page = show(<Thumbnail first={picture({ id: 22, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await serverSays(null);
    await tap('.do-done');

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toContain('/evidence/22/marks');
  });

  it('keeps a refused save on the device, for the pencil to bring back', async () => {
    served.save = () => json(500, { error: { code: 'unexpected', message: 'Disk full' } });
    page = show(<ImageSingle evidence={picture({ id: 23, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    expect(document.body.textContent).toContain('Marks not saved');
    page.unmount();
    opened = undefined;

    served.save = undefined;
    page = show(<ImageSingle evidence={picture({ id: 23, markable: true })} />);
    await tap('button.zm-stored');
    expect(words()).toEqual(['cut here']);
    await tap('.do-done');
    expect(bodyOf(1).marks).toEqual(SENT);
    // Saved: nothing is kept on the device any more.
    expect(JSON.stringify({ ...localStorage })).not.toContain('cut here');
  });

  it('says the item closed meanwhile, with the words still there to copy', async () => {
    served.save = () => refusal(409, 'closed');
    page = show(<Thumbnail first={picture({ id: 24, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await serverSays(picture({ id: 24 }));
    await tap('.do-done');

    const kept = one<HTMLTextAreaElement>('textarea[readonly]');
    expect(kept?.value).toContain('cut here');
    expect(document.body.textContent).toContain('closed');
  });

  it('opens with what was just sent while it is still being saved', async () => {
    let answer: (response: Response) => void = () => undefined;
    served.save = () => new Promise((done) => (answer = done));
    page = show(<ImageSingle evidence={picture({ id: 25, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    opened = undefined;
    await tap('button.zm-stored');
    expect(opened).toBeUndefined();
    await act(async () => answer(json(200, picture({ id: 25, marks: STORED, marksVersion: 1 }))));
    await later();

    expect(words()).toEqual(['cut here']);
    await tap('.do-done');
    expect(posted).toHaveLength(1);
  });

  it('has its own words for a picture that cannot be opened', async () => {
    served.file = () => json(404, {});
    page = show(<ImageSingle evidence={picture({ id: 26, markable: true })} />);
    await tap('button.zm-stored');

    expect(document.body.textContent).toContain('This picture could not be opened: shot.png');
    expect(document.body.textContent).not.toContain('Marks not saved');
  });

  it('says on the picture that marks were not saved, and sends them again from there', async () => {
    served.save = () => Promise.reject(new TypeError('offline'));
    page = show(<ImageSingle evidence={picture({ id: 40, markable: true })} />);
    expect(one('.zm-unsaved')).toBeNull();
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    expect(one('.zm-unsaved')?.textContent).toContain('Not saved');
    // A page opened later says it too, though the picture takes marks.
    page.unmount();
    page = show(<ImageSingle evidence={picture({ id: 40, markable: true })} />);
    await settle();
    expect(one('.zm-unsaved')).not.toBeNull();

    served.save = () => json(200, picture({ id: 40, marks: STORED, marksVersion: 1 }));
    await tap('.zm-unsaved');
    expect(bodyOf(posted.length - 1).marks).toEqual(SENT);
    expect(one('.zm-unsaved')).toBeNull();
    expect(one('[role=dialog]')).toBeNull();
  });

  it('keeps what a closed item refused reachable from the picture', async () => {
    served.save = () => refusal(409, 'closed');
    page = show(<Thumbnail first={picture({ id: 41, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await serverSays(picture({ id: 41 }));
    await tap('.do-done');
    await tapNamed('Close');

    await tap('.zm-unsaved');
    expect(one<HTMLTextAreaElement>('textarea[readonly]')?.value).toContain('cut here');
  });

  it('says the marks could not be copied where there is no clipboard', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    served.save = () => refusal(409, 'closed');
    page = show(<ImageSingle evidence={picture({ id: 42, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    await tapNamed('Copy the notes');

    expect(document.body.textContent).toContain('Could not copy');
  });

  it('says nothing of another device when the server has what was kept', async () => {
    served.save = () => Promise.reject(new TypeError('the answer was lost'));
    page = show(<Thumbnail first={picture({ id: 43, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    // The save had reached the server.
    await serverSays(picture({ id: 43, markable: true, marks: STORED, marksVersion: 1 }));
    expect(one('.zm-unsaved')).toBeNull();
    await tap('button.zm-stored');

    expect(noted).toBeUndefined();
    expect(words()).toEqual(['cut here']);
    await tap('.do-done');
    expect(posted).toHaveLength(1);
    expect(one('.zm-unsaved')).toBeNull();
  });

  it('lets the label go on «Retry» when another tab already saved them', async () => {
    served.save = () => Promise.reject(new TypeError('offline'));
    served.item = () => ({
      id: 'T-1',
      evidence: [picture({ id: 44, markable: true, marks: STORED, marksVersion: 1 })],
      events: [],
    });
    page = show(<ImageSingle evidence={picture({ id: 44, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    // The other tab saved: the copy the two share is gone, and this one was not told.
    localStorage.clear();
    await tap('.zm-unsaved');

    expect(one('.zm-unsaved')).toBeNull();
    expect(posted).toHaveLength(1);
    expect(one('button.zm-stored')?.getAttribute('aria-label')).toBe('Mark shot.png (1 mark)');
  });
});

let leave: () => void = () => undefined;
function Leaving() {
  const [open, setOpen] = useState(true);
  leave = () => setOpen(false);
  return (
    <Dialog open={open} label="Marking" onClose={leave}>
      <textarea readOnly value="words" />
    </Dialog>
  );
}

// What ends late (a slow picture, a refused save) never takes the editor from another picture.
describe('the editor of a picture being marked', () => {
  // Each test its own pictures: what the page saved of one is remembered by its id.
  const two = (a: number) =>
    show(
      <>
        <ImageSingle evidence={picture({ id: a, filename: 'a.png', markable: true })} />
        <ImageSingle evidence={picture({ id: a + 1, filename: 'b.png', markable: true })} />
      </>,
    );
  const A = 'button.zm-stored[aria-label*="a.png"]';
  const B = 'button.zm-stored[aria-label*="b.png"]';

  it('is not taken by a picture asked for before, whose file comes late', async () => {
    let arrive: (response: Response) => void = () => undefined;
    served.file = (url) =>
      url.includes('/evidence/50/') ? new Promise((done) => (arrive = done)) : json(200, {});
    page = two(50);
    await tap(A);
    await tap(B);
    expect(opened?.key).toBe('51');
    await act(async () => arrive(json(200, {})));
    await later();

    expect(opened?.key).toBe('51');
    await tap('.do-done');
    expect(one('[role=dialog]')).toBeNull();
  });

  // A's save is answered only once B is open.
  const refusedLate = async (kind: string, a: number) => {
    let answer: (response: Response) => void = () => undefined;
    served.save = () => new Promise((done) => (answer = done));
    served.item = () => ({
      id: 'T-1',
      evidence: [picture({ id: a, filename: 'a.png', marks: OTHER, marksVersion: 5 })],
      events: [],
    });
    page = two(a);
    await tap(A);
    await tap('.do-mark');
    await tap('.do-done');
    await tap(B);
    expect(opened?.key).toBe(String(a + 1));
    await act(async () => answer(refusal(409, kind)));
    await later();
  };

  it('is not taken by another picture’s save the server refused as older', async () => {
    await refusedLate('marks_moved', 52);

    expect(opened?.key).toBe('53');
    expect(document.body.textContent).toContain('a.png changed on another device');
    expect(JSON.stringify({ ...localStorage })).toContain('cut here');
    served.save = undefined;
    await tap('.do-done');
    await tap(A);
    expect(words()).toEqual(['from the phone', 'cut here']);
  });

  // Other work of the person's, which what ends late never opens over.
  const elsewhere: HTMLElement[] = [];
  afterEach(() => {
    for (const node of elsewhere.splice(0)) node.remove();
  });
  const put = (tag: 'textarea' | 'div') => {
    const node = document.body.appendChild(document.createElement(tag));
    elsewhere.push(node);
    return node;
  };
  const writing = () => put('textarea').focus();
  const anotherDialog = () => put('div').setAttribute('role', 'dialog');

  // The save is answered only once the person is at something else.
  const refusedWhile = async (kind: string, id: number, work: () => void) => {
    let answer: (response: Response) => void = () => undefined;
    served.save = () => new Promise((done) => (answer = done));
    served.item = () => ({
      id: 'T-1',
      evidence: [picture({ id, marks: OTHER, marksVersion: 5 })],
      events: [],
    });
    page = show(<ImageSingle evidence={picture({ id, markable: true })} />);
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    work();
    opened = undefined;
    await act(async () => answer(refusal(409, kind)));
    await later();
  };

  it('does not open over a message being typed: the notice says it', async () => {
    await refusedWhile('marks_moved', 60, writing);

    expect(opened).toBeUndefined();
    expect(one('.do-done')).toBeNull();
    expect(document.body.textContent).toContain('shot.png changed on another device');
    expect(one('.zm-unsaved')).not.toBeNull();
  });

  it('nor says a closed item in a dialog of its own over another one', async () => {
    await refusedWhile('closed', 61, anotherDialog);

    expect(one('textarea[readonly]')).toBeNull();
    expect(document.body.textContent).toContain('before your marks on shot.png were saved');
    expect(JSON.stringify({ ...localStorage })).toContain('cut here');
  });

  it('nor over what the person started while the file of the refused one came', async () => {
    let files = 0;
    let arrive: (response: Response) => void = () => undefined;
    served.file = () => (files++ === 0 ? json(200, {}) : new Promise((done) => (arrive = done)));
    await refusedWhile('marks_moved', 62, () => undefined);
    writing();
    await act(async () => arrive(json(200, {})));
    await later();

    expect(opened).toBeUndefined();
    expect(one('.do-done')).toBeNull();
    expect(document.body.textContent).toContain('shot.png changed on another device');
  });

  // The press was made there: what it asks for stands over it, as the pencil beside it would.
  it('shows both versions on «Retry» inside a reader, over the reader it was pressed in', async () => {
    served.save = () => Promise.reject(new TypeError('offline'));
    served.item = () => ({
      id: 'T-1',
      evidence: [picture({ id: 63, marks: OTHER, marksVersion: 5 })],
      events: [],
    });
    page = show(
      <div role="dialog">
        <ImageSingle evidence={picture({ id: 63, markable: true })} />
      </div>,
    );
    await tap('button.zm-stored');
    await tap('.do-mark');
    await tap('.do-done');
    served.save = () => refusal(409, 'marks_moved');
    opened = undefined;
    await tap('.zm-unsaved');

    expect(words()).toEqual(['from the phone', 'cut here']);
    expect(noted).toContain('changed on another device');
  });

  // A dialog is still drawn while it goes, the focus still on a field of it, and a refusal can be
  // back by then.
  it('takes a dialog on its way out as over, its focused field too', async () => {
    page = mount(<Leaving />);
    expect(atWork(document)).toBe(true);
    await act(async () => leave());

    expect(one('[role=dialog]')).not.toBeNull();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
    expect(atWork(document)).toBe(false);
  });

  it('is not taken by the words of another picture whose item closed', async () => {
    await refusedLate('closed', 54);

    expect(opened?.key).toBe('55');
    expect(one('textarea[readonly]')).toBeNull();
    expect(document.body.textContent).toContain('before your marks on a.png were saved');
    expect(JSON.stringify({ ...localStorage })).toContain('cut here');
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
