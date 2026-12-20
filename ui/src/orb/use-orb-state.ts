import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchConversation } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { assistantWorks, type ConversationView, isHolding, turnsOf } from '../conversation.ts';
import { useRemote, useThrottled } from '../hooks.ts';
import { publishWorking, useProgress } from '../progress.ts';
import { orbLoop } from './orb-loop.ts';
import { actingEndsAt, askedOf, lastActOf, type OrbState, orbStateOf } from './orb-state.ts';

// The messages the mark reads to know whether the assistant holds the person's last message: the
// newest few are enough for the last turn.
const RECENT = 100;
const READ_MS = 1_500;

// The state of the assistant's mark, as the whole desk knows it, and the one place that sets it on
// the shared loop. Mounted once, by the shell. Returns the state too, for what says it in words.
export function useOrbState(): OrbState {
  const app = useApp();
  const assistant = app.assistant;
  // A phone with no PC has only a copy of the assistant's state: it works on nothing it can know.
  const connected =
    !!assistant && assistant.state !== 'offline' && !(app.sync.offline && app.phone);
  const [clock, setClock] = useState(() => Date.now());

  // Whether it holds the person's last message: the existing signal Hablar's thinking state reads
  // (`progressOf`), over the newest messages. Nothing is read while the assistant is away.
  const load = useCallback(
    (signal: AbortSignal): Promise<ConversationView> =>
      connected
        ? fetchConversation({ limit: RECENT }, signal)
        : Promise.resolve({
            messages: [],
            more: false,
            takeovers: [],
            noteOrders: [],
            assistant: null,
            waiting: { count: 0, since: null },
          }),
    [connected],
  );
  const convo = useRemote(load, useThrottled(app.version, READ_MS), app.connection);
  const messages = convo.status === 'ready' ? convo.value.messages : [];
  const turns = useMemo(() => turnsOf(messages, app.feed), [messages, app.feed]);
  const progress = useProgress(
    turns,
    connected ? (assistant ?? null) : null,
    app.feed,
    app.now,
    app.skew,
  );
  const thinking = isHolding(progress);
  const working = connected && assistantWorks(assistant, progress);
  useEffect(() => publishWorking(working), [working]);

  // «Acting» is a short window after the assistant's last act: the clock moves to its end, once.
  const actedAt = lastActOf(app.feed, assistant?.name);
  const end = actingEndsAt(actedAt);
  useEffect(() => {
    setClock(Date.now());
    if (end === null) return;
    const left = end - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setClock(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [end]);
  // The wait the assistant keeps within a few seconds of a read is also judged on the clock.
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  const state = orbStateOf({
    assistant,
    asked: askedOf(app),
    thinking,
    actedAt,
    unreachable: app.sync.offline && app.phone,
    now: clock,
  });
  useEffect(() => {
    orbLoop().setState(state);
  }, [state]);
  return state;
}
