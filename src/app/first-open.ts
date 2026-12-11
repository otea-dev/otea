import { assistantName } from './assistant.ts';
import { hasOwnBoards } from './boards.ts';
import type { Context } from './context.ts';

// The first open of a project: nobody has set it up. It has no board of its own (the built-in
// Requests does not count, nor does a loose request in it) and no assistant holds the post. The
// desk and the phone then open on the assistant view, where the one onboarding is: the text to paste
// into an agent, which reads the project and drafts the boards with the person. Once either exists
// the project opens as it always did.
//
// Why this reading, and not «an assistant was ever bound»: nothing durable says that. Freeing the
// post (`freeAssistant`) and a restart under another name take the role back (`agents.role`), and
// the session that held it is forgotten with it, so a project that had one reads as one that never
// did. What the data does say, at any moment and the same way for every surface, is whether the post
// is held and whether there is a board of the person's own. A project with boards is set up even if
// nobody ever held the post (the person drew them in Studio), and one with an assistant is being
// set up by it; only a project with neither is still at its first open. A freed post with nothing
// drafted reads as first open again, which is true: the onboarding is still what is missing.
//
// The desk reads this once per page, at the first answer (ui/src/app/first-open.ts), so an assistant
// that arrives while the person is on the assistant view changes what that view shows, never where
// the person is.
export function firstOpen(ctx: Context): boolean {
  return !hasOwnBoards(ctx) && assistantName(ctx.db) === undefined;
}
