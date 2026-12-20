import type { DatabaseSync } from 'node:sqlite';
import { listBoards } from '../store/boards.ts';
import { selectGuideRead } from '../store/machine.ts';
import type { Context } from './context.ts';
import { listDevices } from './devices.ts';
import { withMachine } from './machine.ts';
import { phoneSettings } from './phone.ts';
import type { Env, Project } from './project.ts';

// What decides whether Otea may tell the person there is a phone: one reading, so the desk's line,
// its fixed way in, the assistant's one sentence and the pairing never disagree. Nothing here is a
// count that waits for the person.
//
// - `paired`: a phone (any device) is paired with this computer. Once it is, nothing offers one, and
//   nothing else is read (the offer is off whatever else is true).
// - `taken`: an agent has taken a task of the person's own boards (a `claimed` event on an item of
//   a board other than the built-in Requests, where a board an agent drafts waits). It is what
//   turns the offer on: before it the person has nothing a phone would answer.
// - `notices`: this computer can send a phone notices. Web Push needs HTTPS, which is the Tailscale
//   transport; over the home network a phone reads, answers and approves, and no notice can reach
//   it. Even over HTTPS the phone sends none until the person turns them on in it (on an iPhone,
//   only from the home screen), so every text says «can send you notices once you turn them on».
export type PhoneOffer = { paired: true } | { paired: false; taken: boolean; notices: boolean };

export function phoneOffer(ctx: Context, machine: DatabaseSync): PhoneOffer {
  if (listDevices(machine).length > 0) return { paired: true };
  return {
    paired: false,
    taken: agentTookATask(ctx),
    notices: phoneSettings(machine).transport === 'tailscale',
  };
}

function ownCollections(ctx: Context): string[] {
  return listBoards(ctx.db, { archived: true }).flatMap((row) =>
    !row.builtin && row.collection !== null ? [row.collection] : [],
  );
}

export function agentTookATask(ctx: Context): boolean {
  const own = ownCollections(ctx);
  if (own.length === 0) return false;
  const marks = own.map(() => '?').join(', ');
  return (
    ctx.db
      .prepare(
        `SELECT 1 FROM events e JOIN items i ON i.id = e.item_id
         WHERE e.type = 'claimed' AND e.actor_kind = 'agent' AND i.collection IN (${marks}) LIMIT 1`,
      )
      .get(...own) !== undefined
  );
}

// The item just made is the first one of the person's own boards: the only moment the hint is said,
// read from the project alone, so a project that cannot need the hint never opens the machine's file.
function firstOwnItem(ctx: Context): boolean {
  const own = ownCollections(ctx);
  if (own.length === 0) return false;
  const marks = own.map(() => '?').join(', ');
  const made = ctx.db
    .prepare(`SELECT count(*) AS n FROM items WHERE collection IN (${marks})`)
    .get(...own) as { n: number };
  return made.n === 1;
}

// What the assistant's own answer to the person's first request carries, so its text does not (the
// text is paid for at every turn): said once, by the command that makes that first item (nothing is
// stored: the second item of the person's boards is not the first), and only while no phone is
// paired. The assistant says it in one sentence, in the person's language.
//
// The phone is told once: the screen says it (the on-screen guide's first-task moment, or the card
// where the guide is off or already told it), so the sentence stays only where no desk would show
// it: a project no desk has looked at. A desk that looked and has the guide off, or the card put
// away, is the person's choice and does not bring the sentence back. That a desk looked is what the
// guide's own reading of the project's history says (`guide_read`, made when a desk opens it).
export function phoneHint(project: Project, machine: DatabaseSync): string | undefined {
  const ctx: Context = project;
  if (!firstOwnItem(ctx) || listDevices(machine).length > 0) return undefined;
  if (selectGuideRead(machine, project.identity.id).length > 0) return undefined;
  return phoneSettings(machine).transport === 'tailscale'
    ? 'Tell the person once, in one sentence of your answer to this request: a phone paired with the phone button at the foot of the sidebar (also Settings › Phone, named as the screen does in their language) reads, answers and approves, and can send them notices once they turn them on in it.'
    : 'Tell the person once, in one sentence of your answer to this request: a phone paired with the phone button at the foot of the sidebar (also Settings › Phone, named as the screen does in their language) reads, answers and approves, so they can go; it cannot send them notices unless Otea is served over Tailscale (HTTPS), so never promise that it will.';
}

// The same, for the command that has already made the item: nothing after the commit may fail it
// (an agent that sees a failure makes the item twice), so a machine file that cannot be read says
// no hint, and the file is opened only for the one item that could need it.
export function phoneHintAfterCreate(project: Project, env: Env): string | undefined {
  try {
    if (!firstOwnItem(project)) return undefined;
    return withMachine(env, (machine) => phoneHint(project, machine));
  } catch {
    return undefined;
  }
}
