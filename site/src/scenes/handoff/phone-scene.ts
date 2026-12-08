// The handoff on a phone, the same story as the desk's (scene.ts) in the app's own phone layout: an agent hands the task
// over, you open it (a page pushed over Te toca), send it back with a note (Devolver… opens a sheet from below), an agent
// takes it again and hands it over, you approve it and it closes. It announces the same steps in the same order, and
// asks for the same decisions with the same names, so the page around it cannot tell the two apart; the moves between
// the screens are the app's phone motion (the page that slides in, the sheet that rises, the toast).
//
// Where the phone really differs: sending the note closes the item's page (the desk keeps its sheet beside the list), so
// the second round opens the item again by itself, after the list has shown it handed over. It is no decision: the
// second round asks for one, approve or send back, as the desk's does.
import type { Desk } from '../desk.ts';
import type { SceneRun } from '../engine.ts';
import { typeInto } from '../typing.ts';

const $ = (desk: Desk, s: string) => desk.rootNode().querySelector<HTMLElement>(s);

async function type(run: SceneRun, desk: Desk, text: string) {
  const ta = $(desk, '.nsheet textarea.p-sb-area') as HTMLTextAreaElement | null;
  const send = $(desk, '.nsheet .p-sb-acts .btn.primary') as HTMLButtonElement | null;
  if (!ta) throw new Error('missing:notes-textarea');
  await typeInto(run, ta, text, () => {
    if (send) send.disabled = false;
  });
}

export async function playPhone(run: SceneRun, desk: Desk) {
  // the row that waits for you: the other two items stay with their agents (a line that folds them)
  const row = () =>
    desk.rootNode().querySelector<HTMLElement>('.lanes > .row[data-look="yours"]:not(.ghost)');
  const approve = () => $(desk, 'article.sheet .btn.primary');
  const sendBack = () => $(desk, 'article.sheet .btn.quiet');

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
  await run.decide({ options: { approve, sendBack }, pick: 'sendBack' });
  run.step('notes');
  await desk.go('notes');
  await run.wait(700);
  await type(run, desk, desk.state('notes').typed ?? '');
  await run.wait(300);
  run.step('decide-send');
  await run.decide({
    options: { send: () => $(desk, '.nsheet .p-sb-acts .btn.primary') },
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
  await run.wait(1300);
  await desk.go('review2');
  await run.wait(900);

  // you approve it, and it closes
  run.step('decide-2');
  await run.decide({ options: { approve, sendBack }, pick: 'approve' });
  run.step('approved');
  await desk.go('approved');
  await run.wait(2000);
}
