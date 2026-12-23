// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAILED_VIEW,
  MARK,
  reportFailedViews,
} from '../../../../scripts/toast-check/failed-views.mjs';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { PageBoundary } from '../PageBoundary.tsx';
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
