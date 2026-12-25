import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { inertPort, type SyncPort, TerminalSync } from './terminal-sync.ts';
import { createUpdateDesk } from './update-desk.ts';
import { type Memory, UpdateCenter, type UpdateView } from './update-state.ts';
import { type Read, readNotes } from './whats-new.ts';

const text = (version: string) =>
  JSON.stringify({
    version,
    date: '2026-12-20',
    en: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
    es: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
  });
const ok = (version: string): Read => readNotes(text(version), version);
const settle = () => new Promise((done) => setTimeout(done, 0));

function rig(
  o: {
    memory?: Memory;
    current?: string;
    notes?: (v: string) => Promise<Read>;
    // Files an older app left in the user data folder.
    earlier?: boolean;
  } = {},
) {
  const disk = { memory: o.memory ?? {} };
  const views: UpdateView[] = [];
  const center = new UpdateCenter({
    current: o.current ?? '0.11.0',
    releasesUrl: 'https://example.test/releases',
    store: {
      read: () => disk.memory,
      write: (m) => {
        disk.memory = m;
      },
    },
    earlierApp: () => o.earlier === true,
    packed: (v) => (v === '0.11.0' || v === '0.12.0' ? ok(v) : undefined),
    fetchNotes: o.notes ?? (async (v) => ok(v)),
    onChange: (view) => views.push(view),
  });
  return { center, disk, views };
}

describe('how a look for a new version went', () => {
  it('says nothing of any look until one was made, and offers none where nothing can look', () => {
    const { center } = rig();
    expect(center.view()).not.toHaveProperty('checkedAt');
    expect(center.view()).not.toHaveProperty('look');
    center.canLook(true);
    expect(center.view()).toMatchObject({ look: true });
  });

  it('keeps the time of the last look that answered, and that one is looking meanwhile', () => {
    const { center } = rig();
    center.looking();
    expect(center.view()).toMatchObject({ looking: true });
    center.answered(1_700_000_000_000);
    expect(center.view()).toMatchObject({ checkedAt: 1_700_000_000_000 });
    expect(center.view()).not.toHaveProperty('looking');
  });

  // «The latest version» is only ever said of a look that answered: a failure is its own word, and
  // the time kept is the last that did answer.
  it('says a look failed, keeps the earlier answer, and clears it when one answers', () => {
    const { center } = rig();
    center.answered(10);
    center.looking();
    center.failedLook();
    expect(center.view()).toMatchObject({ lookFailed: true, checkedAt: 10 });
    expect(center.view()).not.toHaveProperty('looking');
    center.answered(20);
    expect(center.view()).toMatchObject({ checkedAt: 20 });
    expect(center.view()).not.toHaveProperty('lookFailed');
  });
});

describe('the states of an update', () => {
  it('is «ready» only once the download is done: every step before says so', () => {
    const { center, views } = rig();
    center.set('checking');
    center.set('available', '0.12.0');
    center.set('downloading', '0.12.0');
    expect(views.map((v) => v.phase)).toEqual(['checking', 'available', 'downloading']);
    // A capsule for a version that is not ready is refused: it cannot be told.
    center.told('0.12.0');
    expect(center.view().told).toBe(false);
    center.set('ready', '0.12.0');
    center.told('0.12.0');
    expect(center.view()).toMatchObject({ phase: 'ready', next: '0.12.0', told: true });
  });

  it('says how far a download is only while it downloads, and forgets it with the next step', () => {
    const { center } = rig();
    center.progress(10);
    expect(center.view().percent).toBeUndefined();
    center.set('downloading', '0.12.0');
    center.progress(42);
    expect(center.view()).toMatchObject({ phase: 'downloading', percent: 42 });
    center.set('failed', '0.12.0');
    expect(center.view().percent).toBeUndefined();
    center.set('downloading', '0.12.0');
    expect(center.view().percent).toBeUndefined();
  });

  it('keeps a Mac that cannot apply it as «link», and a failure as «failed»', () => {
    const a = rig();
    a.center.set('link', '0.12.0');
    expect(a.center.view().phase).toBe('link');
    a.center.told('0.12.0');
    expect(a.center.view().told).toBe(true);
    const b = rig();
    b.center.set('failed');
    expect(b.center.view()).toMatchObject({ phase: 'failed', told: false });
    b.center.told('0.12.0');
    expect(b.disk.memory.told).toBeUndefined();
  });

  it('tells a version once: kept across a restart, and never for another version', () => {
    const first = rig();
    first.center.set('ready', '0.12.0');
    first.center.told('0.12.0');
    first.center.told('0.12.0');
    // The app starts again: the same version is found ready, and it is already told.
    const second = rig({ memory: first.disk.memory });
    second.center.set('ready', '0.12.0');
    expect(second.center.view().told).toBe(true);
    // A newer one is a new thing to tell.
    second.center.set('ready', '0.12.1');
    expect(second.center.view().told).toBe(false);
    second.center.told('0.12.0');
    expect(second.center.view().told).toBe(false);
  });

  it('reads the words of the new version from its release, and says when they are not there', async () => {
    const good = rig();
    good.center.set('available', '0.12.0');
    expect(good.center.view().notes).toEqual({ state: 'loading' });
    await settle();
    expect(good.center.view().notes).toMatchObject({ state: 'ok' });
    for (const notes of [
      async () => ({ ok: false, reason: 'answered 404' }) as Read,
      async () => ok('0.9.9'),
      async () => {
        throw new Error('network');
      },
    ]) {
      const bad = rig({ notes });
      bad.center.set('ready', '0.12.0');
      await settle();
      expect(bad.center.view().notes).toEqual({ state: 'missing' });
    }
  });

  it('says the app was updated until it has said so, even after another restart', () => {
    const memory: Memory = { ran: '0.10.0' };
    const first = rig({ memory });
    expect(first.center.view().updated).toEqual({ from: '0.10.0' });
    expect(first.center.view().now).toMatchObject({ state: 'ok' });
    // Started again before it said it: still to say.
    const again = rig({ memory: first.disk.memory });
    expect(again.center.view().updated).toEqual({ from: '0.10.0' });
    again.center.confirmed();
    expect(again.center.view().updated).toBeUndefined();
    expect(rig({ memory: again.disk.memory }).center.view().updated).toBeUndefined();
  });

  it('says nothing was updated on a first run or the same version', () => {
    expect(rig().center.view().updated).toBeUndefined();
    expect(rig({ memory: { ran: '0.11.0' } }).center.view().updated).toBeUndefined();
  });

  it('says nothing of a downgrade: only a version older than this one counts as the earlier', () => {
    const back = rig({ memory: { ran: '0.12.0' }, current: '0.11.0' });
    expect(back.center.view().updated).toBeUndefined();
    // The version that runs is remembered, so going forward again is an update from it.
    expect(back.disk.memory.ran).toBe('0.11.0');
    expect(rig({ memory: { ran: '0.11.0' }, current: '0.12.0' }).center.view().updated).toEqual({
      from: '0.11.0',
    });
  });

  // 0.11.0 wrote no update.json, so an app updated from it has no memory of what ran. The files an
  // older app left in the user data folder prove an earlier one did, though not which: the window
  // then says it was updated and never names a version it does not know.
  it('says an app updated from one that kept no memory was updated, without naming the earlier', () => {
    const first = rig({ earlier: true, current: '0.12.0' });
    expect(first.center.view().updated).toEqual({});
    expect(first.center.view().updated).not.toHaveProperty('from');
    // Still to say after another restart, gone once it has said so.
    const again = rig({ earlier: true, current: '0.12.0', memory: first.disk.memory });
    expect(again.center.view().updated).toEqual({});
    again.center.confirmed();
    expect(
      rig({ earlier: true, current: '0.12.0', memory: again.disk.memory }).center.view().updated,
    ).toBeUndefined();
    // A fresh install has left no file of an earlier app: nothing to say, then or later.
    const fresh = rig({ earlier: false, current: '0.12.0' });
    expect(fresh.center.view().updated).toBeUndefined();
    expect(fresh.disk.memory.ran).toBe('0.12.0');
  });

  it('asks again for the words of a version that were missing when it is seen again', async () => {
    let answers = 0;
    const run = rig({
      notes: async (v) => (++answers === 1 ? { ok: false, reason: 'answered 404' } : ok(v)),
    });
    run.center.set('ready', '0.12.0');
    await settle();
    expect(run.center.view().notes).toEqual({ state: 'missing' });
    run.center.set('ready', '0.12.0');
    await settle();
    expect(run.center.view().notes).toMatchObject({ state: 'ok' });
    // Words that are there are not asked for again.
    run.center.set('ready', '0.12.0');
    await settle();
    expect(answers).toBe(2);
  });

  it('reads a damaged memory as none', async () => {
    const { readMemory } = await import('./update-state.ts');
    expect(readMemory({ told: 12, ran: '<b>', confirmed: ['0.1.0'] })).toEqual({});
    expect(readMemory('x')).toEqual({});
  });
});

// A terminal that is no npm package: the sync has nothing to do.
const inert = (): SyncPort => inertPort('0.11.0');

describe('what the page may ask main to do', () => {
  // Its memory goes to a folder of its own, never to the working one.
  const userData = mkdtempSync(join(tmpdir(), 'otea-update-desk-'));
  afterAll(() => rmSync(userData, { recursive: true, force: true, maxRetries: 10 }));
  const desk = (phase: 'ready' | 'link') => {
    const calls: string[] = [];
    const made = createUpdateDesk({
      current: '0.11.0',
      releasesUrl: 'https://example.test/releases',
      userData,
      words: '.',
      fetch: async () => new Response(''),
      send: () => {},
      openExternal: (url) => calls.push(`open ${url}`),
      restart: () => calls.push('restart'),
      terminal: async () => '0.10.0',
      sync: new TerminalSync(inert()),
      notesOf: async (v) => ok(v),
    });
    made.center.set(phase, '0.12.0');
    return { made, calls };
  };

  // The person's look goes to the one updater (updates.ts) and nowhere else; with none (a development
  // run) it does nothing and offers nothing.
  it('looks through the updater it was given, and offers a look only then', async () => {
    const { made } = desk('link');
    expect(made.updateView()).not.toHaveProperty('look');
    await made.updateLook();
    expect(made.updateView()).not.toHaveProperty('look');

    const asked: string[] = [];
    made.attachLook(async () => void asked.push('look'));
    expect(made.updateView()).toMatchObject({ look: true });
    const view = await made.updateLook();
    expect(asked).toEqual(['look']);
    expect(view).toMatchObject({ look: true, phase: 'link' });
  });

  it('restarts only an update that is downloaded', () => {
    const link = desk('link');
    link.made.updateRestart();
    expect(link.calls).toEqual([]);
    const ready = desk('ready');
    ready.made.updateRestart();
    expect(ready.calls).toEqual(['restart']);
  });

  it('carries how the terminal stands in the view the window reads, and says each change', async () => {
    const views: UpdateView[] = [];
    const sync = new TerminalSync({
      ...inert(),
      inspect: () => ({ kind: 'npm', version: '0.10.0', prefix: '/p', writable: true }),
      npm: () => ({ node: '/n', cli: '/c' }),
      asked: async () => '0.11.0',
    });
    const made = createUpdateDesk({
      current: '0.11.0',
      releasesUrl: 'https://example.test/releases',
      userData,
      words: '.',
      fetch: async () => new Response(''),
      send: (view) => views.push(view),
      openExternal: () => {},
      restart: () => {},
      terminal: async () => '0.11.0',
      sync,
      notesOf: async (v) => ok(v),
    });
    expect(made.updateView().terminal).toMatchObject({ state: 'idle' });
    await sync.run('start');
    expect(made.updateView().terminal).toMatchObject({ state: 'done', version: '0.11.0' });
    expect(views.map((v) => v.terminal.state)).toEqual(['updating', 'done']);
  });

  it('says at once that the restart is finishing something first, and no longer when it is over', () => {
    const { made } = desk('ready');
    expect(made.updateView().restarting).toBeUndefined();
    made.center.setWaiting(true);
    expect(made.updateView().restarting).toBe('waiting');
    made.center.setWaiting(false);
    expect(made.updateView().restarting).toBeUndefined();
  });

  // The newer one is downloaded: the page, which knows what the person is doing, says whether to
  // restart. No page, no restart.
  it('asks the page before the automatic restart, and takes no answer as a no', async () => {
    const { made } = desk('ready');
    const asked = made.confirmRestart(1_000);
    expect(made.updateView().restarting).toBe('confirm');
    made.updateAnswerRestart(true);
    expect(await asked).toBe(true);
    // Answered, the question is over: the window does not go on saying it.
    expect(made.updateView().restarting).toBeUndefined();
    const refused = made.confirmRestart(1_000);
    made.updateAnswerRestart(false);
    expect(await refused).toBe(false);
    expect(await made.confirmRestart(10)).toBe(false);
  });

  it('opens the release of the new version, an address main builds', () => {
    const { made, calls } = desk('link');
    made.updateOpenRelease();
    expect(calls).toEqual(['open https://github.com/otea-dev/otea/releases/tag/v0.12.0']);
  });
});
