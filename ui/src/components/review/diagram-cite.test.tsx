// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import type { AnyPlace } from '../../../../src/core/note-place.ts';
import { NOW } from '../../derive/fixtures.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { Thread } from '../../views/detail/NotesThread.tsx';
import { READ_AT, type ReaderPick } from '../evidence/reader-pick.ts';
import { type ReviewApi, ReviewContext } from './context.tsx';
import type { ReviewItem } from './model.ts';
import { anchorOfPick, type ReviewNote } from './notes.ts';
import { DiagramView } from './views/DiagramView.tsx';

// A note on an arrow, a box or a proposed change of a diagram, opened from its cite and read beside
// the drawing.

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
