// One message, several tasks, about 20 s: the person writes one message to the assistant in Talk and sends it;
// the assistant reads it, makes one item on each board it belongs to and answers with the branch of what it
// made; an agent per board takes its item. Every screen is one the real desk showed (frames/<lang>.json); the
// moves between them are the app's (the box that grows, the branch that draws with ink, a node that restyles).
import type { SceneRun } from '../engine.ts';
import type { Shots } from '../shots.ts';
import { fitBox } from '../shots-parts.ts';
import { typeInto } from '../typing.ts';

// The steps, in order. The page around the scene names them (copy.ts) and the tests wait for them.
export const STEPS = [
  'listening',
  'typing',
  'decide-send',
  'sent',
  'read',
  'replied',
  'taken',
] as const;
export type Step = (typeof STEPS)[number];

// The screens the stills of reduced motion show, in the order the scene reaches them.
export const KEY_FRAMES = ['sent', 'replied', 'taken'] as const;

// The assistant's mark at each screen, as the app derives it from what the desk knows (ui/src/orb/orb-state.ts):
// listening while it waits; thinking while it holds the message, read and not answered; acting in the moments
// after it made or moved an item.
const ORB = {
  empty: 'listening',
  sent: 'thinking',
  read: 'thinking',
  replied: 'acting',
  taken: 'acting',
} as const;

const $ = (shots: Shots, s: string) => shots.rootNode().querySelector<HTMLElement>(s);

// The desk at rest, before the scene plays: Talk with nothing said and the message begun, never a finished one. The
// scene goes on from the words in the box.
export const REST = 'empty';

// What the box holds at rest: the message up to its first colon («Tres cosas para la tienda:»).
export const leadOf = (typed: string) => typed.slice(0, typed.indexOf(':') + 1);
export const seed = (shots: Shots) => shots.prefill(leadOf(shots.state(REST).typed ?? ''));

// The message is long and has three things in it: it is typed about two and a half times faster than a person types.
export const TYPING_PACE = 2.5;

// How long `replied` lasts: the sentence's fold into rows, their hold and their flights (scripts/spine/wow.ts).
export const REPLIED_MS = 5600;

export async function play(run: SceneRun, shots: Shots) {
  const box = () => $(shots, '.hb-composer textarea') as HTMLTextAreaElement | null;
  const send = () => $(shots, '.hb-composer .hb-send');

  run.step('listening');
  // the clock waits while the scene is out of view: until it is seen, the desk keeps its resting screen
  await run.wait(1);
  shots.orbs.state(ORB.empty);
  await run.wait(700);

  // you go on writing the message, with several things in it
  run.step('typing');
  const ta = box();
  if (!ta) throw new Error('missing:composer');
  const button = send() as HTMLButtonElement | null;
  const text = shots.state('empty').typed ?? '';
  await typeInto(
    run,
    ta,
    text,
    () => {
      fitBox(ta);
      if (button) button.disabled = false;
    },
    TYPING_PACE,
    leadOf(text).length,
  );
  await run.wait(300);

  run.step('decide-send');
  await run.decide({ options: { send }, pick: 'send' });

  // it is sent: the message stands in the thread, and the assistant, which listens, holds it
  run.step('sent');
  shots.orbs.state(ORB.sent);
  shots.go('sent');
  await run.wait(1000);

  run.step('read');
  shots.go('read');
  await run.wait(1500);

  // it made an item on each board and answered: the branch of what it made hangs from its reply
  // (the page lifts the sentence over the thread, folds it into three rows and flies each to its chip: the chips wait
  // for it, so this step holds as long as that takes)
  run.step('replied');
  shots.orbs.state(ORB.replied);
  shots.go('replied');
  await run.wait(REPLIED_MS);

  // an agent per board takes its item: each node restyles in place
  run.step('taken');
  shots.go('taken');
  await run.wait(3200);
  shots.orbs.state('listening');
  await run.wait(1500);
}

// Where the camera looks when the screen is too narrow for the whole desk: the thread, with the box under it.
export const CAMERA: Record<Step, 'thread'> = {
  listening: 'thread',
  typing: 'thread',
  'decide-send': 'thread',
  sent: 'thread',
  read: 'thread',
  replied: 'thread',
  taken: 'thread',
};

export const STILL_CAMERA: Record<(typeof KEY_FRAMES)[number], 'thread'> = {
  sent: 'thread',
  replied: 'thread',
  taken: 'thread',
};

// The camera's regions, in the desk's pixels (the landing adds them to its own).
export const REGIONS = { thread: { x: 262, y: 60, w: 664, h: 740 } };
