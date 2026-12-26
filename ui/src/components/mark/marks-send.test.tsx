// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { CaptureSheet } from '../../phone/CaptureSheet.tsx';
import { closeCapture, openCapture } from '../../phone/capture.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { CollectionView } from '../../types.ts';
import { Composer } from '../../views/hablar/Composer.tsx';
import { IntakeForm } from '../NewItemForm.tsx';
import { NoteCapture } from '../NoteCapture.tsx';
import type { Marking } from './marks.ts';

// What is marked on an attached picture leaves the message box and the new item form with the
// picture, and their words leave as typed. The editor itself is the review's stage, which needs a
// real page (scripts and captures): here its thumbnail is a button that marks.

const MARKING: Marking = {
  w: 1000,
  h: 500,
  marks: [{ id: 1, spot: { x: 10, y: 20, w: 30, h: 40 }, text: 'cut here' }],
};
const SENT = { w: 1000, h: 500, marks: [{ x: 100, y: 100, w: 300, h: 200, text: 'cut here' }] };

vi.mock('./MarkThumb.tsx', () => ({
  MarkThumb: (props: {
    draft: FileDraft;
    disabled?: boolean;
    onMarks: (key: string, marking: Marking) => void;
  }) => (
    <button
      type="button"
      className="mark-it"
      disabled={props.disabled}
      onClick={() => props.onMarks(props.draft.key, MARKING)}
    >
      mark
    </button>
  ),
}));
vi.mock('../../board-studio/home/boards-store.ts', () => ({
  useBoards: () => ({ status: 'ready', boards: [] }),
  boardsOf: () => [],
  boardOfCollection: () => undefined,
  publishedDefinition: () => undefined,
}));

let page: Mounted | undefined;
let sent: FormData[] = [];

beforeEach(() => {
  setLanguage('en');
  sent = [];
  globalThis.localStorage?.clear();
  // The browser draws the marks on a canvas, which this page has not.
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['drawn'], { type: 'image/png' })),
  );
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
    if (init.body instanceof FormData) sent.push(init.body);
    return new Response(JSON.stringify({ id: 'T-1', state: 'open' }), {
      status: 201,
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

async function pick(root: HTMLElement, file: File) {
  const input = root.querySelector<HTMLInputElement>('input[type=file]');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input?.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

async function attachAndMark(root: HTMLElement) {
  await pick(root, new File(['png'], 'shot.png', { type: 'image/png' }));
  await press(root.querySelector<HTMLButtonElement>('.mark-it'));
  await settle();
}

const later = async () => {
  await new Promise((done) => setTimeout(done, 40));
  await settle();
};

describe('a marked picture on its way', () => {
  it('goes from the message box with its marks, the words as typed', async () => {
    page = mount(
      <AppTestProvider value={testApp()}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await attachAndMark(page.root);
    await typeInto(page.root.querySelector<HTMLTextAreaElement>('textarea'), 'look at this');
    await press(page.root.querySelector<HTMLButtonElement>('.hb-send'));
    await later();

    expect(JSON.parse(String(sent[0]?.get('message')))).toMatchObject({
      text: 'look at this',
      marks: [SENT],
    });
  });

  it('goes with a new item with its marks, the fields as typed', async () => {
    const tasks = {
      name: 'tasks',
      prefix: 'TAS',
      types: [
        {
          name: 'task',
          fields: [
            { name: 'title', required: 'create' },
            { name: 'description', module: 'markdown' },
          ],
          layout: {
            intake: [{ module: 'text', field: 'title' }],
            evidence: [{ module: 'images', id: 'shots', accepts: ['png'] }],
            body: [],
            side: [],
            phone: [],
          },
          states: [{ name: 'open', turn: 'agent' }],
          transitions: [],
        },
      ],
    } as unknown as CollectionView;
    page = mount(
      <AppTestProvider value={testApp({ collections: [tasks] })}>
        <IntakeForm
          collections={[tasks]}
          first={tasks}
          ids={[]}
          parent={undefined}
          onCancel={() => undefined}
          onCreated={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    await typeInto(page.root.querySelector<HTMLInputElement>('input[type=text], input'), 'Owl');
    await attachAndMark(page.root);
    await press(page.root.querySelector<HTMLButtonElement>('button[type=submit]'));
    await later();

    const item = JSON.parse(String(sent[0]?.get('item')));
    expect(item.fields).toEqual({ title: 'Owl' });
    expect(item.evidence).toEqual([{ role: 'single', marks: SENT }]);
  });
});

// A mark made while the picture is already on its way would be lost: the send took the picture as
// it was.
const pencil = () => document.querySelector<HTMLButtonElement>('.mark-it');
const hangs = () => vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined));

const phoneBoard = {
  name: 'tasks',
  prefix: 'TAS',
  view: { kind: 'list' },
  types: [
    {
      name: 'task',
      label: 'Task',
      initial: 'open',
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: {
        header: [],
        intake: [],
        evidence: [],
        body: [],
        side: [],
        row: [],
        phone: [],
      },
      states: [],
    },
  ],
} as unknown as CollectionView;

async function capture() {
  page = mount(
    <AppTestProvider
      value={testApp({ phone: true, collections: [phoneBoard], route: { view: 'toca' } })}
    >
      <CaptureSheet />
    </AppTestProvider>,
  );
  await settle();
  openCapture({ mode: 'board' });
  await settle();
  await typeInto(document.querySelector<HTMLInputElement>('input.ftitle'), 'Owl');
  await pick(document.body, new File(['png'], 'shot.png', { type: 'image/png' }));
}

const save = () => document.querySelector<HTMLButtonElement>('button[type=submit]');

describe('a picture already on its way', () => {
  afterEach(() => closeCapture());

  it('takes no marks while the message goes', async () => {
    page = mount(
      <AppTestProvider value={testApp()}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await pick(page.root, new File(['png'], 'shot.png', { type: 'image/png' }));
    expect(pencil()?.disabled).toBe(false);
    hangs();
    await press(page.root.querySelector<HTMLButtonElement>('.hb-send'));
    await later();

    // The message leaves the box at once, its picture with it: there is nothing left to mark.
    expect(page.root.querySelector('.hb-drafts')).toBeNull();
    expect(pencil()).toBeNull();
  });

  it('takes no marks while the note goes', async () => {
    page = mount(
      <AppTestProvider value={testApp()}>
        <NoteCapture onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await pick(page.root, new File(['png'], 'shot.png', { type: 'image/png' }));
    expect(pencil()?.disabled).toBe(false);
    hangs();
    await press(page.root.querySelector<HTMLButtonElement>('.bn-save'));
    await later();

    expect(pencil()?.disabled).toBe(true);
  });

  it('takes no marks while the phone saves the item', async () => {
    await capture();
    expect(pencil()?.disabled).toBe(false);
    hangs();
    await press(save());
    await later();

    expect(pencil()?.disabled).toBe(true);
  });

  it('says so when the phone cannot draw the marks, and gives Save back', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null));
    await capture();
    await press(pencil());
    await press(save());
    await later();

    expect(document.querySelector('.cap-err')?.textContent).toContain('shot.png');
    expect(save()?.getAttribute('aria-busy')).not.toBe('true');
    expect(document.querySelector<HTMLInputElement>('input.ftitle')?.value).toBe('Owl');
    expect(sent).toHaveLength(0);
  });
});
