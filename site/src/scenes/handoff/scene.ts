// The handoff, about 20 s: an agent works a task and hands it over; the person opens it, sends it back
// with a note; an agent takes it again and hands it over; the person approves it and it closes. Every
// screen is one the real desk showed (frames/<lang>.json); the moves between them are the app's.
import type { Desk } from '../desk.ts';
import type { SceneRun } from '../engine.ts';
import { typeInto } from '../typing.ts';

// The steps, in order. The page around the scene names them (copy.ts) and the tests wait for them.
export const STEPS = [
  'working',
  'handed',
  'review',
  'decide-1',
  'notes',
  'decide-send',
  'sent',
  'claimed',
  'handed2',
  'decide-2',
  'approved',
] as const;

export type Step = (typeof STEPS)[number];

// The screens the scene plays and the stills show, in the order the scene reaches them.
export const KEY_FRAMES = ['review', 'sent', 'approved'] as const;

const $ = (desk: Desk, s: string) => desk.rootNode().querySelector<HTMLElement>(s);

async function type(run: SceneRun, desk: Desk, text: string) {
  const ta = $(desk, 'article.sheet textarea') as HTMLTextAreaElement | null;
  const send = $(desk, 'article.sheet .nbtns .btn.primary') as HTMLButtonElement | null;
  if (!ta) throw new Error('missing:notes-textarea');
  await typeInto(run, ta, text, () => {
    if (send) send.disabled = false;
  });
}

export async function play(run: SceneRun, desk: Desk) {
  // the row that waits for you: the other two items stay with their agents
  const row = () =>
    desk.rootNode().querySelector<HTMLElement>('.lanes > .row[data-look="yours"]:not(.ghost)');
  const move = (n: number) => () =>
    desk.rootNode().querySelectorAll<HTMLElement>('article.sheet .acts .actions .btn')[n] ?? null;

  run.step('working');
  await run.wait(1700);

  // the agent hands it over: the task leaves the agents' lane for yours
  run.step('handed');
  await desk.go('handed');
  await run.wait(1000);

  // you open it
  run.step('review');
  await run.decide({ options: { open: row }, pick: 'open', autoMs: 1300 });
  await desk.go('review');
  await run.wait(1200);

  // you send it back: Devolver…, then the note
  run.step('decide-1');
  await run.decide({
    options: { approve: move(0), sendBack: move(1) },
    pick: 'sendBack',
  });
  run.step('notes');
  await desk.go('notes');
  await run.wait(450);
  await type(run, desk, desk.state('notes').typed ?? '');
  await run.wait(300);
  run.step('decide-send');
  await run.decide({
    options: { send: () => $(desk, 'article.sheet .nbtns .btn.primary') },
    pick: 'send',
    autoMs: 1300,
  });
  run.step('sent');
  await desk.go('sent');
  await run.wait(1300);

  // an agent takes it again, and hands it over: the second round
  run.step('claimed');
  await desk.go('claimed');
  await run.wait(1100);
  run.step('handed2');
  await desk.go('handed2');
  await run.wait(1000);

  // you approve it, and it closes
  run.step('decide-2');
  await run.decide({
    options: { approve: move(0), sendBack: move(1) },
    pick: 'approve',
  });
  run.step('approved');
  await desk.go('approved');
  await run.wait(2000);
}

// Where the camera looks at each step when the screen is too narrow to show the whole desk: the list, or
// the sheet beside it. (A wide screen always shows the whole desk.)
export const CAMERA: Record<Step, 'list' | 'listwide' | 'sheet'> = {
  working: 'listwide', // before the sheet opens the list has the whole page
  handed: 'listwide',
  review: 'sheet',
  'decide-1': 'sheet',
  notes: 'sheet',
  'decide-send': 'sheet',
  sent: 'list',
  claimed: 'list',
  handed2: 'list',
  'decide-2': 'sheet',
  approved: 'list',
};

// The same for each still of reduced motion.
export const STILL_CAMERA: Record<(typeof KEY_FRAMES)[number], 'list' | 'sheet'> = {
  review: 'sheet',
  sent: 'list',
  approved: 'list',
};
