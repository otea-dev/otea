import { useEffect, useSyncExternalStore } from 'react';
import type { LiveEvent, LiveTurn } from '../../src/core/assistant-link.ts';
import { apiUrl } from './base.ts';

// What the assistant is writing now, in the direct way (GET /api/assistant/live). It is read here once
// for the page and kept out of the app's own data: a word that arrives draws only who shows it.

// `over`: the turn ended and its words are recorded as that message (null: it said nothing). The page
// keeps showing it until it wrote all of it and the thread has the message, then calls `settleLive`.
export type Live = {
  turn: LiveTurn | null;
  over?: { message: number | null; stopped: boolean };
  // The finished turn the next one took the place of before the page had settled it: its words,
  // recorded as that message, for the thread to draw until it reads them.
  left?: Left;
};

export type Left = { turn: LiveTurn; message: number; stopped: boolean };

const NOTHING: Live = { turn: null };

function begun(live: Live, turn: LiveTurn): Live {
  const message = live.over?.message;
  if (!live.turn || !live.over || message === undefined || message === null)
    return live.left ? { turn, left: live.left } : { turn };
  return { turn, left: { turn: live.turn, message, stopped: live.over.stopped } };
}

export function liveAfter(live: Live, event: LiveEvent): Live {
  if (event.type === 'now') {
    // The stream opened again: what ended meanwhile is the thread's to show.
    return event.turn === null ? NOTHING : { turn: event.turn };
  }
  if (event.type === 'begun') return begun(live, event.turn);
  const { turn } = live;
  if (turn === null || turn.id !== event.turn) return live;
  if (event.type === 'text') {
    // Words came in the place of the line said before a command.
    const { line, ...rest } = turn;
    const kept = /\S/.test(event.text) || line === undefined ? rest : { ...rest, line };
    return { ...live, turn: { ...kept, text: turn.text + event.text } };
  }
  if (event.type === 'aside') {
    const { line: _, ...rest } = turn;
    const said = event.line === undefined ? {} : { line: event.line };
    return { ...live, turn: { ...rest, text: event.text, ...said } };
  }
  if (event.type === 'doing') {
    const { doing: _, ...rest } = turn;
    return { ...live, turn: event.doing === null ? rest : { ...rest, doing: event.doing } };
  }
  const { doing: _, line: __, ...rest } = turn;
  return { ...live, turn: rest, over: { message: event.message, stopped: event.stopped === true } };
}

// Which turn is live and how it ended, without its words: the thread reads this, so a word that
// arrives draws only the row that is writing it.
export type LiveHead = Pick<LiveTurn, 'id' | 'answers' | 'since'> & { over?: Live['over'] };

let live: Live = NOTHING;
let head: LiveHead | null = null;
const heard = new Set<() => void>();

function headOf({ turn, over }: Live): LiveHead | null {
  if (turn === null) return null;
  if (head?.id === turn.id && head.over === over) return head;
  const { id, answers, since } = turn;
  return { id, answers, since, ...(over ? { over } : {}) };
}

export function setLive(next: Live): void {
  if (next === live) return;
  live = next;
  head = headOf(next);
  for (const tell of heard) tell();
}

export function settleLive(turn: string): void {
  if (live.over && live.turn?.id === turn)
    setLive(live.left ? { turn: null, left: live.left } : NOTHING);
}

const listen = (tell: () => void) => {
  heard.add(tell);
  return () => heard.delete(tell);
};

export const useLiveTurn = (): Live =>
  useSyncExternalStore(
    listen,
    () => live,
    () => live,
  );

export const useLiveLeft = (): Left | undefined =>
  useSyncExternalStore(
    listen,
    () => live.left,
    () => live.left,
  );

export const useLiveHead = (): LiveHead | null =>
  useSyncExternalStore(
    listen,
    () => head,
    () => head,
  );

const RETRY_MS = 3_000;

// Open only while the page is in sight: a browser gives one address six connections in all, and every
// tab already holds one. Back in sight, the first event says what was written so far.
export function useLiveStream(on: boolean, url = '/api/assistant/live'): void {
  useEffect(() => {
    if (!on) return;
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      clearTimeout(retry);
      source?.close();
      source = undefined;
    };
    const open = () => {
      close();
      if (document.visibilityState !== 'visible') return;
      const mine = new EventSource(apiUrl(url));
      source = mine;
      mine.addEventListener('live', (event) => {
        setLive(liveAfter(live, JSON.parse((event as MessageEvent<string>).data) as LiveEvent));
      });
      mine.addEventListener('error', () => {
        if (mine.readyState === EventSource.CLOSED) retry = setTimeout(open, RETRY_MS);
      });
    };
    open();
    document.addEventListener('visibilitychange', open);
    return () => {
      document.removeEventListener('visibilitychange', open);
      close();
      setLive(NOTHING);
    };
  }, [on, url]);
}
