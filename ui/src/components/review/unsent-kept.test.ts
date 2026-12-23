// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';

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

describe('a second tab', () => {
  it('reads again what another keeps, so nothing sent there is sent again from here', async () => {
    const here = await load();
    here.changeDrafts('p1', 'CAM-3', (all) => all.set('a', { text: 'one' }));
    const otherKeeps = (drafts: unknown) => {
      localStorage.setItem('otea.review.drafts', JSON.stringify(drafts));
      window.dispatchEvent(new StorageEvent('storage', { key: 'otea.review.drafts' }));
    };

    // The other tab sends it, and types on another item.
    otherKeeps([['p1:CAM-4', [['b', { text: 'two' }]]]]);

    expect(here.unsentIn('p1', 'CAM-3').drafts).toBe(0);
    expect(here.unsentIn('p1', 'CAM-4').drafts).toBe(1);
  });
});

describe('words kept that the computer has since heard of', () => {
  it('are gone once taken, and a change to a note that went becomes words not sent', async () => {
    const unsent = await load();
    const change = (note: number, text: string) => ({ text, edit: { note, text: 'old' } });
    type Kept = { text: string; id?: string; edit?: object };
    unsent.changeDrafts<Kept>('p1', 'CAM-3', (all) => {
      all.set('edit:7', change(7, 'of a note that went'));
      all.set('edit:8', change(8, 'of a note still to go'));
      all.set('edit:q', {
        text: 'of a queued one',
        edit: { capture: { id: 'cap-q' }, text: 'old' },
      });
      all.set('sent', { id: 'cap-a', text: 'heard after all' });
      all.set('typed on', { id: 'cap-b', text: 'heard, and typed on since' });
    });
    const thread = [
      { note: 7, text: 'old' },
      { note: 8, text: 'old' },
      { note: 9, text: 'heard after all', client: 'cap-a' },
      { note: 10, text: 'heard', client: 'cap-b' },
    ] as unknown as ItemNote[];

    unsent.settleDrafts('p1', 'CAM-3', {
      thread,
      pending: (n) => n.note === 8,
      queued: () => false,
    });

    let read = new Map<string, unknown>();
    unsent.changeDrafts('p1', 'CAM-3', (all) => {
      read = new Map(all);
    });
    expect([...read.keys()]).toEqual(['edit:7', 'edit:8', 'edit:q', 'typed on']);
    expect(read.get('edit:7')).toEqual({ text: 'of a note that went' });
    expect(read.get('edit:8')).toEqual(change(8, 'of a note still to go'));
    expect(read.get('edit:q')).toEqual({ text: 'of a queued one' });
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
