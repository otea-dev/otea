import { describe, expect, it } from 'vitest';
import { COPY } from './copy.ts';
import {
  cliError,
  followedBase,
  oneAtATime,
  otherServerQuestion,
  startOnFreePort,
  startWhereItWas,
} from './server.ts';

describe('the question before ending another server', () => {
  it.each(['0.9.2', '99.0.0', undefined])('keeps it unless the person says otherwise (%s)', (v) => {
    const question = otherServerQuestion(COPY.en, v, false);

    expect(question.defaultId).toBe(question.cancelId);
    expect(question.buttons[question.defaultId]).toBe(COPY.en.cancel);
  });

  it('says of one started with serve start that the app does not leave it running', () => {
    expect(otherServerQuestion(COPY.en, '99.0.0', true).detail).toContain('otea serve start');
    expect(otherServerQuestion(COPY.en, '99.0.0', false).detail).not.toContain('serve start');
  });

  it('is put once while it waits for its answer', async () => {
    let put = 0;
    let answer = (_: boolean) => {};
    const ask = oneAtATime(() => {
      put++;
      return new Promise<boolean>((resolve) => {
        answer = resolve;
      });
    });

    const both = Promise.all([ask(), ask()]);
    answer(false);

    expect(await both).toEqual([false, false]);
    expect(put).toBe(1);
  });
});

describe('the port of the server replaced', () => {
  const served = (port: number) => ({ url: `http://127.0.0.1:${port}/` });

  it('is taken again, with nothing to say', async () => {
    const moved: number[][] = [];
    const started = await startWhereItWas(
      async (port) => served(port),
      5000,
      async () => served(4400),
      (from, to) => moved.push([from, to]),
    );

    expect(started).toEqual(served(5000));
    expect(moved).toEqual([]);
  });

  it('is left to the program that has it, and the person is told', async () => {
    const moved: number[][] = [];
    const started = await startWhereItWas(
      async (port) => {
        throw new Error(`Port ${port} is already in use; pass --port <n>`);
      },
      5000,
      async () => served(4401),
      (from, to) => moved.push([from, to]),
    );

    expect(started).toEqual(served(4401));
    expect(moved).toEqual([[5000, 4401]]);
  });
});

describe('followedBase', () => {
  const watched = 'http://127.0.0.1:4400/p/alpha-aaaaaa';

  it('follows the window to another project of the same server', () => {
    expect(followedBase(watched, 'http://127.0.0.1:4400/p/beta-bbbbbb/#/')).toBe(
      'http://127.0.0.1:4400/p/beta-bbbbbb',
    );
  });

  it('stays on a move within the same project, and never follows another site', () => {
    expect(followedBase(watched, 'http://127.0.0.1:4400/p/alpha-aaaaaa/#/i/T-1')).toBeUndefined();
    expect(followedBase(watched, 'https://example.com/p/beta-bbbbbb/')).toBeUndefined();
    expect(followedBase(watched, 'http://127.0.0.1:4400/pair')).toBeUndefined();
  });
});

describe('cliError', () => {
  it('keeps the code and the details of the CLI’s JSON error', () => {
    const error = cliError(
      JSON.stringify({
        error: {
          code: 'already_exists',
          message: 'The Otea project at /p already covers /p/api',
          details: { kind: 'covered', root: '/p/api', covering: '/p' },
        },
      }),
      'fallback',
    );
    expect(error.message).toBe('The Otea project at /p already covers /p/api');
    expect(error).toMatchObject({
      code: 'already_exists',
      details: { kind: 'covered', root: '/p/api', covering: '/p' },
    });
  });

  it('is the text itself when it is not JSON, and the fallback when there is none', () => {
    expect(cliError('boom\n', 'fallback').message).toBe('boom');
    expect(cliError('', 'fallback').message).toBe('fallback');
  });
});

const inUse = (port: number) =>
  new Error(`Port ${port} is already in use; stop the other process or pass --port <n>`);

describe('startOnFreePort', () => {
  it('starts on the default port when it is free', async () => {
    const tried: (number | undefined)[] = [];
    const started = await startOnFreePort(async (port) => {
      tried.push(port);
      return `on ${port ?? 'default'}`;
    });

    expect(started).toBe('on default');
    expect(tried).toEqual([undefined]);
  });

  it('moves to the next free port when another project already serves on the default', async () => {
    const tried: (number | undefined)[] = [];
    const started = await startOnFreePort(async (port) => {
      tried.push(port);
      if (port === undefined || port < 4402) throw inUse(port ?? 4400);
      return `on ${port}`;
    });

    expect(started).toBe('on 4402');
    expect(tried).toEqual([undefined, 4401, 4402]);
  });

  it('lets the system pick a port once the nearby ones are all taken', async () => {
    const tried: (number | undefined)[] = [];
    const started = await startOnFreePort(async (port) => {
      tried.push(port);
      if (port !== 0) throw inUse(port ?? 4400);
      return 'on a free port';
    });

    expect(started).toBe('on a free port');
    expect(tried.at(-1)).toBe(0);
    expect(tried).toHaveLength(11);
  });

  it('keeps a port asked for on the command line, and says when it is taken', async () => {
    await expect(
      startOnFreePort(async (port) => {
        throw inUse(port ?? 4400);
      }, 4555),
    ).rejects.toThrow('Port 4555 is already in use');
  });

  it('never retries a failure that is not a taken port', async () => {
    const tried: (number | undefined)[] = [];
    await expect(
      startOnFreePort(async (port) => {
        tried.push(port);
        throw new Error('Not a git repository');
      }),
    ).rejects.toThrow('Not a git repository');
    expect(tried).toEqual([undefined]);
  });
});
