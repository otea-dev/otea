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

describe('a page that holds words not sent', () => {
  it('knows it from the review’s drafts and from a box with words in it', async () => {
    const unsent = await load();
    expect(unsent.holdsWords()).toBe(false);

    document.body.innerHTML = '<textarea></textarea>';
    expect(unsent.holdsWords()).toBe(false);
    (document.querySelector('textarea') as HTMLTextAreaElement).value = 'half';
    expect(unsent.holdsWords()).toBe(true);

    document.body.innerHTML = '';
    unsent.changeDrafts('p1', 'CAM-3', (all) => all.set('a', { text: 'half a note' }));
    expect(unsent.holdsWords()).toBe(true);
  });
});
