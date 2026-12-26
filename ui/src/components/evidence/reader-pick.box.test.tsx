// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { DiagramDoc } from '../../../../src/core/diagram.ts';
import { targetOfAnchor } from '../review/diagram-notes.ts';
import { findPick, pickAt } from './reader-pick.ts';

const box = (id: string, title: string, details = '') =>
  `<div class="dl-box" data-id="${id}"><span class="dl-title">${title}</span>` +
  (details ? `<span class="dl-details"><span>${details}</span></span>` : '') +
  '</div>';

const drawing = (...boxes: string[]) => {
  const root = document.createElement('div');
  root.innerHTML = `<div class="dl-root">${boxes.join('')}</div>`;
  return root;
};

describe('a note on a box of a drawing', () => {
  it('keeps the id where two boxes have one title, and lights that one', () => {
    const root = drawing(box('read', 'DB', 'read'), box('write', 'DB', 'write'), box('q', 'Queue'));
    const second = root.querySelector('[data-id="write"] .dl-title') as HTMLElement;
    expect(pickAt(second)?.pick).toEqual({ node: 'write' });
    expect(findPick(root, { node: 'write' })?.dataset.id).toBe('write');
    const alone = root.querySelector('[data-id="q"] .dl-title') as HTMLElement;
    expect(pickAt(alone)?.pick).toEqual({ node: 'Queue' });
  });

  it('still finds a note that named a box by its title and subtitle run together', () => {
    const root = drawing(box('a', 'API', 'public'), box('db', 'Database', 'orders'));
    expect(findPick(root, { node: 'Database · orders' })?.dataset.id).toBe('db');
    expect(findPick(root, { node: 'Database orders' })?.dataset.id).toBe('db');
    const doc = {
      nodes: [{ id: 'db', label: 'Database', description: 'orders' }],
      edges: [],
    } as unknown as DiagramDoc;
    expect(targetOfAnchor({ t: 'node', node: 'Database · orders' }, [doc])).toEqual({ node: 'db' });
  });
});
