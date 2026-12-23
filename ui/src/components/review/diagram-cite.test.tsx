// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import type { AnyPlace } from '../../../../src/core/note-place.ts';
import { NOW, officialType } from '../../derive/fixtures.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { historyOf } from '../../views/detail/history.ts';
import { Thread } from '../../views/detail/NotesThread.tsx';
import { READ_AT, type ReaderPick } from '../evidence/reader-pick.ts';
import { type ReviewApi, ReviewContext } from './context.tsx';
import type { ReviewItem } from './model.ts';
import { anchorOfPick, noteFrom, type ReviewNote } from './notes.ts';
import { DiagramView } from './views/DiagramView.tsx';

// A note on an arrow, a box or a proposed change of a diagram, opened from its cite and read beside
// the drawing.

// The view fetches its canvas when first drawn: here before the tests, whose waits count turns of
// the event loop and would otherwise also count how long this machine takes to load it.
beforeAll(() => import('./views/DiagramLive.tsx'));

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const file = (id: number) =>
  ({
    id,
    filename: 'flow.mmd',
    kind: 'diagram',
    contentType: 'text/plain',
    size: 1,
    sha256: `${id}`,
  }) as Evidence;

const noteOn = (place: AnyPlace): ItemNote => ({
  note: 1,
  by: 'human',
  step: 's',
  stepName: 'Draw',
  round: 1,
  to: 'quill',
  text: 'look',
  at: new Date(NOW).toISOString(),
  delivered: { done: 0, of: 1 },
  anchor: { evidence: 2, filename: 'flow.mmd', place },
});

// What the review is told to open when the cite of a note is pressed.
async function cited(place: AnyPlace) {
  const picks: (ReaderPick | undefined)[] = [];
  const listen = (event: Event) => picks.push((event as CustomEvent).detail.pick);
  window.addEventListener(READ_AT, listen);
  page = mount(<Thread notes={[noteOn(place)]} evidence={[file(2)]} now={NOW} agent="quill" />);
  await press(page.root.querySelector<HTMLButtonElement>('.nt-cite') as HTMLButtonElement);
  window.removeEventListener(READ_AT, listen);
  return picks.flatMap((pick) => (pick ? [anchorOfPick(pick, { round: 1 })] : []));
}

describe('the cite of a note on a diagram', () => {
  it('opens the file for an arrow and for a change that is about no box', async () => {
    expect((await cited({ kind: 'edge', edge: 'a->b' })).map(({ t }) => t)).toEqual([]);
    page?.unmount();
    expect(
      (await cited({ kind: 'proposal', op: 'add-node', label: 'Cache' })).map(({ t }) => t),
    ).toEqual([]);
  });

  it('opens at the box a change is about, by its id', async () => {
    expect(await cited({ kind: 'proposal', op: 'remove', node: 'b', name: 'Pay' })).toEqual([
      { t: 'node', node: 'b' },
    ]);
  });
});

// A proposed change has no words of the person's: what it asks for stands where they would.
describe('a proposed change, wherever a note is shown', () => {
  const asked: ItemNote = {
    ...noteOn({ kind: 'proposal', op: 'add-node', id: 'cache', label: 'Cache' }),
    text: '',
  };
  const words = 'New box: Cache';

  it('says itself in the item page’s notes', () => {
    page = mount(<Thread notes={[asked]} evidence={[file(2)]} now={NOW} agent="quill" />);

    expect(page.root.querySelector('.nt-q')?.textContent).toBe(words);
  });

  it('says itself in the item’s history', () => {
    const [line] = historyOf(
      [
        {
          id: 1,
          type: 'note_left',
          actor: { kind: 'human', name: 'human' },
          at: asked.at,
          data: { note: 1, text: '', anchor: asked.anchor },
        },
      ],
      officialType('bug-triage'),
      (s) => s,
      NOW,
    );

    expect(line?.quote).toBe(words);
  });

  it('says itself in the review’s own notes, the phone’s included', () => {
    expect(noteFrom(asked, () => undefined, true).text).toBe(words);
  });
});

describe('a note on a box named by its id', () => {
  it('is on the drawing: the box is not taken as gone', async () => {
    vi.stubGlobal('fetch', async () => new Response('flowchart LR\n  a[Start] --> b[Pay]\n'));
    const item = {
      key: 'k',
      kind: 'diagram',
      title: 'flow.mmd',
      after: file(2),
      before: file(1),
      change: 'changed',
      round: 2,
      priorRound: 1,
    } as ReviewItem;
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'slower',
      pending: false,
      round: 1,
      anchor: { t: 'node', node: 'b' },
    };
    const api: ReviewApi = {
      phone: false,
      pin: () => {},
      notesOf: () => [note],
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
    for (let i = 0; i < 50 && !page.root.textContent?.includes('slower'); i++) await settle();

    expect(page.root.textContent).toContain('Note of round 1');
    expect(page.root.textContent).not.toContain('This place changed');
  });
});
