import { useEffect, useSyncExternalStore } from 'react';
import type { BoardDefinition } from '../../../../src/core/board/model.ts';
import { READ_LIMIT_MS, STALL_MS } from '../../hooks.ts';
import { unreachable } from '../../remote.ts';
import { type BoardSummary, fetchBoards } from '../api.ts';

// The project's boards (GET /api/boards), shared by Studio's home, the rail, a board's page and
// an item's sheet: one request per change of the project, whoever asks. A refresh that fails while
// a list is shown keeps it; a first load that fails says why, and reload() tries again.

export type BoardsState =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'ready'; boards: BoardSummary[] };

let state: BoardsState = { status: 'loading' };
let loadedFor = Number.NEGATIVE_INFINITY;
let asked = Number.NEGATIVE_INFINITY;
// The reads as numbered when asked, and the one whose answer is shown.
let seq = 0;
let shown = 0;
// When the latest read was asked, 0 once it ended, and the latest version asked for meanwhile.
let flying = 0;
let wanted = Number.NEGATIVE_INFINITY;
const listeners = new Set<() => void>();

function set(next: BoardsState) {
  state = next;
  for (const fn of listeners) fn();
}

// The latest read ended: what changed meanwhile is read now.
function landedRead() {
  const next = wanted;
  flying = 0;
  wanted = Number.NEGATIVE_INFINITY;
  if (next > loadedFor) loadBoards(next);
}

// Reads the boards again for this version of the project, unless it was read for it already. One
// read at a time; one that takes STALL_MS holds the next back no longer, one that takes
// READ_LIMIT_MS is given up, and any answer newer than the one shown is shown.
export function loadBoards(version: number, force = false): void {
  if (!force) {
    if (loadedFor >= version || asked >= version) return;
    if (flying !== 0 && Date.now() - flying < STALL_MS) {
      wanted = Math.max(wanted, version);
      return;
    }
  }
  asked = Math.max(asked, version);
  flying = Date.now();
  const mine = ++seq;
  const abort = new AbortController();
  const limit = setTimeout(() => abort.abort(), READ_LIMIT_MS);
  if (force && state.status === 'failed') set({ status: 'loading' });
  fetchBoards(abort.signal).then(
    (boards) => {
      clearTimeout(limit);
      if (mine <= shown) return;
      shown = mine;
      loadedFor = Math.max(loadedFor, version);
      set({ status: 'ready', boards });
      if (mine === seq) landedRead();
    },
    (error: unknown) => {
      clearTimeout(limit);
      if (mine !== seq) return;
      asked = loadedFor;
      if (state.status !== 'ready') {
        const said = error instanceof Error ? error.message : String(error);
        set({ status: 'failed', message: abort.signal.aborted ? unreachable() : said });
      }
      landedRead();
    },
  );
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// The boards, read again on each new version of the project (the change feed).
export function useBoards(version: number): BoardsState {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  useEffect(() => loadBoards(version), [version]);
  return current;
}

export const boardsOf = (s: BoardsState): BoardSummary[] => (s.status === 'ready' ? s.boards : []);

// The board a collection is the published form of.
export function boardOfCollection(
  boards: readonly BoardSummary[],
  collection: string,
): BoardSummary | undefined {
  return boards.find((b) => b.collection === collection);
}

// Whether a collection is a published board, as the store knows now (Te toca and Triaje read a
// step being done on your turn as your own step there).
export function onPublishedBoard(collection: string): boolean {
  return (
    state.status === 'ready' &&
    state.boards.some((b) => b.collection === collection && b.liveVersion !== null)
  );
}

// What an agent's draft handed in on a Pedido is, as the store knows it now: a board nobody has
// published, or a change to one in use. Null for a Pedido nothing was handed in on (the draft still
// waits for the agent). Te toca's row and the assistant's card say it on the phone, which opens
// the board's review from the request (board-review/).
export function boardDraftKind(item: string): 'new' | 'change' | null {
  if (state.status !== 'ready') return null;
  const board = state.boards.find((b) => b.requestItem === item && b.status !== 'waiting');
  if (!board) return null;
  return board.liveVersion === null ? 'new' : 'change';
}

// The definition of a collection's published board, as the store knows it now: the one the home
// draws (its draft while one is open, which leads the same way unless the person changed it).
export function publishedDefinition(collection: string): BoardDefinition | undefined {
  if (state.status !== 'ready') return undefined;
  return state.boards.find((b) => b.collection === collection && b.liveVersion !== null)
    ?.definition;
}

// What the store holds now.
export const boardsState = (): BoardsState => state;

// For tests: forget what was read.
export function resetBoards(): void {
  state = { status: 'loading' };
  loadedFor = Number.NEGATIVE_INFINITY;
  asked = Number.NEGATIVE_INFINITY;
  flying = 0;
  wanted = Number.NEGATIVE_INFINITY;
  seq++;
  shown = seq;
}
