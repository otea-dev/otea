// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

// A question typed and not sent is still there after the page is loaded again, and a page that
// holds words not sent is one that knows it.

const load = async () => {
  vi.resetModules();
  return await import('./unsent.ts');
};

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('a question not sent', () => {
  it('is kept through a reload, in its place', async () => {
    const before = await load();
    before.changeDrafts('p1', 'CAM-3', (all) => {
      all.set('ask:a.diagram.json:{"t":"node","node":"db"}', { text: 'why here?', ask: true });
    });

    const after = await load();

    expect(after.unsentIn('p1', 'CAM-3').questions).toBe(1);
    expect(after.unsentIn('p1', 'CAM-4').questions).toBeUndefined();

    after.changeDrafts('p1', 'CAM-3', (all) => all.clear());
    expect((await load()).unsentIn('p1', 'CAM-3').questions).toBeUndefined();
  });
});

describe('a note typed and not saved', () => {
  const draft = {
    text: 'say what it shows meanwhile',
    id: 'capture-1',
    target: 'k:11:node',
    item: { key: 'k', title: 'orders.diagram.json', round: 2, priorRound: 1 },
    evidence: { id: 11, filename: 'orders.diagram.json' },
    anchor: { t: 'node', node: 'db' },
    wrote: 'todo:1',
  };

  it('is kept through a reload, with what it takes to send it, until it is put away', async () => {
    (await load()).changeDrafts('p1', 'CAM-3', (all) => all.set(draft.target, draft));

    const after = await load();
    expect(after.unsentIn('p1', 'CAM-3').drafts).toBe(1);
    // Its own item and project, and no other.
    expect(after.unsentIn('p1', 'CAM-4').drafts).toBe(0);
    expect(after.unsentIn('p2', 'CAM-3').drafts).toBe(0);
    let read: unknown;
    after.changeDrafts('p1', 'CAM-3', (all) => {
      read = all.get(draft.target);
      all.delete(draft.target);
    });
    expect(read).toMatchObject(draft);

    expect((await load()).unsentIn('p1', 'CAM-3').drafts).toBe(0);
  });

  it('is not kept on the device with no project to keep it under', async () => {
    (await load()).changeDrafts(undefined, 'CAM-3', (all) => all.set(draft.target, draft));

    expect((await load()).unsentIn(undefined, 'CAM-3').drafts).toBe(0);
  });
});

describe('a page that holds words a reload would lose', () => {
  it('knows them from a box with words in it, and not from what is kept on the device', async () => {
    const unsent = await load();
    expect(unsent.holdsWords()).toBe(false);

    document.body.innerHTML = '<textarea></textarea>';
    expect(unsent.holdsWords()).toBe(false);
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.value = 'half';
    expect(unsent.holdsWords()).toBe(true);

    // The same words kept, in a review's drafts or by another box of the page: nothing to lose.
    unsent.changeDrafts('p1', 'CAM-3', (all) => all.set('a', { text: 'half', ask: true }));
    expect(unsent.holdsWords()).toBe(false);
    field.value = 'a message';
    localStorage.setItem('otea.talk.p1', 'a message');
    expect(unsent.holdsWords()).toBe(false);
  });

  it('holds them where the device takes nothing', async () => {
    const unsent = await load();
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    unsent.changeDrafts('p1', 'CAM-3', (all) => all.set('a', { text: 'half a note' }));

    expect(full).toHaveBeenCalled();
    expect(unsent.holdsWords()).toBe(true);
    full.mockRestore();
  });
});
