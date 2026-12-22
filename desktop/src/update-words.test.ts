// «What is new» tells every version between the one that runs and the new one, newest first: from
// each release before the update, from the files packed with the app after it.
import { describe, expect, it } from 'vitest';
import { fetchVersions, RELEASES_FEED } from './notes-fetch.ts';
import { type CenterOptions, UpdateCenter } from './update-state.ts';
import { type Read, readNotes } from './whats-new.ts';

const ok = (version: string): Read =>
  readNotes(
    JSON.stringify({
      version,
      date: '2026-12-20',
      en: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
      es: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
    }),
    version,
  );
const settle = () => new Promise((done) => setTimeout(done, 0));
const minor = (n: number) => `0.${n}.0`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => minor(from + i));

function center(over: Partial<CenterOptions> = {}) {
  return new UpdateCenter({
    current: '0.20.0',
    releasesUrl: 'https://example.test/releases',
    store: { read: () => ({}), write: () => {} },
    packed: (v) => ok(v),
    fetchNotes: async (v) => ok(v),
    onChange: () => {},
    ...over,
  });
}
const listed = (e?: { list: { version: string; notes?: unknown }[] }) =>
  e?.list.map((x) => `${x.version}${x.notes ? '' : ' missing'}`);

describe('before the update', () => {
  it('reads each version in between from its release, newest first, a missing one said', async () => {
    const c = center({
      fetchVersions: async () => ['0.23.0', '0.22.0', '0.21.0', '0.20.0', '0.19.0'],
      fetchNotes: async (v) => (v === '0.22.0' ? { ok: false, reason: 'answered 404' } : ok(v)),
    });
    c.set('ready', '0.23.0');
    await settle();
    const view = c.view();
    expect(view.notes).toMatchObject({ state: 'ok', notes: { version: '0.23.0' } });
    expect(listed(view.notesEarlier)).toEqual(['0.22.0 missing', '0.21.0']);
    expect(view.notesEarlier).not.toHaveProperty('more');
  });

  it('reads at most ten, the newest, and says there are more', async () => {
    const asked: string[] = [];
    const c = center({
      fetchVersions: async () => range(21, 35).reverse(),
      fetchNotes: async (v) => {
        asked.push(v);
        return ok(v);
      },
    });
    c.set('ready', '0.35.0');
    await settle();
    expect(asked).toHaveLength(10);
    expect(listed(c.view().notesEarlier)).toEqual(range(26, 34).reverse());
    expect(c.view().notesEarlier).toMatchObject({ more: true });
  });

  it('says when the versions in between could not be listed', async () => {
    const c = center({ fetchVersions: async () => undefined });
    c.set('ready', '0.23.0');
    await settle();
    expect(c.view().notesEarlier).toEqual({ list: [], unknown: true });
  });

  it('keeps nothing of the list of a version a newer one replaced', async () => {
    const c = center({ fetchVersions: async () => ['0.23.0', '0.22.0', '0.21.0'] });
    c.set('ready', '0.22.0');
    c.set('downloading', '0.23.0');
    await settle();
    expect(listed(c.view().notesEarlier)).toEqual(['0.22.0', '0.21.0']);
  });
});

describe('after the update', () => {
  it('reads every version since the one that ran from the files packed with the app', () => {
    const c = center({
      current: '0.24.0',
      store: { read: () => ({ ran: '0.20.0' }), write: () => {} },
      packedVersions: () => ['0.19.0', ...range(20, 25)],
    });
    expect(listed(c.view().nowEarlier)).toEqual(['0.23.0', '0.22.0', '0.21.0']);
    // Still there once the capsule has said it: the window opens from it.
    c.confirmed();
    expect(listed(c.view().nowEarlier)).toEqual(['0.23.0', '0.22.0', '0.21.0']);
  });

  it('says nothing of other versions when it was not updated', () => {
    const c = center({ packedVersions: () => range(10, 25) });
    expect(c.view().nowEarlier).toBeUndefined();
  });
});

describe('the list of released versions', () => {
  const feed = (body: string, status = 200) =>
    fetchVersions(async (url) => {
      expect(url).toBe(RELEASES_FEED);
      return new Response(body, { status });
    });

  it('is read from the releases feed, the tags that are versions', async () => {
    const link = (tag: string) =>
      `<entry><link rel="alternate" type="text/html" href="https://github.com/otea-dev/otea/releases/tag/${tag}"/></entry>`;
    expect(await feed(['v0.22.0', 'v0.21.0-rc.1', 'nightly', 'v0.21.0'].map(link).join(''))).toEqual(
      ['0.22.0', '0.21.0'],
    );
  });

  it('is unknown when the feed does not answer or names none', async () => {
    expect(await feed('', 500)).toBeUndefined();
    expect(await feed('<html>a captive portal</html>')).toBeUndefined();
    expect(await feed('x'.repeat(3_000_000))).toBeUndefined();
  });
});
