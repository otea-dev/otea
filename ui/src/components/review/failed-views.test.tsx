// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAILED_VIEW,
  MARK,
  reportFailedViews,
} from '../../../../scripts/toast-check/failed-views.mjs';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { PageBoundary } from '../PageBoundary.tsx';
import { NONE, type ReviewItem } from './model.ts';
import { Card } from './phone/Card.tsx';
import { Unshown } from './phone/Unshown.tsx';
import { ViewBoundary } from './views/ViewBoundary.tsx';

// A view that throws is contained, and React says so only to console.error: the browser check of
// the review (scripts/toast-check) hears of it from the page itself, or passes over it.
const file = { id: 901, filename: 'run.log', kind: 'log' } as unknown as Evidence;
const Broken = () => {
  throw new Error('the view broke');
};

let page: Mounted | undefined;
let said: string[] = [];
beforeEach(() => {
  said = [];
  stubServer();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation((text: string) => void said.push(text));
  reportFailedViews([FAILED_VIEW, MARK]);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('what the browser check hears of a failed view', () => {
  it.each([
    [
      'a view that threw',
      <ViewBoundary key="v" after={[file]}>
        <Broken />
      </ViewBoundary>,
    ],
    ['a phone card that cannot show its file', <Unshown key="c" why="failed" />],
    [
      'a page that failed',
      <PageBoundary key="p">
        <Broken />
      </PageBoundary>,
    ],
  ])('%s', async (_, element) => {
    page = mount(element);
    await settle();
    expect(said.filter((text) => text.startsWith(MARK))).not.toEqual([]);
  });

  // A phone card keeps the view that could not draw, hidden under what it says of it.
  const card = (offline: boolean, before?: Evidence) => (
    <Card
      item={
        { key: 'k', kind: 'other', title: 'k', after: file, files: [] } as unknown as ReviewItem
      }
      current={false}
      folded={false}
      near
      status={NONE}
      meta=""
      offline={offline}
      onUnfold={() => {}}
      onFold={() => {}}
      onShows={() => {}}
    >
      {() => (
        <ViewBoundary after={[file]} before={before}>
          <Broken />
        </ViewBoundary>
      )}
    </Card>
  );
  // Longer than the watcher takes to judge a card's content.
  const judged = () => act(() => new Promise<void>((done) => setTimeout(done, 500)));
  const marks = () => said.filter((text) => text.startsWith(MARK));

  it('nothing of a card that says it is offline, hidden view and all', async () => {
    page = mount(card(true));
    await judged();
    expect(document.querySelector('.rvp-unshown[data-why="offline"]')).not.toBeNull();
    expect(marks()).toEqual([]);
  });

  it('a card whose view threw with a connection', async () => {
    page = mount(card(false));
    await judged();
    expect(marks()).not.toEqual([]);
  });

  it('a card offers every download its view offered', async () => {
    const earlier = { ...file, id: 902, filename: 'before.log' } as Evidence;
    page = mount(card(false, earlier));
    await judged();
    const offered = [...document.querySelectorAll('.rvp-unshown a[download]')];
    expect(offered.map((a) => a.getAttribute('href'))).toEqual([
      '/api/evidence/901/file',
      '/api/evidence/902/file',
    ]);
  });

  it('nothing of a view that draws, nor of a card with no connection', async () => {
    page = mount(
      <>
        <ViewBoundary after={[file]}>
          <p>drawn</p>
        </ViewBoundary>
        <Unshown why="offline" />
      </>,
    );
    await settle();
    expect(said).toEqual([]);
  });
});
