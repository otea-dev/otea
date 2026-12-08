// Desk to phone, about 20 s: the desk shows its pairing dialog, with the real code and its QR; the camera goes to
// the phone, which has opened the address the QR carries; the person pairs it, opens Otea, opens the piece whose
// outline waits for review and approves it, all from the phone. It follows the handoff scene: the task of the
// tasks board is closed, and the bug is still with its agent. Every screen is one the real desk or phone showed
// (frames/<lang>.json); the moves between them are the app's.
import type { SceneRun } from '../engine.ts';
import type { Camera } from './camera.ts';
import type { PhoneScreen } from './screen.ts';

// The steps, in order. The page around the scene names them (copy.ts) and the tests wait for them.
export const STEPS = [
  'qr',
  'camera',
  'decide-pair',
  'paired',
  'decide-open',
  'toca',
  'decide-row',
  'review',
  'decide-approve',
  'approved',
] as const;
export type Step = (typeof STEPS)[number];

// The screens the stills of reduced motion show, in the order the scene reaches them: where each lies (the desk or
// the phone) is the manifest's.
export const KEY_FRAMES = ['qr', 'paired', 'review', 'approved'] as const;

export type Stage = { phone: PhoneScreen; camera: Camera };

export async function play(run: SceneRun, { phone, camera }: Stage) {
  run.step('qr');
  await run.wait(3200);

  // the camera goes to the phone, which stands at the pairing screen the QR opened
  run.step('camera');
  await camera.to('phone', 1300);
  await run.wait(1500);

  run.step('decide-pair');
  await run.decide({
    options: { pair: () => phone.query('.pair-bar .btn.primary') },
    pick: 'pair',
    autoMs: 2000,
  });
  await phone.go('paired');
  run.step('paired');
  await run.wait(1500);

  run.step('decide-open');
  await run.decide({
    options: { open: () => phone.query('.pair-bar .btn.primary') },
    pick: 'open',
    autoMs: 1500,
  });
  await phone.go('toca');
  run.step('toca');
  await run.wait(1600);

  // the piece waits for review (opencode handed over its outline): you open it. The other item is still with its agent.
  run.step('decide-row');
  await run.decide({
    options: { open: () => phone.query('.lanes > .row[data-look="yours"]:not(.ghost)') },
    pick: 'open',
    autoMs: 1500,
  });
  await phone.go('review');
  run.step('review');
  await run.wait(2000);

  run.step('decide-approve');
  await run.decide({
    options: {
      approve: () => phone.query('article.sheet .btn.primary'),
      sendBack: () => phone.query('article.sheet .btn.quiet'),
    },
    pick: 'approve',
  });
  await phone.go('approved');
  run.step('approved');
  await run.wait(3000);
}

// Where the camera looks when the screen is too narrow for the whole frame: the dialog on the desk, or the phone.
export const CAMERA: Record<Step, 'dialog' | 'phone'> = {
  qr: 'dialog',
  camera: 'phone',
  'decide-pair': 'phone',
  paired: 'phone',
  'decide-open': 'phone',
  toca: 'phone',
  'decide-row': 'phone',
  review: 'phone',
  'decide-approve': 'phone',
  approved: 'phone',
};

export const STILL_CAMERA: Record<(typeof KEY_FRAMES)[number], 'dialog' | 'phone'> = {
  qr: 'dialog',
  paired: 'phone',
  review: 'phone',
  approved: 'phone',
};

// The landing's camera regions, in the frame's pixels: the desk's dialog, and the phone once the camera is on it
// (the camera centres it at 96 % of its height).
export const REGIONS = {
  // the dialog (about 440 by 420 on the desk) with a margin round it, so a crop never touches it
  dialog: { x: 370, y: 56, w: 540, h: 540 },
  phone: { x: 440, y: 10, w: 400, h: 780 },
};
