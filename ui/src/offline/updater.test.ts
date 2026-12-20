import { describe, expect, it, vi } from 'vitest';
import { createUpdater, mayReloadByItself } from './updater.ts';

// A worker as a page sees it, and the registration and container that hold it.
class Worker extends EventTarget {
  state = 'installing';
  sent: unknown[] = [];
  postMessage(message: unknown) {
    this.sent.push(message);
  }
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}
class Registration extends EventTarget {
  installing: Worker | null = null;
  waiting: Worker | null = null;
  looked = 0;
  // What a look finds: a worker that starts installing, one already waiting, or nothing new.
  finds: () => void = () => undefined;
  async update() {
    this.looked++;
    this.finds();
  }
}

function setup(store = memory(), controlled = true) {
  const registration = new Registration();
  const container = Object.assign(new EventTarget(), { controller: controlled ? {} : null });
  const reload = vi.fn();
  const updater = createUpdater({
    registration,
    container,
    reload,
    store,
    patienceMs: 50,
    takeoverMs: 50,
    now: () => 1_000_000,
  });
  return { registration, container, reload, updater, store };
}

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe('the person asks to update now', () => {
  it('takes the version that waits and reloads into it', async () => {
    const { registration, container, reload, updater } = setup();
    const worker = new Worker();
    worker.state = 'installed';
    registration.waiting = worker;
    worker.postMessage = (message) => {
      worker.sent.push(message);
      queueMicrotask(() => container.dispatchEvent(new Event('controllerchange')));
    };

    await updater.now();

    expect(worker.sent).toEqual([{ type: 'skip-waiting' }]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits for the version that is still downloading, then reloads into it', async () => {
    const { registration, container, reload, updater } = setup();
    const worker = new Worker();
    registration.finds = () => {
      registration.installing = worker;
      setTimeout(() => {
        worker.become('installed');
        // It takes over by itself when it is whole.
        worker.become('activated');
        container.dispatchEvent(new Event('controllerchange'));
      }, 5);
    };

    const done = updater.now();
    expect(updater.view().state).toBe('working');
    await done;

    expect(reload).toHaveBeenCalledTimes(1);
    expect(registration.looked).toBe(1);
  });

  it('reloads at once when a new version already took over and this page is the old one', async () => {
    const { container, reload, updater, registration } = setup();
    container.dispatchEvent(new Event('controllerchange'));

    await updater.now();

    expect(reload).toHaveBeenCalledTimes(1);
    expect(registration.looked).toBe(0);
  });

  it('says it did not work, and reloads nothing, when the download fails', async () => {
    const { registration, reload, updater } = setup();
    const worker = new Worker();
    registration.finds = () => {
      registration.installing = worker;
      setTimeout(() => worker.become('redundant'), 5);
    };

    await updater.now();

    expect(updater.view().state).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('says it did not work when no version comes in the time it waits', async () => {
    const { registration, reload, updater } = setup();
    registration.finds = () => {
      registration.installing = new Worker();
    };

    await updater.now();

    expect(updater.view().state).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  // The page is stale and no newer worker comes: the worker is already the server's (it took over, or
  // its change of control was missed after the page came back from the cache), so a reload is the update.
  it('reloads when the worker is already current and only the page is old', async () => {
    const { reload, updater, registration } = setup();

    await updater.now();

    expect(registration.looked).toBe(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(updater.view().state).not.toBe('failed');
  });

  it('never reloads past the cap: a page that stays old after reloading says it did not work', async () => {
    const store = memory();
    mayReloadByItself(store, 1_000_000);
    mayReloadByItself(store, 1_000_000);
    const { reload, updater } = setup(store);

    await updater.now();

    expect(reload).not.toHaveBeenCalled();
    expect(updater.view().state).toBe('failed');
  });

  // A reload into the same version, with nothing said, is no update.
  it('says so when a waiting version does not take over, instead of reloading into the same one', async () => {
    const { registration, reload, updater } = setup();
    const worker = new Worker();
    worker.state = 'installed';
    registration.waiting = worker;

    await updater.now();

    expect(worker.sent).toEqual([{ type: 'skip-waiting' }]);
    expect(updater.view().state).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('can be asked again after a failure', async () => {
    const { registration, reload, updater, container } = setup();
    const broken = new Worker();
    registration.finds = () => {
      registration.installing = broken;
      setTimeout(() => broken.become('redundant'), 5);
    };
    await updater.now();
    expect(updater.view().state).toBe('failed');
    registration.installing = null;
    registration.finds = () => undefined;
    const worker = new Worker();
    worker.state = 'installed';
    registration.waiting = worker;
    worker.postMessage = () =>
      queueMicrotask(() => container.dispatchEvent(new Event('controllerchange')));

    await updater.now();

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('the app finds out by itself that the server runs another version', () => {
  it('looks for the new version, a couple of times per version of the server, never a loop', () => {
    const { registration, updater } = setup();

    updater.chase('0.19.2');
    updater.chase('0.19.2');
    updater.chase('0.19.2');
    expect(registration.looked).toBe(2);

    updater.chase('0.20.0');
    expect(registration.looked).toBe(3);
  });

  it('remembers the tries across openings, so a version that never comes is not asked for for ever', () => {
    const store = memory();
    setup(store).updater.chase('0.19.2');
    setup(store).updater.chase('0.19.2');
    const third = setup(store);

    third.updater.chase('0.19.2');

    expect(third.registration.looked).toBe(0);
  });

  it('never reloads the page by itself', () => {
    const { reload, updater } = setup();
    updater.chase('0.19.2');
    expect(reload).not.toHaveBeenCalled();
  });
});

// The app stays in front while a new version downloads and takes over: the page is old and its worker
// is not. It says so quietly, and changes nothing until the person taps or the app goes hidden.
describe('a new version that is ready under a page that stays in front', () => {
  it('says it is ready when a version takes over under a page it did not start with', () => {
    const { container, updater, reload } = setup();
    const told = vi.fn();
    updater.subscribe(told);

    container.dispatchEvent(new Event('controllerchange'));

    expect(updater.view().state).toBe('ready');
    expect(told).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('says it too for a version that waits whole', () => {
    const { updater, reload } = setup();
    updater.ready();
    expect(updater.view().state).toBe('ready');
    expect(reload).not.toHaveBeenCalled();
  });

  it('says nothing of the first install, which changes nothing on screen', () => {
    const { container, updater } = setup(memory(), false);
    container.dispatchEvent(new Event('controllerchange'));
    expect(updater.view().state).toBe('idle');
  });

  it('does not take the place of an update the person asked for, and the tap reloads into it', async () => {
    const { container, updater, reload } = setup();
    container.dispatchEvent(new Event('controllerchange'));

    await updater.now();

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('reloading out of the person’s sight', () => {
  it('allows a couple of reloads, then none until a while has passed (versions that keep changing)', () => {
    const store = memory();
    expect(mayReloadByItself(store, 0)).toBe(true);
    expect(mayReloadByItself(store, 1_000)).toBe(true);
    expect(mayReloadByItself(store, 2_000)).toBe(false);
    expect(mayReloadByItself(store, 11 * 60_000)).toBe(true);
  });

  it('copes without storage', () => {
    expect(mayReloadByItself(undefined, 0)).toBe(true);
  });
});
