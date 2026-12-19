import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { type Look, lookOf, settleFirstLook, storedLook, subscribeLook } from './sides-look.ts';
import { createMotion, type Stage } from './sides-motion.ts';

// The lanes' look for one conversation page (the desk's, an open topic, the phone's): the look it draws
// (the return value, read when the page renders) and the move from one to the other when the device's
// choice changes (the button, another tab). The move is made on the page's elements and never draws the
// thread again: a thread of hundreds of messages costs what the screen costs.
export function useSides({
  hb,
  main,
  chat,
  flow,
  history,
  enabled,
}: {
  hb: RefObject<HTMLElement | null>;
  main: RefObject<HTMLElement | null>;
  chat: RefObject<HTMLElement | null>;
  flow: RefObject<HTMLElement | null>;
  // Whether the conversation has messages: undefined until it is read.
  history: boolean | undefined;
  // False where the lanes stay together (the narrow panel).
  enabled: boolean;
}): Look {
  const stage = useCallback((): Stage | null => {
    const [h, m, c, f] = [hb.current, main.current, chat.current, flow.current];
    return h && m && c && f ? { hb: h, main: m, chat: c, flow: f } : null;
  }, [hb, main, chat, flow]);
  // What the page shows: the look it was last drawn in, which a move changes only when it has ended (a
  // page drawn again while the lanes are crossing must not put the thread in the look it is going to).
  const shown = useRef<Look>(enabled ? lookOf(history) : 'together');
  const move = useMemo(
    () =>
      createMotion(stage, (look) => {
        shown.current = look;
      }),
    [stage],
  );
  // The page leaves: what a move put in it goes with it.
  useEffect(() => () => move.stop(), [move]);
  // First time the conversation is read with nothing kept on this device: the look it starts in stays.
  useLayoutEffect(() => {
    if (enabled && history !== undefined) settleFirstLook(history);
  }, [enabled, history]);
  // The choice changed (a press, another tab): the lanes move to it.
  useEffect(() => {
    if (!enabled) return;
    return subscribeLook(() => {
      const to = storedLook();
      if (to) move.go(to);
    });
  }, [enabled, move]);
  if (!enabled) shown.current = 'together';
  else if (!move.running()) shown.current = lookOf(history);
  return shown.current;
}
