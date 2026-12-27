// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DiagramStory } from './DiagramView.tsx';

const files = vi.hoisted(() => ({ text: '' }));
vi.mock('./TextViews.tsx', () => ({
  useEvidenceText: () => ({ status: 'ready', text: files.text }),
  TextState: () => null,
}));

const evidence = {
  id: 1,
  itemId: 'IDE-1',
  role: 'single',
  module: 'ediag',
  kind: 'diagram',
  filename: 'flujo.diagram.json',
  contentType: 'application/json',
} as Evidence;

const drawing = { format: 1, nodes: [{ id: 'a', label: 'Tu clave' }], edges: [] };

let page: Mounted;
beforeEach(() => setLanguage('es'));
afterEach(() => page.unmount());

describe('the story of a diagram on the phone item page', () => {
  it('has a way in under the file when the diagram has one', async () => {
    files.text = JSON.stringify({
      ...drawing,
      story: [{ id: '1', say: 'La escribes', nodes: ['a'] }],
    });
    page = mount(<DiagramStory evidence={evidence} />);
    await settle();

    expect(page.root.querySelector('button.dg-story')?.textContent).toContain('1');
  });

  it('says nothing of a diagram with no story', async () => {
    files.text = JSON.stringify(drawing);
    page = mount(<DiagramStory evidence={evidence} />);
    await settle();

    expect(page.root.querySelector('button')).toBeNull();
  });
});
