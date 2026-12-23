import type { Context } from 'hono';
import { editNote, leaveNote, type NotesView, notesView, withdrawNote } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { OteaError } from '../core/errors.ts';
import { transaction } from '../store/database.ts';
import { insertReplay, selectReplay, updateReplay } from '../store/replays.ts';
import { digestOf, replayingTogether, route } from './replays.ts';
import { clientKeyOf, HUMAN_IN_UI, keyScopeOf, type PhoneNoteRequest } from './writes.ts';

// A note of the person, left once however often and in whatever order it is sent. A phone's queue
// sends it under one Idempotency-Key and says which writing of it this is (`rev`): a later one
// changes the words of the note the key made, or takes it back, and an earlier one that arrives
// late changes nothing. Taken back before it ever arrived, it is never made. All of it in one
// transaction with the record of the answer.

type Sent = { note?: number; rev: number; withdrawn?: true };
type Answer = NotesView & { sent: Sent };

export function leaveNoteOnce(
  c: Context,
  project: Project,
  id: string,
  request: PhoneNoteRequest,
  after: () => void,
): Response {
  const { rev, withdraw, ...note } = request;
  const key = clientKeyOf(c);
  // Kept on the note, so that a send-back holding the same one leaves it once (app/notes.ts).
  const client = key === undefined ? {} : { client: key };
  if (rev === undefined || key === undefined)
    return replayingTogether(
      c,
      project,
      note,
      201,
      () => {
        leaveNote(project, { id, ...note, ...client, ...HUMAN_IN_UI });
        return notesView(project, id);
      },
      after,
    );
  const done = transaction(project.db, () => {
    const found = selectReplay(project.db, keyScopeOf(c), key, route(c));
    const was = found ? (JSON.parse(found.body) as Partial<Answer>) : undefined;
    if (found && !was?.sent)
      throw new OteaError(
        'already_exists',
        'This Idempotency-Key already sent something else: send this one under a new key',
      );
    // Sent already, or an earlier writing that arrives late.
    if (was?.sent && (rev <= was.sent.rev || was.sent.withdrawn))
      return { changed: false, status: 200 as const, body: was as Answer };
    const before = was?.sent?.note;
    let sent: Sent;
    if (withdraw) {
      if (before !== undefined) withdrawNote(project, { id, note: before, ...HUMAN_IN_UI });
      sent = { rev, withdrawn: true, ...(before === undefined ? {} : { note: before }) };
    } else if (before === undefined) {
      sent = { rev, note: leaveNote(project, { id, ...note, ...client, ...HUMAN_IN_UI }).note };
    } else {
      const now = notesView(project, id).notes.find((n) => n.note === before);
      if (now?.text !== note.text)
        editNote(project, { id, note: before, text: note.text, ...HUMAN_IN_UI });
      sent = { rev, note: before };
    }
    const body: Answer = { ...notesView(project, id), sent };
    const status = !found && !withdraw ? (201 as const) : (200 as const);
    if (found) updateReplay(project.db, keyScopeOf(c), key, route(c), JSON.stringify(body));
    else
      insertReplay(
        project.db,
        keyScopeOf(c),
        key,
        route(c),
        { digest: digestOf(note), status, body: JSON.stringify(body) },
        new Date().toISOString(),
      );
    return { changed: true, status, body };
  });
  if (!done.changed) c.header('idempotent-replayed', 'true');
  else after();
  return c.json(done.body, done.status);
}
