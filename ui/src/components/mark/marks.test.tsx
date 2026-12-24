// @vitest-environment happy-dom
import { IDBFactory as FakeIndexedDb } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageFile } from '../../../../src/core/conversation.ts';
import type { PictureMarks } from '../../../../src/core/marks.ts';
import { AppTestProvider } from '../../app/context.tsx';
import type { BandejaEntry } from '../../bandeja.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { MAX_FILE_BYTES } from '../../intake-files.ts';
import { keepFiles } from '../../kept-files.ts';
import { captureRequest } from '../../offline/capture-queue.ts';
import { capturePayload } from '../../phone/capture.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { Evidence, TypeView } from '../../types.ts';
import { Attachments } from '../../views/hablar/Attachments.tsx';
import { Files } from '../../views/hablar/Bandeja.tsx';
import { Freed } from '../evidence/Freed.tsx';
import { NoteCapture } from '../NoteCapture.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import { type Marking, sentMarks, withMarks } from './marks.ts';

// What the person marks on a picture goes with the picture, never into their words, and is read
// under it with no coordinates.

const MARKING: Marking = {
  w: 1000,
  h: 500,
  marks: [
    { id: 1, spot: { x: 10, y: 20, w: 30, h: 40 }, text: 'the button\nis cut' },
    { id: 2, spot: { x: 100, y: 100, w: 0, h: 0 }, text: 'the corner' },
  ],
};
const SENT = {
  w: 1000,
  h: 500,
  marks: [
    { x: 100, y: 100, w: 300, h: 200, text: 'the button\nis cut' },
    { x: 1000, y: 500, w: 0, h: 0, text: 'the corner' },
  ],
};
const STORED: PictureMarks = {
  w: 1000,
  h: 500,
  marks: SENT.marks.map((mark, i) => ({ n: i + 1, ...mark })),
};

let page: Mounted | undefined;
const store = new Map<string, string>();

beforeEach(() => {
  setLanguage('en');
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The notes as they stand on the page, one per mark.
const notes = (root: ParentNode) =>
  [...root.querySelectorAll('.zm-notes li')].map((li) => [
    li.querySelector('.zm-n')?.textContent,
    li.querySelector('.zm-t')?.textContent,
  ]);
const READ = [
  ['1', 'the button\nis cut'],
  ['2', 'the corner'],
];

describe('the places that go with a marked picture', () => {
  it('are in its own pixels, inside it, a zone never empty', () => {
    expect(sentMarks(MARKING)).toEqual(SENT);
    const tiny = sentMarks({
      w: 100,
      h: 100,
      marks: [{ id: 1, spot: { x: 100, y: 99.9, w: 0.1, h: 0.1 }, text: 'a' }],
    });
    expect(tiny.marks[0]).toEqual({ x: 99, y: 99, w: 1, h: 1, text: 'a' });
  });
});

// A photo drawn again as a PNG can weigh several times what it did (a 16 million pixel one, up to
// 52 MB), past what an upload takes.
describe('a marked picture that comes out too large as a PNG', () => {
  it('goes as a JPEG, its marks in the same places, under a name of its own', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => {
      const blob = new Blob(['drawn'], { type: type ?? 'image/png' });
      if (type === 'image/png') {
        Object.defineProperty(blob, 'size', { value: MAX_FILE_BYTES + 1 });
      }
      done(blob);
    });
    const sent = await withMarks([
      {
        key: 'a',
        file: new File(['webp'], 'photo.webp', { type: 'image/webp' }),
        role: 'single',
        marking: MARKING,
      },
      { key: 'b', file: new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' }), role: 'single' },
    ]);

    expect(sent.files.map((file) => [file.name, file.type])).toEqual([
      ['photo-2.jpg', 'image/jpeg'],
      ['photo.jpg', 'image/jpeg'],
    ]);
    expect(sent.marks[0]).toEqual(SENT);
  });

  // A JPEG has no transparency: what was see-through would come out black.
  it('has a white ground under it, not a black one, where it was transparent', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
    const done: string[] = [];
    const set: Record<string, unknown> = {};
    const ink = new Proxy(set, {
      get: (_, name) => () => {
        if (name === 'fillRect') done.push(`${set.globalCompositeOperation} ${set.fillStyle}`);
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((give, type) => {
      done.push(type ?? '');
      const blob = new Blob(['drawn'], { type: type ?? 'image/png' });
      if (type === 'image/png') {
        Object.defineProperty(blob, 'size', { value: MAX_FILE_BYTES + 1 });
      }
      give(blob);
    });
    await withMarks([
      {
        key: 'a',
        file: new File(['png'], 'icon.png', { type: 'image/png' }),
        role: 'single',
        marking: MARKING,
      },
    ]);

    expect(done.slice(done.indexOf('image/png'))).toEqual([
      'image/png',
      'destination-over #fff',
      'image/jpeg',
    ]);
  });
});

describe('the editor over what holds it', () => {
  it('keeps Tab and the arrows to itself, so the sheet behind takes neither', async () => {
    const held = vi.fn();
    const draft = { key: 'a', file: new File(['png'], 'shot.png'), role: 'single' as const };
    page = mount(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands for the sheet that holds it
      <div onKeyDown={held}>
        <MarkEditor
          drafts={[draft]}
          at="a"
          onAt={() => undefined}
          onMarks={() => undefined}
          onClose={() => undefined}
        />
      </div>,
    );
    await settle();
    for (const key of ['Tab', 'ArrowRight']) {
      document
        .querySelector('.zm-done')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
    expect(document.querySelector('.zm-done')).not.toBeNull();
    expect(held).not.toHaveBeenCalled();
  });
});

describe('a marked picture that was sent', () => {
  it('shows its notes under it, numbered, with no coordinates', async () => {
    const file: MessageFile = {
      id: 7,
      name: 'shot.png',
      kind: 'image',
      contentType: 'image/png',
      size: 10,
      sha256: 'aa',
      marks: STORED,
    };
    page = mount(<Attachments files={[file]} />);
    await settle();

    expect(notes(page.root)).toEqual(READ);
    expect(page.root.textContent).not.toMatch(/px|\b300\b|\b1000\b/);
    // Tapped, it opens with them, to read only.
    await press(page.root.querySelector<HTMLButtonElement>('.hb-pic'));
    const big = document.querySelector('.hb-big');
    expect(notes(big as ParentNode)).toEqual(READ);
    expect(big?.querySelector('textarea, input')).toBeNull();
  });

  it('shows, of a very long one, the part with the mark, and says it is a part', async () => {
    const marks: PictureMarks = {
      w: 780,
      h: 7960,
      marks: [{ n: 1, x: 47, y: 5118, w: 686, h: 326, text: 'says NaN' }],
    };
    const file = { id: 7, name: 'long.png', size: 10, sha256: 'aa', contentType: 'image/png' };
    page = mount(
      <>
        <Attachments files={[{ ...file, kind: 'image', marks } as MessageFile]} />
        <Files entry={{ attachments: [{ ...file, marks }] } as unknown as BandejaEntry} />
      </>,
    );
    await settle();

    for (const thumb of page.root.querySelectorAll('[data-part]')) {
      expect(thumb.textContent).toBe('Part');
      const at = thumb.querySelector('img')?.style.objectPosition ?? '';
      // Well down the picture, where the mark is.
      expect(Number(at.match(/ ([\d.]+)%/)?.[1])).toBeGreaterThan(50);
    }
    expect(page.root.querySelectorAll('[data-part]')).toHaveLength(2);
  });

  it('keeps its notes, with the usual words, once its file was freed', async () => {
    const evidence = {
      id: 1,
      filename: 'shot.png',
      size: 10,
      createdAt: '2026-01-01T00:00:00.000Z',
      freedAt: '2026-02-01T00:00:00.000Z',
      caption: null,
      marks: { ...STORED, from: { note: 3 } },
    } as Evidence;
    page = mount(<Freed evidence={evidence} />);
    await settle();

    expect(page.root.textContent).toContain('freed');
    expect(notes(page.root)).toEqual(READ);
    expect(page.root.textContent).toContain('Marked in your note B-3');
  });
});

describe('a quick note with a marked picture', () => {
  // The browser draws the marks on a canvas, which this page has not.
  const canDraw = () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
      done(new Blob(['drawn'], { type: 'image/png' })),
    );
  };

  it('keeps its marks over a reload and sends them with the picture, the words as typed', async () => {
    canDraw();
    globalThis.indexedDB = new FakeIndexedDb();
    const sent: FormData[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(init.body as FormData);
      return new Response(JSON.stringify({ ref: 'B-1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });
    const file = new File(['png'], 'shot.png', { type: 'image/png' });
    await keepFiles('p1', 'note', '', [{ key: 'k', file, role: 'single', marking: MARKING }]);

    page = mount(
      <AppTestProvider
        value={testApp({
          phone: true,
          project: { id: 'p1', name: 'P', icon: null },
          canCapture: true,
        })}
      >
        <NoteCapture onSent={vi.fn()} />
      </AppTestProvider>,
    );
    await settle();
    await new Promise((done) => setTimeout(done, 30));
    await settle();
    await typeInto(page.root.querySelector<HTMLTextAreaElement>('.bn-text'), 'look at this');
    await press(page.root.querySelector<HTMLButtonElement>('.bn-save'));
    await new Promise((done) => setTimeout(done, 30));

    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]?.get('message')))).toEqual({
      text: 'look at this',
      marks: [SENT],
    });
  });

  it('keeps them while it waits on the phone for the computer', () => {
    const { init } = captureRequest({
      id: 'cap-1',
      at: 0,
      board: '',
      type: '',
      fields: {},
      note: {
        text: 'later',
        files: [{ name: 'a.png', type: 'image/png', bytes: new ArrayBuffer(1), marks: SENT }],
      },
    });
    expect(JSON.parse(String((init.body as FormData).get('message')))).toEqual({
      text: 'later',
      marks: [SENT],
    });
  });
});

describe('a phone capture on a board with no note field', () => {
  it('loses nothing: the marks go with the photo', () => {
    const type = {
      name: 'bare',
      fields: [{ name: 'title', required: 'create' }],
      layout: { evidence: [], body: [], side: [], phone: [] },
      states: [],
    } as unknown as TypeView;
    const { fields, files } = capturePayload(type, {
      title: 'Cut off',
      note: '',
      photo: new File(['png'], 'shot.png', { type: 'image/png' }),
      marks: SENT,
    });

    expect(fields).toEqual({ title: 'Cut off' });
    expect(files[0]?.marks).toEqual(SENT);
    const { init } = captureRequest({
      id: 'cap-2',
      at: 0,
      board: 'bare',
      type: 'bare',
      fields,
      photo: {
        name: 'shot.png',
        type: 'image/png',
        bytes: new ArrayBuffer(1),
        role: 'single',
        marks: SENT,
      },
    });
    const item = JSON.parse(String((init.body as FormData).get('item')));
    expect(item.evidence).toEqual([{ role: 'single', marks: SENT }]);
  });
});
