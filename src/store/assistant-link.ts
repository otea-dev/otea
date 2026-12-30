import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { isPermission, PERMISSIONS, type Permission } from '../core/assistant-link.ts';

// The one row that says how the project's assistant is connected (app/assistant-link.ts reads it
// into words). Its own module, so app/assistant.ts can read it for the assistant's status.

export type LinkRow = {
  mode: 'direct' | 'manual';
  harness: string | null;
  command: string | null;
  model: string | null;
  effort: string | null;
  permission: string | null;
  session: string | null;
  rules: string | null;
  version: string | null;
  offers: string | null;
  state: string | null;
  failure: string | null;
  server: number | null;
  program: number | null;
  program_started: string | null;
  active_at: string | null;
  asks: string | null;
  start: number | null;
  renew: number | null;
  renewed_at: string | null;
  earlier: string | null;
  earlier_rules: string | null;
  earlier_pending: number | null;
};

export type LinkPatch = Partial<LinkRow>;

// What the person of this computer chose for the project behind a connection, as whoever opened it
// reads it (app/assistant-consent.ts). A connection nobody said it for has chosen nothing.
type Chosen = { harness: string; command: string | null; permission: string | null; on: boolean };
const choices = new WeakMap<DatabaseSync, () => Chosen | undefined>();

export function trustChoice(db: DatabaseSync, read: () => Chosen | undefined): void {
  choices.set(db, read);
}

// Never looser than what the person set here: the way an agent starts by itself where they set
// none, and never full access.
function permissionOf(row: LinkRow, chosen: Chosen): Permission | null {
  const set = isPermission(chosen.permission) ? chosen.permission : null;
  const says = isPermission(row.permission) ? row.permission : null;
  if (says === null) return set;
  const most = PERMISSIONS.indexOf(set ?? 'auto');
  return PERMISSIONS.indexOf(says) > most ? (set ?? 'ask') : says;
}

// The row as far as it is taken at its word. A database can come with a repository: the program and
// the command it names count only where the person here chose them, and a permission only up to the
// one they set. A `direct` one nobody chose here, or that they left, is no row at all: by hand, not
// chosen.
export function selectLink(db: DatabaseSync): LinkRow | undefined {
  const row = db.prepare('SELECT * FROM assistant_link WHERE id = 1').get() as LinkRow | undefined;
  if (row === undefined) return row;
  const chosen = row.harness === null ? undefined : choices.get(db)?.();
  if (
    chosen !== undefined &&
    row.harness === chosen.harness &&
    row.command === chosen.command &&
    (chosen.on || row.mode !== 'direct')
  )
    return { ...row, permission: permissionOf(row, chosen) };
  if (row.mode === 'direct') return undefined;
  const none = { harness: null, command: null, model: null, effort: null, permission: null };
  return { ...row, ...none, session: null, rules: null, earlier: null, earlier_rules: null };
}

// The held post: `agent` is the assistant of a project connected directly, so its name is bound to
// the program Otea holds and to nothing else, also while none runs (`program` null). None for any
// other name or mode.
export function selectHeldPost(
  db: DatabaseSync,
  agent: string,
): { program: number | null; started: string | null } | undefined {
  const link = selectLink(db);
  if (link?.mode !== 'direct') return undefined;
  const post = db
    .prepare("SELECT 1 FROM agents WHERE name = :agent AND role = 'assistant'")
    .get({ agent });
  return post === undefined ? undefined : { program: link.program, started: link.program_started };
}

// Writes the columns given (null clears one); the row starts as `manual`, so only a caller that
// says `mode` ever turns a project direct.
export function writeLink(db: DatabaseSync, patch: LinkPatch): void {
  db.prepare(
    "INSERT INTO assistant_link (id, mode) VALUES (1, 'manual') ON CONFLICT (id) DO NOTHING",
  ).run();
  const columns = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (columns.length === 0) return;
  // The names come from the type above, never from a request.
  const sets = columns.map(([name]) => `${name} = :${name}`).join(', ');
  db.prepare(`UPDATE assistant_link SET ${sets} WHERE id = 1`).run(
    Object.fromEntries(columns) as Record<string, SQLInputValue>,
  );
}
