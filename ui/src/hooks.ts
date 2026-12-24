import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { type Attention, attentionOf, nextLeaseExpiry } from './attention.ts';
import { apiUrl } from './base.ts';
import { activeLease, type TimeCell, timeCell } from './lease.ts';
import { type Pending, waitingCount } from './pending.ts';
import { probeGone } from './projects/gone.ts';
import { afterFailure, type Remote } from './remote.ts';
import { hideTier } from './row-grid.ts';
import { type Route, routeFromHash } from './selection.ts';
import { PHONE_QUERY, ROOM_QUERY, SHORT_QUERY } from './styles/phone-media.ts';
import type { Item, Lease } from './types.ts';

export type Connection = 'connecting' | 'live' | 'reconnecting';

// version: bumped on every change to the items; presence: on every change to who is connected
// (a session seen, a harness named, a lease taken or given back); opened: each time the stream is
// there again.
// retry: opens the stream again and reads everything again now (the offline line's Reintentar).
export type Live = {
  connection: Connection;
  version: number;
  presence: number;
  opened: number;
  retry: () => void;
};

export const RETRY_MS = 10_000;

export function useLive(url = '/api/stream'): Live {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [version, setVersion] = useState(0);
  const [presence, setPresence] = useState(0);
  const [opened, setOpened] = useState(0);
  const retryRef = useRef<() => void>(() => undefined);
  const retryNow = useCallback(() => retryRef.current(), []);
  useEffect(() => {
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => setVersion((current) => current + 1);
    // The browser retries a stream that dropped, but gives up on one an answer refused (the 502 of
    // a Tailscale door while the PC is off): that one is opened again, now and then and as the app
    // comes back to the front or online.
    const open = () => {
      clearTimeout(retry);
      source = new EventSource(apiUrl(url));
      source.addEventListener('ready', () => {
        setConnection('live');
        setOpened((current) => current + 1);
        refresh();
      });
      source.addEventListener('change', refresh);
      source.addEventListener('presence', () => setPresence((current) => current + 1));
      source.addEventListener('error', () => {
        setConnection('reconnecting');
        probeGone();
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(open, RETRY_MS);
      });
    };
    const again = () => {
      if (source.readyState === EventSource.CLOSED && document.visibilityState === 'visible')
        open();
    };
    // Back at the front (the installed app opened again, or from a notification): read again, so a
    // PC out of reach meanwhile shows as such, and a PC back shows fresh.
    const front = () => {
      if (document.visibilityState !== 'visible') return;
      again();
      refresh();
    };
    retryRef.current = () => {
      source.close();
      open();
      refresh();
    };
    open();
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', front);
    return () => {
      clearTimeout(retry);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', front);
      source.close();
    };
  }, [url]);
  return { connection, version, presence, opened, retry: retryNow };
}

export function useRemote<T>(
  load: (signal: AbortSignal) => Promise<T>,
  version: number,
  connection: Connection,
): Remote<T> {
  const [remote, setRemote] = useState<Remote<T>>({ status: 'loading' });
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  // The reads under way, oldest first: two at most.
  const flight = useRef<AbortController[]>([]);
  // Another query, or the page gone: what is under way is of no use.
  // biome-ignore lint/correctness/useExhaustiveDependencies: ends them when the query changes
  useEffect(
    () => () => {
      for (const each of flight.current) each.abort();
      flight.current = [];
    },
    [load],
  );
  // A change while a read is under way does not end it: a read that takes longer than the changes
  // come would never finish. It and the newest run; what the newest overtakes is ended, and an
  // older answer never goes over a newer one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version means the data changed
  useEffect(() => {
    const [oldest, ...between] = flight.current;
    for (const each of between) each.abort();
    const mine = new AbortController();
    flight.current = oldest ? [oldest, mine] : [mine];
    load(mine.signal).then(
      (value) => {
        if (mine.signal.aborted) return;
        const at = flight.current.indexOf(mine);
        for (const older of flight.current.splice(0, at + 1)) if (older !== mine) older.abort();
        setRemote({ status: 'ready', value });
      },
      (error: unknown) => {
        if (mine.signal.aborted) return;
        flight.current = flight.current.filter((each) => each !== mine);
        // One a newer read is still asking about says nothing.
        if (flight.current.length > 0 && flight.current.at(-1) !== oldest) return;
        setRemote((previous) => afterFailure(previous, error, connectionRef.current));
      },
    );
  }, [load, version]);
  return remote;
}

// One write at a time from a control: whether it is on its way, and what it said when it failed.
export function useWrite(onDone?: () => void) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = (write: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    write().then(
      () => {
        setBusy(false);
        onDone?.();
      },
      (failure: unknown) => {
        setBusy(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };
  return { error, busy, run, clear: () => setError(undefined) };
}

// Expiry writes nothing, so no change event arrives: re-render when the lease runs out.
export function useActiveLease(lease: Lease | null): Lease | null {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const expiresAt = lease?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const remaining = Date.parse(expiresAt) - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(tick, remaining + 10);
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return activeLease(lease, Date.now());
}

// The time column of a row, kept current: a lease's time left re-renders when its text changes
// (the next minute, hour or day left, then `expired`); the age changes with the item, as before.
export function useTimeCell(item: Pick<Item, 'updatedAt' | 'lease' | 'expiredLease'>): TimeCell {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const cell = timeCell(item, Date.now());
  const changesAt = cell.tone === 'left' ? cell.changesAt : undefined;
  useEffect(() => {
    if (changesAt === undefined) return;
    const timer = setTimeout(tick, Math.max(0, changesAt - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [changesAt]);
  return cell;
}

// The workspace's attention, kept live: the items follow the stream, and since a lease running out
// writes nothing, it reads itself again when the first active lease expires.
// What is yours is the one number every surface shows (waitingCount: your turn, what got stuck, and
// what is no item), so the tab's title never says fewer than the page (s-real D-e84919).
export function useAttention(items: readonly Item[], pending?: Pending | null): Attention {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  const expiry = nextLeaseExpiry(items, now);
  useEffect(() => {
    if (expiry === undefined) return;
    const timer = setTimeout(tick, Math.max(0, expiry - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [expiry]);
  return { ...attentionOf(items, now), yours: waitingCount({ all: items, now, pending }) };
}

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return routeFromHash(useSyncExternalStore(subscribeToHash, () => window.location.hash));
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

// The phone: up to 720 px wide (SPEC §10.7, mock:893), or on its side (styles/phone-media.ts, which
// also puts it into the style sheets' phone queries).
export { PHONE_QUERY };

export function usePhone(): boolean {
  return useMediaQuery(PHONE_QUERY);
}

// A screen too short for the strips above the conversation: they fold to a line.
export function useShort(): boolean {
  return useMediaQuery(SHORT_QUERY);
}

// A phone's page short enough that the conversation gives its room back (styles/phone-media.ts).
export function useRoom(): boolean {
  return useMediaQuery(ROOM_QUERY);
}

// Marks an element (the list pane) with the hide tier its width puts it in (data-tier, see
// hideTier), as it resizes: dragging the divider, the window, a smaller screen. A callback ref.
export function useHideTier(): (element: HTMLElement | null) => (() => void) | undefined {
  return useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const mark = (width: number) => {
      const tier = String(hideTier(width));
      if (element.dataset.tier !== tier) element.dataset.tier = tier;
    };
    mark(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      mark(entry?.borderBoxSize?.[0]?.inlineSize ?? element.getBoundingClientRect().width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
}

export function useReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}

// A count that goes up every `ms`, to read again what no live feed reports (other projects).
export function useBeat(ms: number): number {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setBeat((current) => current + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return beat;
}

// A value that follows `value` at most once every `ms`: the first change goes through at once, a
// burst after it waits and lands as one (the last). Keeps a read that costs the server a look at
// every project from running on every event of a busy minute.
export function useThrottled<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (Object.is(value, shown)) return;
    const timer = setTimeout(
      () => {
        last.current = Date.now();
        setShown(value);
      },
      Math.max(0, last.current + ms - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [value, shown, ms]);
  return shown;
}
