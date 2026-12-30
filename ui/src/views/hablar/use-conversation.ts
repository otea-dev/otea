import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchConversation } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import {
  type ConversationView,
  type Message,
  type MessageKind,
  mergeMessages,
  type NoteOrders,
} from '../../conversation.ts';
import { useReads, useRemote, useThrottled } from '../../hooks.ts';
import { readNewest } from '../../newest-messages.ts';
import { share } from '../../share.ts';

// How many messages one read of the conversation brings: the newest ones, and a page back on ask.
const PAGE = 100;

// What the page holds beside its latest read of the newest messages: the ones before it (read
// earlier and since passed by, or asked for), and whether more lie before all of them.
type Log = { view: ConversationView; held: Message[]; more: boolean };

// The newest messages move on with each new one, and what the person has on the page stays on it:
// taken away from the top, what they read would move, or a hole would open before the earlier pages
// they asked for. Only after more than a page at once are the older ones let go, since what lies
// between was never read: they are asked for again.
function follow(was: Log | null, view: ConversationView): Log {
  const first = view.messages[0]?.id;
  // The read holds the whole conversation, or the page had nothing yet.
  if (!was || first === undefined || !view.more) return { view, held: [], more: view.more };
  const known = mergeMessages(was.held, was.view.messages);
  if (!known.some(({ id }) => id >= first)) return { view, held: [], more: true };
  const held = known.filter(({ id }) => id < first);
  return { view, held, more: held.length > 0 ? was.more : view.more };
}

// The conversation (and the assistant's state) is read again at most this often as the project
// changes, as the pending list is: a read is a hundred messages, and a busy minute is many events.
const READ_MS = 1_500;

// What is held beside the newest messages is read again too, at a lower pace: a message there may
// be moved, closed, answered or given items as any other, and what is shown must be true.
const HELD_READ_MS = 5_000;
// The most messages the server gives in one read.
const MOST = 200;

type Stretch = { from: number; to: number };

// What the server says now of the messages from `from` on, up to `to`, which is not of them.
async function readStretch({ from, to }: Stretch, signal: AbortSignal): Promise<Message[]> {
  const found: Message[] = [];
  let since = from - 1;
  for (;;) {
    const page = await fetchConversation({ since, limit: MOST }, signal);
    found.push(...page.messages.filter(({ id }) => id < to));
    const last = page.messages.at(-1)?.id;
    if (last === undefined || last >= to || !page.more) return found;
    since = last;
  }
}

// The page with a held stretch as it was just read, unless the page has let it go meanwhile.
function refreshed(was: Log | null, { from, to }: Stretch, found: Message[]): Log | null {
  if (!was?.held.some(({ id }) => id === from)) return was;
  const outside = was.held.filter(({ id }) => id < from || id >= to);
  const held = share(was.held, mergeMessages(outside, found));
  return held === was.held ? was : { ...was, held };
}

export type ConversationState =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | {
      status: 'ready';
      messages: Message[];
      // When the assistant role passed to a new session, within what is loaded.
      takeovers: string[];
      // Which of those Otea did by itself (a new session after a while without use, or back).
      renewals: ConversationView['renewals'];
      // The notes that carried orders for the agents, within what is loaded (one line each).
      noteOrders: NoteOrders[];
      // Earlier messages lie before the first one loaded.
      earlier: boolean;
      loadingEarlier: boolean;
      // The last page asked for did not come: what asks for pages on its own stops there.
      earlierFailed: boolean;
      loadEarlier: () => void;
      // Reads the conversation again now (after a send), and shows a turn as the person set it
      // until the server says so too (`uncorrected`: the server refused, the turn is as it was).
      reload: () => void;
      corrected: (root: number, kind: MessageKind) => void;
      uncorrected: (root: number) => void;
      // Which read this is (they are numbered as they are asked), and the number of the last one
      // asked: a read past that number began after now, and holds what the server had by then.
      read: number;
      asked: () => number;
    };

// The conversation as the page reads it: the newest messages, kept fresh with the desk's live
// feed (every change of the project reads it again), the earlier pages the person asked for, and
// a turn corrected shown as it was set at once.
export function useConversation(): ConversationState {
  const app = useApp();
  const [bump, setBump] = useState(0);
  const [log, setLog] = useState<Log | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierFailed, setEarlierFailed] = useState(false);
  const [kinds, setKinds] = useState<ReadonlyMap<number, MessageKind>>(new Map());
  const reads = useRef(0);
  const version = useRef(app.version);
  version.current = app.version;
  const load = useCallback(async (signal: AbortSignal) => {
    reads.current += 1;
    const read = reads.current;
    return { ...(await readNewest(version.current, signal)), read };
  }, []);
  const asked = useCallback(() => reads.current, []);
  // A send or a tap reads again at once (`bump`); the project's own changes follow the throttle.
  const remote = useRemote(load, useThrottled(app.version, READ_MS) + bump, app.connection);
  const view = remote.status === 'ready' ? remote.value : undefined;
  // Followed as it is drawn, so no frame shows the new read without what came before it.
  const now = view && log?.view !== view ? follow(log, view) : log;
  if (now !== log) setLog(now);
  const held = now?.held;

  // Read again once a newest read has answered, so the stretch holds what had just left it; a write
  // of this page's reads it at once.
  const stretch = useRef<Stretch>(undefined);
  const edge = view?.messages[0]?.id;
  const oldest = held?.[0]?.id;
  stretch.current =
    oldest === undefined || edge === undefined ? undefined : { from: oldest, to: edge };
  const loadHeld = useCallback(async (signal: AbortSignal) => {
    const range = stretch.current;
    return range && { range, found: await readStretch(range, signal) };
  }, []);
  useReads(
    loadHeld,
    `${useThrottled(view?.read, HELD_READ_MS)}:${bump}`,
    app.connection,
    (read) => {
      if (read) setLog((was) => refreshed(was, read.range, read.found));
    },
    // The newest read says what failed; this one is asked again after the next.
    () => undefined,
  );

  const merged = useMemo(
    () => (view && held ? mergeMessages(held, view.messages) : []),
    [held, view],
  );
  // A turn corrected shows as the person set it until the server says so too; from then on the
  // server's word is the page's, so a later change of it is never hidden by the old tap.
  const messages = useMemo(
    () =>
      kinds.size === 0
        ? merged
        : merged.map((m) => {
            const kind = kinds.get(m.root);
            return kind === undefined || kind === m.kind
              ? m
              : { ...m, kind, kindBy: 'person' as const };
          }),
    [merged, kinds],
  );
  useEffect(() => {
    if (kinds.size === 0) return;
    // What the page shows as a turn's kind (turnsOf): the last one any of its messages carries.
    const served = new Map<number, MessageKind>();
    for (const m of merged) if (m.kind !== null) served.set(m.root, m.kind);
    const matched = [...kinds].filter(([root, kind]) => served.get(root) === kind);
    if (matched.length === 0) return;
    setKinds((was) => {
      const next = new Map(was);
      for (const [root] of matched) next.delete(root);
      return next;
    });
  }, [merged, kinds]);
  const first = merged[0]?.id;
  const loadEarlier = useCallback(() => {
    if (first === undefined || loadingEarlier) return;
    setLoadingEarlier(true);
    setEarlierFailed(false);
    fetchConversation({ before: first, limit: PAGE }, new AbortController().signal).then(
      (page) => {
        setLog((was) => {
          if (!was) return was;
          // The page moved on past what this one reaches: it is not put before a hole.
          if (mergeMessages(was.held, was.view.messages)[0]?.id !== first) return was;
          return { view: was.view, held: mergeMessages(page.messages, was.held), more: page.more };
        });
        setLoadingEarlier(false);
      },
      () => {
        setEarlierFailed(true);
        setLoadingEarlier(false);
      },
    );
  }, [first, loadingEarlier]);

  if (remote.status === 'loading') return { status: 'loading' };
  if (remote.status === 'failed' || !view) {
    return { status: 'failed', message: remote.status === 'failed' ? remote.message : '' };
  }
  const earlier = now?.more ?? view.more;
  // The line for a change of session stands in time among the messages: with earlier pages not
  // loaded, the ones that came before the first message loaded wait for them.
  const since = messages[0]?.at;
  return {
    status: 'ready',
    messages,
    takeovers:
      earlier && since !== undefined ? view.takeovers.filter((at) => at >= since) : view.takeovers,
    renewals: view.renewals,
    noteOrders:
      earlier && since !== undefined
        ? view.noteOrders.filter(({ at }) => at >= since)
        : view.noteOrders,
    earlier,
    loadingEarlier,
    earlierFailed,
    loadEarlier,
    read: view.read,
    asked,
    reload: () => setBump((n) => n + 1),
    corrected: (root, kind) => setKinds((was) => new Map(was).set(root, kind)),
    uncorrected: (root) =>
      setKinds((was) => {
        const next = new Map(was);
        next.delete(root);
        return next;
      }),
  };
}
