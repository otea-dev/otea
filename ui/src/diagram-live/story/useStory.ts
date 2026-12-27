// The player's state: which step, whether it moves on by itself, and its clock. Nothing of it is
// kept or sent: a story is not a change of the diagram.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StoryStep } from '../../../../src/core/diagram-forms.ts';
import { type StoryEdge, type StoryFrame, storyFrame } from './frame.ts';
import { dwellMs } from './script.ts';

// `playing` moves on by itself; `paused` holds everything where it is; `stepping` (after back or
// forward) lets the step's motion run once; `ended` stands at the end.
export type StoryMode = 'playing' | 'paused' | 'stepping' | 'ended';

export type Story = {
  // The diagram has one.
  has: boolean;
  count: number;
  on: boolean;
  frame: StoryFrame | undefined;
  mode: StoryMode;
  // Counts each time a step is shown anew, for its motion to run again.
  run: number;
  open: (play?: boolean) => void;
  close: () => void;
  toggle: () => void;
  pause: () => void;
  go: (step: number) => void;
  // The layer says how long the step's motion takes.
  took: (ms: number) => void;
};

type State = { step: number; mode: StoryMode; run: number } | undefined;

export function useStory(
  story: readonly StoryStep[] | undefined,
  edges: readonly StoryEdge[],
  // Another file or version: the player is left.
  id: string,
): Story {
  const count = story?.length ?? 0;
  const [state, setState] = useState<State>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when the picture changes
  useEffect(() => setState(undefined), [id]);
  // The place no longer plays it (it got too narrow): left, not held with nothing to close it.
  useEffect(() => {
    if (!count) setState(undefined);
  }, [count]);
  const step = state?.step;
  const frame = useMemo(
    () => (step !== undefined && story ? storyFrame(story, edges, step) : undefined),
    [step, story, edges],
  );
  const motion = useRef(0);
  // What is left of the time of the step shown as `run`, and of no other.
  const left = useRef<{ run: number | undefined; ms: number }>(undefined);

  const open = useCallback((play = true) => {
    // Opened again its runs count from one: nothing of the time before is of them.
    left.current = undefined;
    setState((was) => ({ step: 0, mode: play ? 'playing' : 'stepping', run: (was?.run ?? 0) + 1 }));
  }, []);
  const close = useCallback(() => setState(undefined), []);
  const go = useCallback(
    (step: number) => {
      setState(
        (was) =>
          was && {
            step: Math.max(0, Math.min(count - 1, step)),
            mode: 'stepping',
            run: was.run + 1,
          },
      );
    },
    [count],
  );
  const pause = useCallback(() => {
    setState((was) =>
      was && (was.mode === 'playing' || was.mode === 'stepping') ? { ...was, mode: 'paused' } : was,
    );
  }, []);
  const toggle = useCallback(() => {
    setState((was) => {
      if (!was) return was;
      if (was.mode === 'playing') return { ...was, mode: 'paused' };
      // At the end, again from the first step.
      if (was.mode !== 'paused' && was.step === count - 1)
        return { step: 0, mode: 'playing', run: was.run + 1 };
      return { ...was, mode: 'playing' };
    });
  }, [count]);
  const took = useCallback((ms: number) => {
    motion.current = ms;
  }, []);

  const playing = state?.mode === 'playing';
  const run = state?.run;
  const say = frame?.say;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a step shown anew starts its time again
  useEffect(() => {
    if (!playing || say === undefined) return;
    const held = left.current?.run === run ? left.current?.ms : undefined;
    const long = held ?? dwellMs(say, motion.current);
    const from = Date.now();
    const timer = window.setTimeout(() => {
      setState((was) => {
        if (!was) return was;
        if (was.step >= count - 1) return { ...was, mode: 'ended' };
        return { step: was.step + 1, mode: 'playing', run: was.run + 1 };
      });
    }, long);
    return () => {
      window.clearTimeout(timer);
      // Held: what was left is what it goes on with.
      left.current = { run, ms: Math.max(400, long - (Date.now() - from)) };
    };
  }, [playing, step, run, count]);

  // A page nobody sees does not play on.
  const on = state !== undefined;
  useEffect(() => {
    if (!on) return;
    const hidden = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [on, pause]);

  return {
    has: count > 0,
    count,
    on,
    frame,
    mode: state?.mode ?? 'paused',
    run: state?.run ?? 0,
    open,
    close,
    toggle,
    pause,
    go,
    took,
  };
}
