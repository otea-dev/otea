import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence, LayoutEntry } from '../../types.ts';
import { attachHint, EvidenceModule, NotableDiff } from './EvidenceModule.tsx';
import { ItemReview } from './item-evidence.ts';

afterEach(() => setLanguage('en'));

// An empty blind A and B said agents attach «uno de antes y otro de después» (P5-R2-3).
describe('what an empty evidence module asks the agent for', () => {
  const compare = { id: 'ab', module: 'images', variant: 'compare' } as LayoutEntry;

  it('asks a blind compare for A and B, never before and after', () => {
    setLanguage('es');
    const said = attachHint({ ...compare, blind: true } as LayoutEntry);
    expect(said).toContain('A y B');
    expect(said).not.toMatch(/antes|después/);
    setLanguage('en');
    expect(attachHint({ ...compare, blind: true } as LayoutEntry)).not.toMatch(/before|after/);
  });

  it('asks a plain compare for before and after', () => {
    setLanguage('es');
    expect(attachHint(compare)).toContain('uno de antes y otro de después');
  });
});

// D-c73951 (real-n2): in a round 2 review the two diffs of the branch both read «the branch's diff»,
// told apart by their commit. They say the round they were computed for, the newest as «now».
describe('the diffs of the branch, told apart on the item page', () => {
  const branch = (id: number, filename: string): Evidence => ({
    id,
    itemId: 'CAM-5',
    role: 'single',
    module: 'diff',
    kind: 'diff',
    filename,
    contentType: 'text/x-diff',
    size: 40,
    sha256: '',
    caption: null,
    createdAt: `2026-01-0${id}T00:00:00Z`,
    actor: { kind: 'otea', name: 'otea' },
    channel: 'cli',
  });
  const entry = { id: 'diff', module: 'diff' } as LayoutEntry;
  const first = branch(1, 'otea-branch-d2bfd01.diff');
  const second = branch(2, 'otea-branch-382d081.diff');
  const draw = (roundOf: ReadonlyMap<number, number>) =>
    renderToStaticMarkup(
      <ItemReview.Provider value={{ roundOf }}>
        <EvidenceModule entry={entry} evidence={[first, second]} canWrite />
      </ItemReview.Provider>,
    );

  // The fold of earlier rounds holds only old files: the newest of those is not the last.
  it('calls none the last where the item has a later round than all of them', () => {
    setLanguage('es');
    const video = (id: number): Evidence => ({
      ...branch(id, `toma-${id}.webm`),
      module: 'recording',
      kind: 'recording',
      actor: { kind: 'agent', name: 'brush' },
    });
    const show = (roundOf: ReadonlyMap<number, number>) =>
      renderToStaticMarkup(
        <ItemReview.Provider value={{ roundOf }}>
          <EvidenceModule
            entry={{ id: 'recording', module: 'recording' } as LayoutEntry}
            evidence={[video(1), video(2)]}
            canWrite
          />
        </ItemReview.Provider>,
      );
    const old = new Map([
      [1, 1],
      [2, 1],
      [9, 2],
    ]);
    expect(show(old)).not.toContain('último');
    const current = new Map([
      [1, 1],
      [2, 2],
    ]);
    expect(show(current)).toContain('último');
  });

  it('labels each by its round, and the newest as the one now', () => {
    const html = draw(
      new Map([
        [1, 1],
        [2, 2],
      ]),
    );
    expect(html).toContain('round 1');
    expect(html).toContain('round 2 (now)');
  });

  it('says nothing of «now» when there is one round only', () => {
    const html = draw(
      new Map([
        [1, 1],
        [2, 1],
      ]),
    );
    expect(html).not.toContain('(now)');
  });
});

// The branch's diff was the agent's own file, attached before another one of theirs: the part opened
// on the other, the newest, and no longer on what lands.
describe('the diff the part opens on', () => {
  const attached = (id: number, filename: string, computed?: Evidence['computed']): Evidence => ({
    id,
    itemId: 'CAM-5',
    role: 'single',
    module: 'diff',
    kind: 'diff',
    filename,
    contentType: 'text/x-diff',
    size: 40,
    sha256: '',
    caption: null,
    createdAt: `2026-01-0${id}T00:00:00Z`,
    actor: { kind: 'agent', name: 'quill' },
    channel: 'cli',
    ...(computed ? { computed } : {}),
  });
  const entry = { id: 'diff', module: 'diff' } as LayoutEntry;
  const real = attached(1, 'real.diff', { range: 'main...879ea8d', branch: 'cambio/x' });
  const partial = attached(2, 'partial.diff');
  // `movedAt`: when the item moved on (a handoff, a send-back, a step).
  const draw = (...movedAt: string[]) => {
    const html = renderToStaticMarkup(
      <ItemReview.Provider value={{ movedAt }}>
        <EvidenceModule entry={entry} evidence={[real, partial]} canWrite onRead={() => {}} />
      </ItemReview.Provider>,
    );
    return {
      picked: html.match(/<button[^>]*aria-pressed="true"[^>]*>.*?<\/button>/)?.[0],
      read: html.match(/<button[^>]*\bev-read\b[^>]*>/)?.[0],
    };
  };

  it('is the branch’s, though the agent attached another after it', () => {
    const at = draw('2026-01-03T00:00:00Z');
    expect(at.picked).toContain('real.diff');
    expect(at.read).toContain('real.diff');
  });

  // Neither file has a round number there: the rounds are those of the step the item is in now.
  it('is never one of an earlier round or step', () => {
    const at = draw('2026-01-01T12:00:00Z');
    expect(at.picked).toContain('partial.diff');
    expect(at.read).toContain('partial.diff');
  });
});

// P3C-R3-7: only the reader took a note on a line; the diff on the item's page did not. While the
// person reviews, a line of it takes one the same way: a click opens the reader there, picked.
describe('the diff on the item page while it is reviewed', () => {
  const diff: Evidence = {
    id: 7,
    itemId: 'CAM-1',
    role: 'single',
    module: null,
    kind: 'diff',
    filename: 'cambio.diff',
    contentType: 'text/x-diff',
    size: 40,
    sha256: '',
    caption: null,
    createdAt: '2026-01-01T00:00:00Z',
    actor: { kind: 'agent', name: 'quill' },
    channel: 'cli',
  };
  const note = { onSend: async () => true };

  it('lets a line take a note, saying so, only while a note can be left', () => {
    setLanguage('es');
    const noting = renderToStaticMarkup(
      <ItemReview.Provider value={{ note }}>
        <NotableDiff evidence={diff} />
      </ItemReview.Provider>,
    );
    expect(noting).toContain('class="ev-notable"');
    expect(noting).toContain('data-picking="true"');
    expect(noting).toContain('title="Haz clic en una línea para dejarle una nota en el lector."');
    expect(renderToStaticMarkup(<NotableDiff evidence={diff} />)).not.toContain('ev-notable');
  });
});

describe('a diagram among other files', () => {
  it('is drawn, not shown as its JSON', () => {
    const held = {
      id: 1,
      itemId: 'IDE-1',
      role: 'single',
      module: 'efiles',
      kind: 'diagram',
      filename: 'flow.diagram.json',
      contentType: 'application/json',
      size: 1,
      sha256: '',
      caption: null,
      createdAt: '2026-01-01T00:00:00Z',
      actor: { kind: 'agent', name: 'brush' },
      channel: 'cli',
    } as Evidence;
    const entry = { id: 'efiles', module: 'files' } as LayoutEntry;
    const html = renderToStaticMarkup(
      <EvidenceModule entry={entry} evidence={[held]} canWrite={true} />,
    );
    expect(html).toContain('dg-module');
  });
});
