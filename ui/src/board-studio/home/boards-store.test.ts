import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_LIMIT_MS, STALL_MS } from '../../hooks.ts';
import { boardOfCollection, boardsState, loadBoards, resetBoards } from './boards-store.ts';

// The boards are read once per version of the project, whoever asks; a first failure says why.

const summary = (name: string, collection: string | null) =>
  ({ id: `b${name}`, name, collection }) as never;

function respond(...answers: Array<() => Response>) {
  const fetch = vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next();
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const ok = (boards: unknown[]) => () => new Response(JSON.stringify({ boards }), { status: 200 });
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  resetBoards();
  vi.unstubAllGlobals();
});

describe('the boards store', () => {
  it('reads the boards once for each version of the project', async () => {
    const fetch = respond(ok([summary('Recursos', 'Recursos')]), ok([]));
    loadBoards(1);
    loadBoards(1);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    loadBoards(2);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [] });
  });

  it('reads them again when asked, even for the same version', async () => {
    const fetch = respond(ok([]), ok([]));
    loadBoards(1);
    await flush();
    loadBoards(1, true);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('tries again after a failure', async () => {
    const fetch = respond(
      () => new Response(JSON.stringify({ error: { message: 'down' } }), { status: 500 }),
      ok([]),
    );
    loadBoards(1);
    await flush();
    expect(boardsState()).toEqual({ status: 'failed', message: 'down' });
    loadBoards(1);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(boardsState()).toMatchObject({ status: 'ready' });
  });

  it('keeps up with a project that changes faster than it answers', async () => {
    const waiting: ((boards: unknown[]) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((answer) => {
          waiting.push((boards) => answer(new Response(JSON.stringify({ boards }))));
        }),
    );
    loadBoards(1);
    loadBoards(2);
    loadBoards(3);
    expect(waiting).toHaveLength(1);

    waiting[0]?.([summary('Recursos', 'Recursos')]);
    await flush();
    // What answered is shown, and what changed meanwhile is read once.
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [{ name: 'Recursos' }] });
    expect(waiting).toHaveLength(2);
    waiting[1]?.([]);
    await flush();
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [] });
    expect(waiting).toHaveLength(2);
  });

  // Each read waits until it is answered, and one given up fails as fetch does.
  function held() {
    const waiting: ((boards: unknown[]) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((answer, fail) => {
          init?.signal?.addEventListener('abort', () =>
            fail(new DOMException('aborted', 'AbortError')),
          );
          waiting.push((boards) => answer(new Response(JSON.stringify({ boards }))));
        }),
    );
    return waiting;
  }

  it('shows what answers when every read takes longer than the changes come', async () => {
    vi.useFakeTimers();
    const waiting = held();
    loadBoards(1);
    await vi.advanceTimersByTimeAsync(STALL_MS + 1);
    loadBoards(2);
    expect(waiting).toHaveLength(2);

    waiting[0]?.([summary('Recursos', 'Recursos')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [{ name: 'Recursos' }] });
    waiting[1]?.([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [] });
    vi.useRealTimers();
  });

  it('gives up a read that never answers and reads what changed meanwhile', async () => {
    vi.useFakeTimers();
    const waiting = held();
    loadBoards(1);
    loadBoards(2);
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS + 1);
    expect(waiting).toHaveLength(2);

    waiting[1]?.([summary('Recursos', 'Recursos')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(boardsState()).toMatchObject({ status: 'ready', boards: [{ name: 'Recursos' }] });
    vi.useRealTimers();
  });

  it('finds the board a collection is the published form of', () => {
    const boards = [summary('Recursos', 'Recursos'), summary('Notas', null)];
    expect(boardOfCollection(boards, 'Recursos')).toMatchObject({ name: 'Recursos' });
    expect(boardOfCollection(boards, 'Notas')).toBeUndefined();
  });
});
