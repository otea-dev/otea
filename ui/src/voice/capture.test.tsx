// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { CaptureSheet } from '../phone/CaptureSheet.tsx';
import { closeCapture, keepDraft, openCapture } from '../phone/capture.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import type { CollectionView } from '../types.ts';
import { installDictation } from './controller.ts';
import { fakeDictation, securePage } from './testing.ts';

// The capture sheet itself: what a save that failed left behind comes back as the sheet opens, and
// so does what was heard as it closed. Neither writes over the other.

vi.mock('../board-studio/home/boards-store.ts', () => ({
  useBoards: () => ({ status: 'ready', boards: [] }),
  boardsOf: () => [],
  boardOfCollection: () => undefined,
  publishedDefinition: () => undefined,
}));

const pedidos = {
  name: 'Pedidos',
  prefix: 'PED',
  preset: 'Pedidos',
  types: [
    {
      name: 'item',
      label: 'Item',
      initial: 'todo',
      incomplete: '',
      states: [],
      fields: [
        { name: 'title', module: 'text', required: 'create' },
        { name: 'description', module: 'markdown', required: 'complete' },
      ],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
  view: { kind: 'list' },
  icon: null,
} as unknown as CollectionView;

const app = {
  connection: 'live',
  version: 1,
  now: 0,
  session: { canWrite: true, canConfigure: true, canManageDevices: true },
  all: [],
  collections: [pedidos],
  collectionOf: () => pedidos,
  agents: [],
  feed: [],
  route: { view: 'toca' },
  project: { id: 'p1', name: 'P' },
  sync: { offline: false, syncedAt: 1 },
  phone: true,
  canCapture: true,
} as unknown as App;

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;

beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
});
afterEach(() => {
  closeCapture();
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
});

const note = () => document.querySelector<HTMLTextAreaElement>('textarea.fnote');
const until = async (check: () => unknown) => {
  for (let i = 0; i < 400 && !check(); i++) await settle();
};
const openSheet = async () => {
  await act(async () => openCapture({ mode: 'board' }));
  await settle();
};

it('reopening gives back the saved draft and what was heard as it closed', async () => {
  keepDraft('p1', { title: 'Niebla', note: 'Borrador guardado.' });
  page = mount(
    <AppTestProvider value={app}>
      <CaptureSheet />
    </AppTestProvider>,
  );
  await openSheet();
  expect(note()?.value).toBe('Borrador guardado.');
  await press(document.querySelector('.capture-form .vc-mic'));
  await until(() => fake.micOpen());
  await act(async () => fake.speak());
  await settle();
  await act(async () => closeCapture());
  await settle();
  expect(fake.micOpen()).toBe(false);
  await openSheet();
  await until(() => note()?.value.includes('mundo'));
  expect(note()?.value).toBe('Borrador guardado. mundo entero.');
});
