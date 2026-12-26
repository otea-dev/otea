// @vitest-environment happy-dom
import { IDBFactory as FakeIndexedDb } from 'fake-indexeddb';
import { act, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from './app/context.tsx';
import { closeIntake, followRoute, workspace } from './app/workspace.ts';
import type { Marking } from './components/mark/marks.ts';
import { IntakeForm } from './components/NewItemForm.tsx';
import { NoteCapture } from './components/NoteCapture.tsx';
import { setLanguage } from './i18n/i18n.ts';
import type { FileDraft } from './intake-files.ts';
import { filesKept, keepFiles, readFiles } from './kept-files.ts';
import { CaptureSheet } from './phone/CaptureSheet.tsx';
import { closeCapture, openCapture } from './phone/capture.ts';
import { testApp } from './shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from './test-dom.tsx';
import type { CollectionView } from './types.ts';
import { Composer } from './views/hablar/Composer.tsx';

// Files put in a box and not sent yet are kept on the device with their marks, per project and
// place, as the box's words are: a reload or a closed tab loses neither. A file shown again is a
// file that will be sent, and one that will not survive a reload says so.

const MARKING: Marking = {
  w: 1000,
  h: 500,
  marks: [{ id: 1, spot: { x: 10, y: 20, w: 30, h: 40 }, text: 'cut here' }],
};

// The thumbnail's editor needs a real page: here it is a button that marks.
vi.mock('./components/mark/MarkThumb.tsx', () => ({
  MarkThumb: (props: { draft: FileDraft; onMarks: (key: string, marking: Marking) => void }) => (
    <button
      type="button"
      className="mark-it"
      onClick={() => props.onMarks(props.draft.key, MARKING)}
    >
      mark
    </button>
  ),
}));
const studio = vi.hoisted(() => ({ boards: [] as unknown[] }));
vi.mock('./board-studio/home/boards-store.ts', () => ({
  useBoards: () => ({ status: 'ready', boards: studio.boards }),
  boardsOf: () => studio.boards,
  boardOfCollection: (boards: { collection: string }[], name: string) =>
    boards.find((each) => each.collection === name),
  publishedDefinition: () => undefined,
}));

const board = {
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
        intake: [{ module: 'text', field: 'title' }],
        evidence: [{ module: 'images', id: 'shots', accepts: ['png'] }],
        body: [],
        side: [],
        row: [],
        phone: [],
      },
      states: [{ name: 'open', turn: 'agent' }],
      transitions: [],
    },
  ],
} as unknown as CollectionView;

let page: Mounted | undefined;
let sent: FormData[] = [];

beforeEach(() => {
  setLanguage('en');
  sent = [];
  localStorage.clear();
  globalThis.indexedDB = new FakeIndexedDb();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['drawn'], { type: 'image/png' })),
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    // A board's record, for a page whose boards Studio shapes.
    if (String(url).includes('/api/boards/'))
      return new Response(JSON.stringify({ record: { live: null, draft: null } }), {
        headers: { 'content-type': 'application/json' },
      });
    if (init.body instanceof FormData) sent.push(init.body);
    return new Response(JSON.stringify({ id: 'T-1', ref: 'B-1', state: 'open' }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  });
});
afterEach(async () => {
  await idle();
  page?.unmount();
  page = undefined;
  closeCapture();
  studio.boards = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Until what the page asked of the device is done, and drawn.
async function idle() {
  await settle();
  await act(async () => filesKept());
  await settle();
}

const app = (extra: Partial<App> = {}) =>
  testApp({ project: { id: 'p1', name: 'P', icon: null }, ...extra });

async function open(node: ReactNode, value: App = app()) {
  page = mount(<AppTestProvider value={value}>{node}</AppTestProvider>);
  await idle();
  return page.root;
}

// The page loading again: what it held in memory is gone, the device's store is the same.
async function reload(node: ReactNode, value?: App) {
  page?.unmount();
  page = undefined;
  return open(node, value);
}

async function pick(root: HTMLElement, ...files: File[]) {
  const input = root.querySelector<HTMLInputElement>('input[type=file]');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input?.dispatchEvent(new Event('change', { bubbles: true }));
  await idle();
}

const png = (name: string, size?: number) => {
  const file = new File(['png'], name, { type: 'image/png' });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
};

const shown = () => document.body.textContent ?? '';
// Another tab of the same page, on the channel they talk over.
function otherTab() {
  const channel = new BroadcastChannel('otea-unsent-files');
  const heard: unknown[] = [];
  channel.onmessage = (event: MessageEvent) => heard.push(event.data);
  return {
    heard,
    post: (message: unknown) => channel.postMessage(message),
    close: () => channel.close(),
  };
}

// Until something that comes from outside the page is so.
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await idle();
}
// A close the person makes: a press outside the sheet.
const putAway = async () => {
  await press(document.querySelector<HTMLDivElement>('.scrim'));
  await idle();
};
const chips = () =>
  [...document.querySelectorAll('.hb-drafts li, .intake-file, .cap-photo')].map(
    (each) => each.textContent ?? '',
  );

const talk = <Composer onSent={() => undefined} />;
const form = (
  <IntakeForm
    collections={[board]}
    first={board}
    ids={[]}
    parent={undefined}
    onCancel={() => undefined}
    onCreated={() => undefined}
  />
);

describe('the assistant’s box', () => {
  it('brings a marked file back after a reload, and sends it with its marks', async () => {
    let root = await open(talk);
    await pick(root, png('shot.png'));
    await press(root.querySelector<HTMLButtonElement>('.mark-it'));
    await idle();

    root = await reload(talk);
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('shot.png');
    expect(chips()[0]).toContain('1 mark');

    await press(root.querySelector<HTMLButtonElement>('.hb-send'));
    await idle();
    expect(JSON.parse(String(sent[0]?.get('message'))).marks[0].marks).toHaveLength(1);
    expect((sent[0]?.getAll('file')[0] ?? sent[0]?.getAll('files')[0]) as File).toBeDefined();

    await reload(talk);
    expect(chips()).toHaveLength(0);
  });

  it('keeps each project’s and each place’s own', async () => {
    const root = await open(talk);
    await pick(root, png('shot.png'));

    await reload(talk, app({ project: { id: 'p2', name: 'Q', icon: null } }));
    expect(chips()).toHaveLength(0);
    await reload(<Composer onSent={() => undefined} place="7" />);
    expect(chips()).toHaveLength(0);
    await reload(talk);
    expect(chips()).toHaveLength(1);
  });

  it('forgets a file taken off', async () => {
    const root = await open(talk);
    await pick(root, png('shot.png'));
    await press(root.querySelector<HTMLButtonElement>('.hb-dx'));
    await idle();

    await reload(talk);
    expect(chips()).toHaveLength(0);
  });

  it('takes off a file that another tab sent', async () => {
    const root = await open(talk);
    await pick(root, png('shot.png'));
    const [kept] = await readFiles('p1', 'talk', '');
    await reload(talk);
    expect(chips()).toHaveLength(1);

    const other = otherTab();
    other.post({ sent: [String(kept?.key)] });
    await until(() => chips().length === 0);
    expect(chips()).toHaveLength(0);
    other.close();
  });

  it('tells the other tabs of a file taken off', async () => {
    const root = await open(talk);
    await pick(root, png('shot.png'));
    const [kept] = await readFiles('p1', 'talk', '');
    const other = otherTab();

    await press(root.querySelector<HTMLButtonElement>('.hb-dx'));
    await idle();
    await until(() => other.heard.length > 0);
    expect(other.heard).toContainEqual({ sent: [kept?.key] });
    other.close();
  });

  it('counts the month from the last touch, and keeps the order', async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 31 * day);
    const root = await open(talk);
    await pick(root, png('first.png'), png('second.png'));
    clock.mockReturnValue(now - day);
    await press(root.querySelector<HTMLButtonElement>('.mark-it'));
    await idle();
    clock.mockReturnValue(now);

    await reload(talk);
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('first.png');
  });

  it('leaves on the device what does not fit, and brings it in when there is room', async () => {
    // Two tabs, six files each, in one box.
    for (const tab of ['a', 'b'])
      await keepFiles(
        'p1',
        'talk',
        '',
        [1, 2, 3, 4, 5, 6].map((n) => ({
          key: `${tab}${n}`,
          file: png(`${tab}${n}.png`),
          role: 'single' as const,
        })),
      );
    const root = await open(talk);
    expect(chips()).toHaveLength(10);
    expect(await readFiles('p1', 'talk', '')).toHaveLength(12);

    await press(root.querySelector<HTMLButtonElement>('.hb-dx'));
    await idle();
    expect(chips()).toHaveLength(10);
    expect(await readFiles('p1', 'talk', '')).toHaveLength(11);

    await press(root.querySelector<HTMLButtonElement>('.hb-send'));
    await idle();
    expect(chips()).toHaveLength(1);
    await reload(talk);
    expect(chips()).toHaveLength(1);
  });

  it('keeps the files of two boxes joined, the ones over the limit too', async () => {
    const carry: { current: ((from: string, to: string) => void) | null } = { current: null };
    const box = (place: string) => (
      <Composer onSent={() => undefined} place={place} carry={carry} />
    );
    await keepFiles(
      'p1',
      'talk',
      '7',
      [1, 2, 3, 4, 5, 6].map((n) => ({
        key: `t${n}`,
        file: png(`topic${n}.png`),
        role: 'single' as const,
      })),
    );
    const root = await open(box(''));
    await pick(root, ...[1, 2, 3, 4, 5, 6].map((n) => png(`main${n}.png`)));

    // The topic is joined into the main conversation, without its box having been opened.
    await act(async () => carry.current?.('7', ''));
    await idle();
    expect(chips()).toHaveLength(10);
    expect(await readFiles('p1', 'talk', '')).toHaveLength(12);
    expect(await readFiles('p1', 'talk', '7')).toHaveLength(0);

    await reload(box(''));
    expect(chips()).toHaveLength(10);
    expect(await readFiles('p1', 'talk', '')).toHaveLength(12);
  });

  it('does not bring back a sent file for a mark made after', async () => {
    const root = await open(talk);
    await pick(root, png('shot.png'));
    const [kept] = await readFiles('p1', 'talk', '');
    // Sent by another tab that this page did not hear.
    globalThis.indexedDB = new FakeIndexedDb();
    await press(root.querySelector<HTMLButtonElement>('.mark-it'));
    await idle();

    expect(kept).toBeDefined();
    expect(await readFiles('p1', 'talk', '')).toEqual([]);
  });

  it('says a file is lost on reload when the device cannot keep it, and still sends it', async () => {
    Reflect.deleteProperty(globalThis, 'indexedDB');
    const root = await open(talk);
    await pick(root, png('shot.png'));
    expect(chips()[0]).toContain('lost on reload');

    await press(root.querySelector<HTMLButtonElement>('.hb-send'));
    await idle();
    expect(sent).toHaveLength(1);
    expect(chips()).toHaveLength(0);
  });

  it('keeps up to its room, and says which files are over it', async () => {
    const MB = 1024 * 1024;
    const root = await open(talk);
    await pick(root, png('a.png', 40 * MB), png('b.png', 40 * MB), png('c.png', 40 * MB));
    expect(chips().map((chip) => chip.includes('lost on reload'))).toEqual([false, false, true]);
    expect(chips()[2]).toContain('over 100 MB');

    await reload(talk);
    expect(chips().map((chip) => chip.slice(0, 40).includes('c.png'))).toEqual([false, false]);
  });

  it('keeps no file too big to be sent', async () => {
    const root = await open(talk);
    await pick(root, png('huge.png', 60 * 1024 * 1024));
    expect(chips()).toHaveLength(1);

    await reload(talk);
    expect(chips()).toHaveLength(0);
  });
});

describe('the new item page', () => {
  it('brings its files back after a reload, and forgets them when the person closes it', async () => {
    let root = await open(form);
    await pick(root, png('shot.png'));
    await press(root.querySelector<HTMLButtonElement>('.mark-it'));
    await idle();

    root = await reload(form);
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('1 mark');

    // The page going elsewhere puts the panel away, which lets go of nothing.
    workspace.set({ intake: {} });
    followRoute(workspace, { view: 'toca' }, { view: 'atasco' });
    await idle();
    await reload(form);
    expect(chips()).toHaveLength(1);

    workspace.set({ intake: {} });
    await reload(form);
    closeIntake();
    await idle();
    await reload(form);
    expect(chips()).toHaveLength(0);
  });

  it('forgets them once the item is created', async () => {
    const root = await open(form);
    await typeInto(root.querySelector<HTMLInputElement>('input'), 'Owl');
    await pick(root, png('shot.png'));
    await press(root.querySelector<HTMLButtonElement>('button[type=submit]'));
    await idle();
    expect(sent).toHaveLength(1);

    await reload(form);
    expect(chips()).toHaveLength(0);
  });
});

describe('the phone’s capture', () => {
  const sheet = <CaptureSheet />;
  const phone = app({ phone: true, collections: [board], route: { view: 'toca' } });
  const capture = async () => {
    closeCapture();
    await reload(sheet, phone);
    await act(async () => openCapture({ mode: 'board' }));
    await idle();
  };

  it('brings the photo back after a reload, and forgets it when the person closes it', async () => {
    await capture();
    await pick(document.body, png('photo.png'));
    await press(document.querySelector<HTMLButtonElement>('.mark-it'));
    await idle();

    await capture();
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('1 mark');

    await putAway();
    await capture();
    expect(chips()).toHaveLength(0);
  });

  it('keeps a photo of a form that was never shown, or closed by the page', async () => {
    await capture();
    await pick(document.body, png('photo.png'));

    // Opened on the note and closed: the person never saw the photo.
    closeCapture();
    await reload(sheet, phone);
    await act(async () => openCapture({ mode: 'note' }));
    await idle();
    await putAway();
    await capture();
    expect(chips()).toHaveLength(1);

    // Put away by the page (the route moved, the window stopped being a phone's).
    await act(async () => closeCapture());
    await idle();
    await capture();
    expect(chips()).toHaveLength(1);
  });

  it('keeps the other photo of two tabs, and brings it in when the first is gone', async () => {
    await keepFiles('p1', 'capture', '', [{ key: 'one', file: png('one.png'), role: 'single' }]);
    await keepFiles('p1', 'capture', '', [{ key: 'two', file: png('two.png'), role: 'single' }]);
    await capture();
    expect(chips()).toHaveLength(1);
    expect(await readFiles('p1', 'capture', '')).toHaveLength(2);

    await press(document.querySelector<HTMLButtonElement>('.cap-photo .ibtn'));
    await idle();
    expect(chips()).toHaveLength(1);
    expect(await readFiles('p1', 'capture', '')).toHaveLength(1);
  });

  it('forgets it once it is saved', async () => {
    await capture();
    await typeInto(document.querySelector<HTMLInputElement>('input.ftitle'), 'Owl');
    await pick(document.body, png('photo.png'));
    await press(document.querySelector<HTMLButtonElement>('button[type=submit]'));
    await idle();
    expect(sent).toHaveLength(1);

    await capture();
    expect(chips()).toHaveLength(0);
  });
});

// The words and choices beside the files, in the two forms with a board: they come back with the
// files and go when the files go.

type Spec = { name: string; module: string; required?: string; values?: string[] };

const formBoard = (name: string, fields: Spec[]) =>
  ({
    ...board,
    name,
    types: [
      {
        ...board.types[0],
        fields,
        layout: {
          ...board.types[0]?.layout,
          intake: fields.map((field) => ({ module: field.module, field: field.name })),
        },
      },
    ],
  }) as unknown as CollectionView;

const TITLE: Spec = { name: 'title', module: 'text', required: 'create' };
const WHAT: Spec = { name: 'description', module: 'markdown' };
const AREA: Spec = { name: 'area', module: 'enum', values: ['desk', 'phone'] };
const WHERE: Spec = { name: 'where', module: 'text' };

const tasks = formBoard('tasks', [TITLE, WHAT, AREA, WHERE]);
const bugs = formBoard('bugs', [TITLE, WHAT, AREA, WHERE]);

const newItem = (collections = [tasks, bugs], asked = false) => (
  <IntakeForm
    collections={collections}
    first={collections[0] as CollectionView}
    asked={asked}
    ids={[]}
    parent={undefined}
    onCancel={() => undefined}
    onCreated={() => undefined}
  />
);

const at = <T extends Element>(selector: string) => document.querySelector<T>(selector);
const value = (selector: string) => at<HTMLInputElement>(selector)?.value;
const chip = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(
    (each) => each.textContent?.toLowerCase() === name,
  );
const pressed = (name: string) => chip(name)?.getAttribute('aria-pressed') === 'true';

async function write(selector: string, text: string) {
  await typeInto(at<HTMLInputElement>(selector), text);
  await idle();
}

// The long optional fields fold behind one button.
async function unfold() {
  const more = at<HTMLButtonElement>('.fmore button');
  if (more?.getAttribute('aria-expanded') === 'false') await press(more);
}

async function fillNewItem() {
  await press(chip('bugs'));
  await write('#intake-title', 'Owl');
  await write('#intake-description', 'It hoots.');
  await unfold();
  await write('#intake-where', 'roof');
  await press(chip('phone'));
  await idle();
}

// The new item page before it knows its project, until told.
function Late({ learn }: { learn: { now: () => void } }) {
  const [known, setKnown] = useState(false);
  learn.now = () => setKnown(true);
  return (
    <AppTestProvider value={app(known ? {} : ({ project: undefined } as unknown as Partial<App>))}>
      {newItem()}
    </AppTestProvider>
  );
}

describe('the new item page’s words', () => {
  it('come back after a reload with the board and the fields', async () => {
    await open(newItem());
    await fillNewItem();

    await reload(newItem());
    expect(pressed('bugs')).toBe(true);
    expect(value('#intake-title')).toBe('Owl');
    expect(value('#intake-description')).toBe('It hoots.');
    expect(value('#intake-where')).toBe('roof');
    expect(pressed('phone')).toBe(true);
  });

  it('go once the item is created', async () => {
    await open(newItem());
    await fillNewItem();
    await press(at<HTMLButtonElement>('button[type=submit]'));
    await idle();

    await reload(newItem());
    expect(value('#intake-title')).toBe('');
    expect(pressed('tasks')).toBe(true);
  });

  it('go when the person closes the page', async () => {
    workspace.set({ intake: {} });
    await open(newItem());
    await fillNewItem();
    closeIntake();

    await reload(newItem());
    expect(value('#intake-title')).toBe('');
  });

  it('are each project’s own', async () => {
    await open(newItem());
    await fillNewItem();

    await reload(newItem(), app({ project: { id: 'p2', name: 'Q', icon: null } }));
    expect(value('#intake-title')).toBe('');
    await reload(newItem());
    expect(value('#intake-title')).toBe('Owl');
  });

  it('leave out a field that is gone and a value the board no longer takes', async () => {
    await open(newItem());
    await fillNewItem();

    const changed = formBoard('bugs', [TITLE, WHAT, { ...AREA, values: ['desk', 'web'] }]);
    await reload(newItem([tasks, changed]));
    expect(pressed('bugs')).toBe(true);
    expect(value('#intake-title')).toBe('Owl');
    expect(value('#intake-description')).toBe('It hoots.');
    expect(at('#intake-where')).toBeNull();
    expect(pressed('desk')).toBe(false);
    expect(shown()).not.toContain('phone');
    expect(at('.action-error')).toBeNull();
  });

  it('keep the title when the board is gone, and give way to the board asked for', async () => {
    await open(newItem());
    await fillNewItem();

    await reload(newItem([tasks]));
    expect(value('#intake-title')).toBe('Owl');

    await reload(newItem());
    await press(chip('bugs'));
    await idle();
    await reload(newItem([tasks, bugs], true));
    expect(pressed('tasks')).toBe(true);
    expect(value('#intake-title')).toBe('Owl');
    await unfold();
    expect(value('#intake-where')).toBe('');
  });

  it('never go over what was typed before the page knew its project', async () => {
    await open(newItem());
    await fillNewItem();

    const learn = { now: () => {} };
    await reload(<Late learn={learn} />);
    await write('#intake-title', 'Heron');
    await act(async () => learn.now());
    await idle();
    expect(value('#intake-title')).toBe('Heron');
    expect(value('#intake-description')).toBe('It hoots.');
  });

  it('keep the item it is part of, while that one is still there', async () => {
    studio.boards = [
      {
        id: 'c',
        name: 'changes',
        item: 'Change',
        collection: 'changes',
        definition: { split: { board: 't', always: true } },
      },
      { id: 't', name: 'tasks', item: 'Task', collection: 'tasks', definition: {} },
    ];
    const parent = { id: 'CH-1', title: 'Whole', type: 'change', collection: 'changes' };
    const with_ = app({ all: [parent] as unknown as App['all'] });
    await open(newItem([tasks]), with_);
    await press(
      [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) =>
        each.textContent?.includes('CH-1'),
      ),
    );
    await idle();

    await reload(newItem([tasks]), with_);
    expect(at('[aria-label*="CH-1"]')).not.toBeNull();
    await reload(newItem([tasks]), app());
    expect(at('[aria-label*="CH-1"]')).toBeNull();
  });

  it('go after a month', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 31 * 24 * 60 * 60 * 1000);
    await open(newItem());
    await fillNewItem();
    clock.mockReturnValue(now);

    await reload(newItem());
    expect(value('#intake-title')).toBe('');
  });
});

describe('the phone capture’s words', () => {
  const sheet = <CaptureSheet />;
  const noted = formBoard('tasks', [TITLE, WHAT]);
  const other = formBoard('bugs', [TITLE, WHAT]);
  const phone = (collections = [noted, other], id = 'p1') =>
    app({
      phone: true,
      collections,
      route: { view: 'toca' },
      project: { id, name: 'P', icon: null },
    });
  const capture = async (value_ = phone(), mode: 'board' | 'note' = 'board') => {
    closeCapture();
    await reload(sheet, value_);
    await act(async () => openCapture({ mode }));
    await idle();
  };
  const boardName = () => at('.bp-name')?.textContent;

  async function fill() {
    await press(at<HTMLButtonElement>('.boardpick'));
    await press(
      [...document.querySelectorAll<HTMLButtonElement>('.cap-boards button')].find((each) =>
        each.textContent?.startsWith('bugs'),
      ),
    );
    await write('input.ftitle', 'Owl');
    await write('textarea.fnote', 'It hoots.');
  }

  it('come back after a reload with the board chosen', async () => {
    await capture();
    await fill();

    await capture();
    expect(boardName()).toBe('bugs');
    expect(value('input.ftitle')).toBe('Owl');
    expect(value('textarea.fnote')).toBe('It hoots.');
  });

  it('go once saved', async () => {
    await capture();
    await fill();
    await press(at<HTMLButtonElement>('button[type=submit]'));
    await idle();

    await capture();
    expect(value('input.ftitle')).toBe('');
  });

  it('go when the person closes the form, not a sheet that never showed it', async () => {
    await capture();
    await fill();

    await capture(phone(), 'note');
    await putAway();
    await capture();
    expect(value('input.ftitle')).toBe('Owl');

    await putAway();
    await capture();
    expect(value('input.ftitle')).toBe('');
    expect(boardName()).toBe('tasks');
  });

  it('are each project’s own', async () => {
    await capture();
    await fill();

    await capture(phone([noted, other], 'p2'));
    expect(value('input.ftitle')).toBe('');
    await capture();
    expect(value('input.ftitle')).toBe('Owl');
  });

  it('keep the title when the board or its note is gone', async () => {
    await capture();
    await fill();

    await capture(phone([formBoard('tasks', [TITLE])]));
    expect(boardName()).toBe('tasks');
    expect(value('input.ftitle')).toBe('Owl');
    expect(at('textarea.fnote')).toBeNull();
    expect(at('.cap-err')).toBeNull();
  });

  it('go after a month', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 31 * 24 * 60 * 60 * 1000);
    await capture();
    await fill();
    clock.mockReturnValue(now);

    await capture();
    expect(value('input.ftitle')).toBe('');
  });
});

describe('what is kept', () => {
  it('goes once it has been there a month untouched', async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now - 31 * day);
    await keepFiles('p1', 'talk', '', [{ key: 'old', file: png('old.png'), role: 'single' }]);
    vi.spyOn(Date, 'now').mockReturnValue(now - 29 * day);
    await keepFiles('p1', 'talk', '', [{ key: 'new', file: png('new.png'), role: 'single' }]);
    vi.spyOn(Date, 'now').mockReturnValue(now);

    expect((await readFiles('p1', 'talk', '')).map(({ key }) => key)).toEqual(['new']);
  });

  it('includes the files a quick note kept before', async () => {
    await new Promise<void>((done) => {
      const request = indexedDB.open('otea-note-draft', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id' });
      request.onsuccess = () => {
        const tx = request.result.transaction('files', 'readwrite');
        tx.objectStore('files').put({
          id: 'p1',
          files: [
            {
              name: 'before.png',
              type: 'image/png',
              lastModified: 1,
              bytes: new ArrayBuffer(3),
              marking: MARKING,
            },
          ],
        });
        tx.oncomplete = () => {
          request.result.close();
          done();
        };
      };
    });

    await open(<NoteCapture onSent={() => undefined} />);
    expect(chips()).toHaveLength(1);
    expect(shown()).toContain('before.png');
    expect(chips()[0]).toContain('1 mark');
  });
});
