import { describe, expect, it } from 'vitest';
import {
  cancelWhenOutOfSight,
  NOTICE_MS,
  restartWithNotice,
  stillWanted,
} from './update-restart.ts';

// Waiting for the terminal's npm takes up to half a minute: the tap's moment is over by then.
describe('stillWanted', () => {
  const decide = async (o: { waited: boolean; wentOutOfSight: boolean; page: boolean }) => {
    let asked = 0;
    const go = await stillWanted({
      waited: o.waited,
      wentOutOfSight: () => o.wentOutOfSight,
      ask: async () => {
        asked++;
        return o.page;
      },
    });
    return { go, asked };
  };

  it('restarts at once when there was nothing to wait for', async () => {
    expect(await decide({ waited: false, wentOutOfSight: false, page: false })).toEqual({
      go: true,
      asked: 0,
    });
  });

  it('stops when the window went out of sight during the wait', async () => {
    expect(await decide({ waited: true, wentOutOfSight: true, page: true })).toEqual({
      go: false,
      asked: 0,
    });
  });

  it('asks the page again after a wait, and takes its answer', async () => {
    for (const page of [true, false])
      expect(await decide({ waited: true, wentOutOfSight: false, page })).toEqual({
        go: page,
        asked: 1,
      });
  });
});

// Hidden, minimized or closed to the tray, a restart still waiting for its download would take the
// person by surprise.
describe('cancelWhenOutOfSight', () => {
  it('cancels the restart when the window is hidden or minimized', () => {
    const on = new Map<string, () => void>();
    let cancelled = 0;
    cancelWhenOutOfSight({ on: (event: string, run: () => void) => on.set(event, run) }, () => {
      cancelled++;
    });
    on.get('hide')?.();
    on.get('minimize')?.();
    expect(cancelled).toBe(2);
  });
});

const parts = (over: Partial<Parameters<typeof restartWithNotice>[0]> = {}) => {
  const calls: string[] = [];
  return {
    calls,
    o: {
      show: () => {
        calls.push('show');
      },
      sleep: async (ms: number) => {
        calls.push(`sleep ${ms}`);
      },
      install: () => {
        calls.push('install');
      },
      recover: () => {
        calls.push('recover');
      },
      ...over,
    },
  };
};

describe('restartWithNotice', () => {
  it('shows the notice, lets it be read, and only then installs', async () => {
    const { calls, o } = parts();
    await restartWithNotice(o);
    expect(calls).toEqual(['show', `sleep ${NOTICE_MS}`, 'install']);
  });

  it('has noted what the installer will end before it runs, and never waits on that for ever', async () => {
    const noted = parts();
    await restartWithNotice({
      ...noted.o,
      // Slower than the notice.
      before: async () => {
        await new Promise((done) => setTimeout(done, 5));
        noted.calls.push('noted');
      },
      sleep: (ms) => (ms === NOTICE_MS ? Promise.resolve() : new Promise(() => {})),
    });
    expect(noted.calls.filter((c) => c === 'noted' || c === 'install')).toEqual([
      'noted',
      'install',
    ]);
    for (const before of [
      () => new Promise<void>(() => {}),
      () => Promise.reject(new Error('no list')),
    ]) {
      const { calls, o } = parts();
      await restartWithNotice({ ...o, before });
      expect(calls.at(-1)).toBe('install');
    }
  });

  it('installs even when the notice cannot be drawn', async () => {
    const { calls, o } = parts({
      show: () => {
        throw new Error('no window');
      },
    });
    await restartWithNotice(o);
    expect(calls).toEqual(['install']);
  });

  it('takes the notice down and gives the app back when the installer cannot be handed over', async () => {
    const { calls, o } = parts({
      install: () => {
        throw new Error('no installer');
      },
    });
    await restartWithNotice(o);
    expect(calls).toEqual(['show', `sleep ${NOTICE_MS}`, 'recover']);
  });
});
