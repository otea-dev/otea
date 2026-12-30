// @vitest-environment happy-dom
import { IDBFactory as FakeIndexedDb } from 'fake-indexeddb';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchItems, fetchProjects } from './api.ts';
import { type App, AppTestProvider } from './app/context.tsx';
import { closeIntake, workspace } from './app/workspace.ts';
import { IntakeForm } from './components/NewItemForm.tsx';
import { NoteCapture } from './components/NoteCapture.tsx';
import { setLanguage } from './i18n/i18n.ts';
import { sweepKept, wipeIfUnpaired } from './kept-device.ts';
import { filesKept, keepFiles, readFiles } from './kept-files.ts';
import { CaptureSheet } from './phone/CaptureSheet.tsx';
import { closeCapture, openCapture } from './phone/capture.ts';
import { readKept } from './projects/api.ts';
import { openDialog } from './projects/dialogs.ts';
import { forgetProjectMemory } from './projects/gone.ts';
import { ProjectDialogs } from './projects/ProjectDialogs.tsx';
import { testApp } from './shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from './test-dom.tsx';
import type { CollectionView } from './types.ts';
import { Composer } from './views/hablar/Composer.tsx';

// What this device keeps unsent leaves with what it belonged to (an unpaired device, a deleted
// project, a month), and a send repeated after a reload is the same message for the server.

vi.mock('./board-studio/home/boards-store.ts', () => ({
  useBoards: () => ({ status: 'ready', boards: [] }),
  boardsOf: () => [],
  boardOfCollection: () => undefined,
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
// What the server answers to a write, and the keys the writes came with.
let answer = 201;
let keys: (string | null)[] = [];
let bodies: unknown[] = [];
let reads: (url: string) => Response = () => json([]);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

beforeEach(() => {
  setLanguage('en');
  answer = 201;
  keys = [];
  bodies = [];
  reads = () => json([]);
  localStorage.clear();
  globalThis.indexedDB = new FakeIndexedDb();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if ((init.method ?? 'GET') === 'GET') return reads(String(url));
    keys.push(new Headers(init.headers).get('idempotency-key'));
    bodies.push(init.body);
    const code = answer === 409 ? 'already_exists' : 'x';
    return json(
      answer < 300 ? { id: 'T-1', ref: 'B-1', state: 'open' } : { error: { code } },
      answer,
    );
  });
});
afterEach(async () => {
  await idle();
  page?.unmount();
  page = undefined;
  closeCapture();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function idle() {
  await settle();
  await act(async () => filesKept());
  await settle();
}

const app = (extra: Partial<App> = {}) =>
  testApp({ project: { id: 'p1', name: 'P', icon: null }, ...extra });

async function reload(node: ReactNode, value: App = app()) {
  page?.unmount();
  page = mount(<AppTestProvider value={value}>{node}</AppTestProvider>);
  await idle();
  return page.root;
}

async function write(selector: string, text: string) {
  await typeInto(document.querySelector<HTMLInputElement>(selector), text);
  await idle();
}

async function submit(selector: string) {
  await press(document.querySelector<HTMLButtonElement>(selector));
  await idle();
}

const png = () => new File(['png'], 'a.png', { type: 'image/png' });
const keep = (project: string, key: string) =>
  keepFiles(project, 'talk', '', [{ key, file: png(), role: 'single' }]);
const files = async (project: string) => (await readFiles(project, 'talk', '')).length;

type Names = Record<string, (project: string) => string>;
// Every name the desk's source stores under, as it stands there, with the entry it makes for one
// project: the typed words, which also go when the device is unpaired…
const WORDS: Names = {
  'otea.talk.': (id) => `otea.talk.${id}.t2`,
  'otea.askFree.': (id) => `otea.askFree.${id}.T-1.k9`,
  'otea.attempt.': (id) => `otea.attempt.${id}.talk`,
  'otea.new.': (id) => `otea.new.${id}`,
  'otea.sending.': (id) => `otea.sending.${id}`,
  'otea.rule.': (id) => `otea.rule.${id}.project`,
  'otea.capture.note': (id) => `otea.capture.note:${id}`,
  'otea.capture.draft': (id) => `otea.capture.draft:${id}`,
  'otea.capture.draft:': (id) => `otea.capture.draft:${id}`,
  'otea.review.unproposed.': (id) => `otea.review.unproposed.${id}.T-1.flow.mmd`,
  'otea.voice.left.': (id) => `otea.voice.left./p/${id}/#talk:main`,
};
// …and the rest, which go with the project only.
const BESIDE: Names = {
  'otea.capture.board': (id) => `otea.capture.board:${id}`,
  'otea.nextStep.': (id) => `otea.nextStep.${id}`,
  'otea.connected.': (id) => `otea.connected.${id}`,
  'otea.marks.': (id) => `otea.marks.${id}.T-1`,
  'otea.marks-lost.': (id) => `otea.marks-lost.${id}.T-1`,
  'otea.review.aside.': (id) => `otea.review.aside.${id}.T-1.flow.mmd`,
};
// The names that are no one project's: preferences, what is kept by item or board, shared lists.
const OF_NO_PROJECT = `otea. otea.all otea.all.back otea.all.place otea.answer.
  otea.browserNotices otea.browserNotices.asked
  otea.collapsed otea.diff.layout otea.diff.wrap otea.expanded otea.gridWidth otea.ground otea.historyWidth
  otea.homeScreenHint otea.homeScreenHintSeen otea.installed otea.lanes otea.lanes.pressed
  otea.language otea.languageNote otea.listWidth otea.mark.drafts otea.matrix. otea.matrix.axes.
  otea.motion otea.orb.connectTold otea.pageWidth otea.panelWidth otea.phoneNote otea.pick.
  otea.project otea.pushLost otea.railWidth otea.review.detail otea.review.drafts otea.sendBack.
  otea.side otea.sidebar otea.studio.arrived otea.studio.drafters otea.studio.setup. otea.studio.setupLeft
  otea.theme otea.update-reloads otea.update-tries otea.version otea.voice.loading otea.voice.model
  otea.voice.moved otea.voice.place`.split(/\s+/);

const wordEntries = (project: string) => [
  ...new Set(Object.values(WORDS).map((of) => of(project))),
];
const keepWords = (project: string) => {
  for (const key of wordEntries(project))
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), title: 'x' }));
};
const wordsOf = (project: string) =>
  wordEntries(project).filter((key) => localStorage.getItem(key) !== null).length;
const ALL = wordEntries('p1').length;

const SOURCES = import.meta.glob<string>(
  ['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./**/test-*'],
  { query: '?raw', import: 'default', eager: true },
);
// The `otea.` names the desk's code writes out, comments aside.
function sourceNames(): string[] {
  const found = new Set<string>();
  for (const text of Object.values(SOURCES)) {
    const code = text.replace(/^\s*\{?\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [, name] of code.matchAll(/['"`](otea\.[\w.-]*:?)/g)) found.add(name as string);
  }
  return [...found].sort();
}

describe('what leaves the device', () => {
  it('is everything unsent, once the device learns it was unpaired', async () => {
    await keep('p1', 'one');
    keepWords('p1');
    localStorage.setItem('otea.sendBack.T-1.doing', 'no');
    localStorage.setItem('otea.theme', 'dark');
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    reads = () => json({ error: { code: 'unpaired' } }, 401);

    await fetchItems(new AbortController().signal).catch(() => undefined);
    await idle();

    expect(assign).toHaveBeenCalledWith('/pair');
    expect(await files('p1')).toBe(0);
    expect(wordsOf('p1')).toBe(0);
    expect(localStorage.getItem('otea.sendBack.T-1.doing')).toBeNull();
    expect(localStorage.getItem('otea.theme')).toBe('dark');
  });

  it('is wiped on the pairing screen only when the device is not paired', async () => {
    await keep('p1', 'one');
    keepWords('p1');
    reads = () => json({ tailnet: false });
    await wipeIfUnpaired();
    expect([await files('p1'), wordsOf('p1')]).toEqual([1, ALL]);

    reads = () => json({ error: { code: 'unpaired' } }, 401);
    await wipeIfUnpaired();
    expect([await files('p1'), wordsOf('p1')]).toEqual([0, 0]);
  });

  it('is a deleted project’s own', async () => {
    await keep('p1', 'one');
    await keep('p2', 'two');
    keepWords('p1');
    keepWords('p2');

    forgetProjectMemory('p1');
    await idle();

    expect([await files('p1'), wordsOf('p1')]).toEqual([0, 0]);
    expect([await files('p2'), wordsOf('p2')]).toEqual([1, ALL]);
  });

  it('is every entry a deleted project has, and none that only reads like it', () => {
    const named = { ...WORDS, ...BESIDE };
    // A name the source gains fails here until it says whose it is, above.
    expect(sourceNames()).toEqual([...Object.keys(named), ...OF_NO_PROJECT].sort());
    const of = (id: string) => [...new Set(Object.values(named).map((entry) => entry(id)))];
    const others = [
      'otea.view.bugs',
      'otea.matrix.axes.bugs',
      'otea.studio.setup.a.b',
      'otea.review.drafts',
      'otea.capture.note',
      'otea.capture.board',
      'otea.voice.left./#talk:main',
      'otea.theme',
    ];
    for (const key of [...of('p1'), ...of('p2'), ...others]) localStorage.setItem(key, 'x');
    const left = () => Object.keys({ ...localStorage }).sort();

    forgetProjectMemory('p1');
    expect(left()).toEqual([...of('p2'), ...others].sort());

    for (const id of ['main', 'bugs', 'note', 'axes', 'setup', 'board', 'aside', 'unproposed'])
      forgetProjectMemory(id);
    expect(left()).toEqual([...of('p2'), ...others].sort());
  });

  it('is nothing of a project that is only missing from the list: a drive may be away', async () => {
    await keep('p2', 'two');
    keepWords('p2');

    reads = () => json([{ id: 'p1', current: true }]);
    await fetchProjects(new AbortController().signal);
    await idle();

    expect([await files('p2'), wordsOf('p2')]).toEqual([1, ALL]);
  });

  it('is what the computer’s list of deleted projects holds, on its own answer only', async () => {
    for (const project of ['p1', 'p2', 'p3']) {
      await keep(project, project);
      keepWords(project);
    }
    const of = async (project: string) => [await files(project), wordsOf(project)];
    const deleted = [
      { id: 'p2', kept: true, daysLeft: 30 },
      // A live project has its id: what is kept here may be that one's.
      { id: 'p3', kept: true, alsoLive: true },
    ];

    reads = () => json(deleted, 200, { 'x-otea-offline': 'offline' });
    await readKept();
    await idle();
    expect(await of('p2')).toEqual([1, ALL]);

    reads = () => json(deleted);
    await readKept();
    await idle();
    expect([await of('p1'), await of('p2'), await of('p3')]).toEqual([
      [1, ALL],
      [0, 0],
      [1, ALL],
    ]);
  });

  it('is a kept project’s own once the person deletes it for good here', async () => {
    await keep('p2', 'two');
    keepWords('p2');
    await reload(<ProjectDialogs />);
    await act(async () => openDialog({ kind: 'purge', id: 'p2', name: 'Two', both: true }));
    await write('.prj-dlg input.tx', 'Two');

    await submit('.prj-dlg .dbtns button:last-child');

    expect([await files('p2'), wordsOf('p2')]).toEqual([0, 0]);
  });

  it('is what has been there a month, swept at the start', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 31 * 24 * 60 * 60 * 1000);
    await keep('p1', 'old');
    keepWords('p1');
    clock.mockReturnValue(now);
    await keep('p2', 'new');
    keepWords('p2');

    await sweepKept();
    const { length } = await new Promise<unknown[]>((done) => {
      const request = indexedDB.open('otea-note-draft');
      request.onsuccess = () => {
        const all = request.result.transaction('unsent').objectStore('unsent').getAll();
        all.onsuccess = () => {
          request.result.close();
          done(all.result);
        };
      };
    });

    expect(length).toBe(1);
    // Only what says when it was written: the box's own words stay until emptied.
    expect(localStorage.getItem('otea.new.p1')).toBeNull();
    expect(localStorage.getItem('otea.capture.draft:p1')).toBeNull();
    expect(wordsOf('p2')).toBe(ALL);
  });
});

describe('a send repeated after a reload', () => {
  const talk = <Composer onSent={() => undefined} />;
  const note = <NoteCapture onSent={() => undefined} />;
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

  it('is the same message from the assistant’s box only about the same thing', async () => {
    const about = (item: string) => (
      <Composer onSent={() => undefined} context={{ view: 'item', items: [item] }} />
    );
    const box = () => document.querySelector<HTMLTextAreaElement>('.hb-composer textarea')?.value;
    answer = 500;
    await reload(about('T-1'));
    await write('.hb-composer textarea', 'this is wrong');
    await submit('.hb-send');

    // Its answer was lost. Said on another item, it is a message about that one: never taken as
    // the one that may have arrived.
    await reload(about('T-2'));
    await submit('.hb-send');
    expect(keys[1]).not.toBe(keys[0]);
    expect(JSON.parse(String(bodies[1])).context).toEqual({ view: 'item', items: ['T-2'] });

    await reload(about('T-2'));
    // That one had arrived: the server says its key is taken, and nothing is left to send again.
    answer = 409;
    await submit('.hb-send');
    expect(keys[2]).toBe(keys[1]);
    expect(box()).toBe('');
  });

  it('is another message once the words changed, or after it went', async () => {
    answer = 500;
    await reload(talk);
    await write('.hb-composer textarea', 'ok');
    await submit('.hb-send');
    await reload(talk);
    await write('.hb-composer textarea', 'ok!');
    await write('.hb-composer textarea', 'ok');
    answer = 201;
    await submit('.hb-send');
    await write('.hb-composer textarea', 'ok');
    await submit('.hb-send');

    expect(new Set(keys).size).toBe(3);
  });

  it('is the same note', async () => {
    answer = 500;
    await reload(note);
    await write('.bn-text', 'jot');
    await submit('button[type=submit]');
    await reload(note);
    answer = 409;
    await submit('button[type=submit]');

    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(document.querySelector<HTMLTextAreaElement>('.bn-text')?.value).toBe('');
  });

  it('is the same new item, and another one once the page was closed', async () => {
    answer = 500;
    workspace.set({ intake: {} });
    const send = async () => {
      await reload(form);
      await write('#intake-title', 'Owl');
      await submit('button[type=submit]');
    };
    await send();
    await send();
    closeIntake();
    await send();

    expect(keys[0]).not.toBeNull();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('keeps each board’s fields apart: what a page does not show stays', async () => {
    const boardWith = (name: string, field: string) => {
      const [type] = board.types;
      if (!type) throw new Error('no type');
      const title = { name: 'title', module: 'text', required: 'create' } as const;
      return {
        ...board,
        name,
        types: [
          {
            ...type,
            fields: [title, { name: field, module: 'text', required: 'create' }],
            layout: {
              ...type.layout,
              intake: [
                { module: 'text', field: 'title' },
                { module: 'text', field },
              ],
            },
          },
        ],
      } as unknown as CollectionView;
    };
    const tasks = boardWith('tasks', 'where');
    const bugs = boardWith('bugs', 'steps');
    // The page opened from one board's «+», after a reload.
    const open = async (first: CollectionView) => {
      page?.unmount();
      workspace.set({ intake: null });
      workspace.set({ intake: {} });
      await reload(
        <IntakeForm
          collections={[tasks, bugs]}
          first={first}
          asked
          ids={[]}
          parent={undefined}
          onCancel={() => undefined}
          onCreated={() => undefined}
        />,
      );
    };
    const value = (id: string) => document.querySelector<HTMLInputElement>(`#intake-${id}`)?.value;

    await open(tasks);
    await write('#intake-title', 'Owl');
    await write('#intake-where', 'kitchen');

    // Typing on another board writes over nothing of the first.
    await open(bugs);
    expect([value('title'), value('steps')]).toEqual(['Owl', '']);
    await write('#intake-title', 'Bird');
    await write('#intake-steps', 'run it');
    await open(tasks);
    expect([value('title'), value('where')]).toEqual(['Bird', 'kitchen']);

    // Closing a page takes what it showed, and not the other board's fields.
    await open(bugs);
    closeIntake();
    await open(tasks);
    expect([value('title'), value('where')]).toEqual(['', 'kitchen']);
    await open(bugs);
    expect([value('title'), value('steps')]).toEqual(['', '']);

    // Creating takes what was sent: the title and that board's fields.
    await write('#intake-title', 'Fox');
    await write('#intake-steps', 'jump');
    answer = 201;
    await submit('button[type=submit]');
    closeIntake();
    await open(tasks);
    expect([value('title'), value('where')]).toEqual(['', 'kitchen']);
    await open(bugs);
    expect([value('title'), value('steps')]).toEqual(['', '']);
  });

  it('is the same capture', async () => {
    answer = 500;
    const phone = app({ phone: true, collections: [board], route: { view: 'toca' } });
    const send = async () => {
      closeCapture();
      await reload(<CaptureSheet />, phone);
      await act(async () => openCapture({ mode: 'board' }));
      await idle();
      await write('input.ftitle', 'Owl');
      await submit('button[type=submit]');
    };
    await send();
    await send();

    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});
