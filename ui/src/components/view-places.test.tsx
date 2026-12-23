// @vitest-environment happy-dom
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { ago, NOW, officialType } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../test-dom.tsx';
import type { Evidence, ItemEvent, ItemView, LayoutEntry } from '../types.ts';
import { ItemSheet } from '../views/detail/ItemSheet.tsx';
import { EvidenceModule } from './evidence/EvidenceModule.tsx';
import { EvidenceReader } from './evidence/EvidenceViewer.tsx';
import { keepEvidenceText } from './evidence/TextViews.tsx';
import { RoundsModule } from './RoundsModule.tsx';
import { Blind } from './review/Blind.tsx';
import { type ReviewApi, ReviewContext } from './review/context.tsx';
import type { ReviewItem } from './review/model.ts';
import { ViewBoundary } from './review/views/ViewBoundary.tsx';
import { Delivered } from './Triage.tsx';

// Every place that draws a file on its own: a view that throws there takes down only that place.
// Each view here is broken; the diff's only for the file 901.
const broke = () => {
  throw new Error('the view broke');
};
vi.mock('./evidence/ImageViews.tsx', async (original) => ({
  ...(await original<typeof import('./evidence/ImageViews.tsx')>()),
  ImageCompare: () => broke(),
  ImageCompares: () => broke(),
  ImageSingle: () => broke(),
  ImageGallery: () => broke(),
}));
vi.mock('./evidence/VideoViews.tsx', async (original) => ({
  ...(await original<typeof import('./evidence/VideoViews.tsx')>()),
  VideoPlayer: () => broke(),
}));
vi.mock('./evidence/TextViews.tsx', async (original) => ({
  ...(await original<typeof import('./evidence/TextViews.tsx')>()),
  DiffView: ({ evidence }: { evidence: Evidence }) =>
    evidence.filename === 'broken.diff' ? (
      broke()
    ) : (
      <p className="diff-drawn">{evidence.filename}</p>
    ),
}));
// The pair two rounds lay side by side: what each of its sides asks first, broken for one file.
vi.mock('./evidence/Freed.tsx', async (original) => {
  const real = await original<typeof import('./evidence/Freed.tsx')>();
  return {
    ...real,
    isFreed: (entry: Evidence) =>
      entry.filename === 'stage-broken.mp4' ? broke() : real.isFreed(entry),
  };
});
vi.mock('../views/detail/PhoneDiff.tsx', async (original) => ({
  ...(await original<typeof import('../views/detail/PhoneDiff.tsx')>()),
  PhoneDiffFiles: () => broke(),
}));
vi.mock('../preset-words.ts', async (original) => ({
  ...(await original<typeof import('../preset-words.ts')>()),
  useBlind: () => () => true,
  useSideWord: () => () => 'A',
}));

const file = (id: number, filename: string, over: Partial<Evidence> = {}): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: filename.endsWith('.png') ? 'image' : filename.endsWith('.mp4') ? 'video' : 'diff',
  filename,
  contentType: 'application/octet-stream',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-11-12T20:15:00.000Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
  ...over,
});
const DIFF = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-1\n+2\n';

const before = file(910, 'a.png', { role: 'before', module: 'ab' });
const after = file(911, 'b.png', { role: 'after', module: 'ab' });

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
  // React says what a boundary caught: expected here.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  setLanguage('en');
});

const open = async (element: React.ReactElement) => {
  page = mount(element);
  await settle();
};
const text = () => document.body.textContent ?? '';
const offered = (name: string) => document.querySelector(`a[download="${name}"]`);
const contained = (...names: string[]) => {
  expect(text()).toContain('Otea no pudo mostrar');
  for (const name of names) expect(offered(name)).not.toBeNull();
  // The page around it is still there.
  expect(document.querySelector('.rest')).not.toBeNull();
};
const beside = (element: React.ReactElement) => (
  <>
    {element}
    <p className="rest">the rest of the page</p>
  </>
);

// What is drawn, and then what it is drawn with after a change, at a press.
function Growing<T>({ first, then, draw }: { first: T; then: T; draw: (of: T) => ReactNode }) {
  const [of, setOf] = useState(first);
  return (
    <>
      <button type="button" className="change" onClick={() => setOf(then)}>
        change
      </button>
      {draw(of)}
    </>
  );
}
// How many times a view was made anew.
let made = 0;
function Counted() {
  // In an effect: only what stands on the page is counted, not a render React throws away.
  useEffect(() => {
    made++;
  }, []);
  return <p>counted</p>;
}
const Bad = () => broke();

describe('a view that throws, wherever a file is drawn', () => {
  it('the two sides of a blind compare, in the review', async () => {
    const cannot: number[] = [];
    const api = {
      cannot: (id: number) => void cannot.push(id),
      showing: () => () => undefined,
    } as unknown as ReviewApi;
    const item = {
      key: 'b',
      kind: 'picture',
      title: 'b',
      after,
      files: [],
    } as unknown as ReviewItem;
    await open(
      beside(
        <ReviewContext.Provider value={api}>
          <Blind item={item} files={[before, after]} note={undefined}>
            <p>one side</p>
          </Blind>
        </ReviewContext.Provider>,
      ),
    );
    await press(document.querySelector<HTMLButtonElement>('.rv-blindbar button'));
    contained('a.png', 'b.png');
    expect(new Set(cannot)).toEqual(new Set([910, 911]));
  });

  it('a module of the item page that compares two pictures', async () => {
    const entry = { id: 'ab', module: 'images', variant: 'compare' } as LayoutEntry;
    await open(beside(<EvidenceModule entry={entry} evidence={[before, after]} canWrite />));
    contained('a.png', 'b.png');
  });

  it('one file of several in a module of the item page: the others stay a press away', async () => {
    const entry = { id: 'diff', module: 'diff' } as LayoutEntry;
    const files = [
      file(902, 'sound.diff', { module: 'diff' }),
      file(903, 'broken.diff', { module: 'diff', createdAt: '2026-11-12T21:00:00.000Z' }),
    ];
    await open(beside(<EvidenceModule entry={entry} evidence={files} canWrite />));
    contained('broken.diff');
    const other = [...document.querySelectorAll<HTMLButtonElement>('.ev-pick')].find((b) =>
      b.textContent?.includes('sound.diff'),
    );
    await press(other);
    expect(document.querySelector('.diff-drawn')?.textContent).toBe('sound.diff');
  });

  const moved = (id: number, at: string, from: string, to: string): ItemEvent => ({
    id,
    type: 'transitioned',
    actor: { kind: 'agent', name: 'scout' },
    at: `2026-11-12T${at}:00.000Z`,
    data: { from, to, reason: 'x' },
  });
  const bug = officialType('bug-triage');
  const type = {
    ...bug,
    layout: { ...bug.layout, evidence: [{ id: 'clip', module: 'recording' as const }] },
  };
  const rounds = (events: ItemEvent[], evidence: Evidence[]) => (
    <RoundsModule
      item={
        {
          id: 'CAM-3',
          state: 'verify',
          turn: 'human',
          fields: {},
          events,
          evidence,
          transitions: [],
          relayable: [],
          missing: [],
          relations: [],
        } as unknown as ItemView
      }
      type={type}
      entry={{ module: 'rounds' }}
      canWrite={false}
    />
  );

  it('the files of a first round', async () => {
    const events = [moved(1, '20:10', 'accepted', 'fixing'), moved(2, '20:20', 'fixing', 'verify')];
    await open(beside(rounds(events, [file(920, 'clip.mp4', { module: 'clip' })])));
    contained('clip.mp4');
  });

  it('two rounds side by side', async () => {
    const events = [
      moved(1, '20:10', 'accepted', 'fixing'),
      moved(2, '20:20', 'fixing', 'verify'),
      moved(3, '20:28', 'verify', 'fixing'),
      moved(4, '20:40', 'fixing', 'verify'),
    ];
    const files = [
      file(920, 'clip.mp4', { module: 'clip' }),
      file(921, 'stage-broken.mp4', { module: 'clip', createdAt: '2026-11-12T20:35:00.000Z' }),
    ];
    await open(beside(rounds(events, files)));
    // The two files of the pair, the earlier one too; the rounds can still be picked.
    contained('clip.mp4', 'stage-broken.mp4');
    expect(document.querySelector('.cr-pins')).not.toBeNull();
  });

  it('a module keeps the older file that was opened when another is attached', async () => {
    const entry = { id: 'diff', module: 'diff' } as LayoutEntry;
    const at = (hour: number) => ({
      module: 'diff',
      createdAt: `2026-11-12T${hour}:00:00.000Z`,
    });
    const held = [file(902, 'sound.diff', at(20)), file(904, 'newer.diff', at(21))];
    await open(
      <Growing
        first={held}
        then={[...held, file(905, 'late.diff', at(22))]}
        draw={(files) => <EvidenceModule entry={entry} evidence={files} canWrite />}
      />,
    );
    const older = [...document.querySelectorAll<HTMLButtonElement>('.ev-pick')].find((b) =>
      b.textContent?.includes('sound.diff'),
    );
    await press(older);
    await press(document.querySelector<HTMLButtonElement>('.change'));
    expect(document.querySelector('.diff-drawn')?.textContent).toBe('sound.diff');
  });

  it('a failure is cleared when its files change, and a view that draws is not made anew', async () => {
    made = 0;
    await open(
      <Growing
        first={1}
        then={2}
        draw={(n) => (
          <>
            <ViewBoundary after={[file(950 + n, `f${n}.diff`)]}>
              <Counted />
            </ViewBoundary>
            <ViewBoundary after={[file(960 + n, `g${n}.diff`)]}>
              {n === 1 ? <Bad /> : <p className="again">drawn again</p>}
            </ViewBoundary>
          </>
        )}
      />,
    );
    await press(document.querySelector<HTMLButtonElement>('.change'));
    expect(document.querySelector('.again')).not.toBeNull();
    expect(made).toBe(1);
  });

  it('says that it could not be shown also with no file to name', async () => {
    await open(
      <ViewBoundary after={[]}>
        <Bad />
      </ViewBoundary>,
    );
    expect(text()).toContain('Otea no pudo mostrar');
  });

  const own = (id: number) =>
    file(id, 'broken.diff', { actor: { kind: 'otea', name: 'otea' }, createdAt: ago(20) });

  it('the diff on a Review one by one card', async () => {
    const changes = own(930);
    keepEvidenceText('/api/evidence/930/file', DIFF);
    const round = { figures: [], fields: [], files: [changes], gate: undefined, pending: false };
    await open(beside(<Delivered round={round} />));
    contained('broken.diff');
  });

  it('what a diff changed, on the phone’s page of an item', async () => {
    const bugs = officialType('bug-triage');
    const event = (id: number, to: string, m: number): ItemEvent => ({
      id,
      type: 'transitioned',
      actor: { kind: 'agent', name: 'kit' },
      at: ago(m),
      data: { from: 'accepted', to, reason: 'x' },
    });
    const item = {
      id: 'CAM-3',
      collection: 'Errores',
      type: bugs.name,
      title: 'El puente',
      fields: {},
      presetVersion: 3,
      state: 'verify',
      turn: 'human',
      createdAt: ago(900),
      updatedAt: ago(14),
      createdBy: { kind: 'agent', name: 'kit' },
      lease: null,
      events: [event(1, 'fixing', 700), event(2, 'verify', 14)],
      transitions: [],
      relayable: [],
      missing: [],
      evidence: [own(931)],
      relations: [],
    } as unknown as ItemView;
    const errores = { name: 'Errores', prefix: 'CAM', preset: 'bug-triage', types: [bugs] };
    const app = {
      connection: 'live',
      version: 1,
      now: NOW,
      session: { canWrite: true, canConfigure: true, canManageDevices: true },
      all: [],
      collections: [errores],
      collectionOf: () => errores,
      agents: [],
      feed: [],
      route: { view: 'toca', item: 'CAM-3' },
      phone: true,
    } as unknown as App;
    await open(
      beside(
        <AppTestProvider value={app}>
          <ItemSheet
            item={item}
            full={false}
            nav={{ prev: false, next: false }}
            onNav={() => undefined}
            onFull={() => undefined}
            onClose={() => undefined}
          />
        </AppTestProvider>,
      ),
    );
    contained('broken.diff');
  });

  it('a compare in the reader, with the note being typed kept', async () => {
    await open(
      beside(
        <EvidenceReader
          evidence={[before, after]}
          at={1}
          onAt={() => undefined}
          note={{ onSend: async () => true }}
        />,
      ),
    );
    await typeInto(document.querySelector('textarea'), 'el borde');
    await press(document.querySelector<HTMLButtonElement>('.ev-compare-btn'));
    contained('a.png', 'b.png');
    expect(document.querySelector('textarea')?.value).toBe('el borde');
  });
});
