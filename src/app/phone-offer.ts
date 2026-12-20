import type { DatabaseSync } from 'node:sqlite';
import { listBoards } from '../store/boards.ts';
import type { Context } from './context.ts';
import { listDevices } from './devices.ts';
import { phoneSettings } from './phone.ts';

// What decides whether Otea may tell the person there is a phone: one reading, so the desk's line,
// its fixed way in, the assistant's one sentence and the pairing never disagree. Nothing here is a
// count that waits for the person.
//
// - `paired`: a phone (any device) is paired with this computer. Once it is, nothing offers one.
// - `taken`: an agent has taken a task of the person's own boards (a `claimed` event on an item of
//   a board other than the built-in Requests, where a board an agent drafts waits). It is what
//   turns the offer on: before it the person has nothing a phone would answer.
// - `notices`: a phone would be told when something waits. Web Push needs HTTPS, which is the
//   Tailscale transport; over the home network a phone reads, answers and approves, and is told
//   nothing, so no text says «I will tell you on your phone» unless this is true.
export type PhoneOffer = { paired: boolean; taken: boolean; notices: boolean };

export function phoneOffer(ctx: Context, machine: DatabaseSync): PhoneOffer {
  return {
    paired: listDevices(machine).length > 0,
    taken: agentTookATask(ctx),
    notices: phoneSettings(machine).transport === 'tailscale',
  };
}

function ownCollections(ctx: Context): string[] {
  return listBoards(ctx.db, { archived: true }).flatMap((row) =>
    !row.builtin && row.collection !== null ? [row.collection] : [],
  );
}

function agentTookATask(ctx: Context): boolean {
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

// What the assistant's own answer to the person's first request carries, so its text does not (the
// text is paid for at every turn): said once, by the command that makes that first item (nothing is
// stored: the second item of the person's boards is not the first), and only while no phone is
// paired. The assistant says it in one sentence, in the person's language.
export function phoneHint(ctx: Context, machine: DatabaseSync): string | undefined {
  const own = ownCollections(ctx);
  if (own.length === 0 || listDevices(machine).length > 0) return undefined;
  const marks = own.map(() => '?').join(', ');
  const made = ctx.db
    .prepare(`SELECT count(*) AS n FROM items WHERE collection IN (${marks})`)
    .get(...own) as { n: number };
  if (made.n !== 1) return undefined;
  return phoneSettings(machine).transport === 'tailscale'
    ? 'Tell the person once, in one sentence of your answer to this request: a phone paired with the phone button at the foot of the sidebar (also Settings › Phone, named as the screen does in their language) reads, answers and approves, and tells them when something waits.'
    : 'Tell the person once, in one sentence of your answer to this request: a phone paired with the phone button at the foot of the sidebar (also Settings › Phone, named as the screen does in their language) reads, answers and approves, so they can go; it cannot tell them when something waits unless Otea is served over Tailscale (HTTPS), so never promise that it will.';
}
