// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DiagramView } from './DiagramView.tsx';
import { findPick, pickAt } from './reader-pick.ts';

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../../src/core/diagram.ts', async (actual) => {
  const real = await actual<typeof import('../../../../src/core/diagram.ts')>();
  return {
    ...real,
    readDiagramDoc: (...args: Parameters<typeof real.readDiagramDoc>) => {
      reads.count += 1;
      return real.readDiagramDoc(...args);
    },
  };
});
vi.mock('../../motion/reduced.ts', () => ({ reduced: () => true }));

const evidence: Evidence = {
  id: 1,
  itemId: 'PRE-8',
  role: 'single',
  module: 'ediag',
  kind: 'file',
  filename: 'fair.diagram.json',
  contentType: 'application/json',
  size: 1,
  sha256: 'a',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
};

const file = JSON.stringify({
  format: 1,
  zones: [{ id: 'before', label: 'Before the fair' }],
  nodes: [
    { id: 'permit', label: 'City permit', zone: 'before', description: 'Ask 30 days ahead.' },
    { id: 'stalls', label: 'Stall sign-up', zone: 'before' },
  ],
  edges: [{ id: 'e1', from: 'permit', to: 'stalls', label: 'allows' }],
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

async function open(picking?: boolean) {
  vi.stubGlobal('fetch', async (url: string) => {
    const body = String(url).includes('diagram-layout')
      ? { positions: {}, paths: {} }
      : String(url).includes('diagram-looks')
        ? { looks: { boxes: {}, arrows: {} } }
        : undefined;
    return body ? new Response(JSON.stringify(body)) : new Response(file);
  });
  page = mount(<DiagramView evidence={[evidence]} picking={picking} />);
  await vi.waitFor(async () => {
    await settle();
    expect(page?.root.querySelector('.dl-box')).not.toBeNull();
  });
  return page.root;
}

describe('a diagram on an item’s page', () => {
  it('is drawn whole with the boxes of the reader, and a tap opens it', async () => {
    const root = await open();
    const still = root.querySelector('.dg-still') as HTMLElement;
    expect(still.querySelectorAll('.dl-box')).toHaveLength(2);
    expect(still.textContent).toContain('Ask 30 days ahead.');
    expect(still.querySelectorAll('g.dl-zone > rect')).toHaveLength(1);
    await act(async () => (still.querySelector('.dg-open') as HTMLElement).click());
    await vi.waitFor(async () => {
      await settle();
      expect(document.querySelector('.dg-stage-big .dl-box')).not.toBeNull();
    });
  });

  it('lets a box be picked for a note while one is being left', async () => {
    const root = await open(true);
    expect(root.querySelector('.dg-open')).toBeNull();
    const title = root.querySelector('.dl-box[data-id="permit"] .dl-title') as HTMLElement;
    expect(pickAt(title)?.pick).toEqual({ node: 'City permit' });
    expect(findPick(root, { node: 'City permit' })?.dataset.id).toBe('permit');
  });

  it('reads the file once, however often the page is drawn again', async () => {
    await open(true);
    const read = reads.count;
    await act(async () => page?.render(<DiagramView evidence={[evidence]} picking={true} />));
    await act(async () => page?.render(<DiagramView evidence={[evidence]} picking={false} />));
    expect(reads.count).toBe(read);
  });
});
