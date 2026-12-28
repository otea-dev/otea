// An invited person's reports, under the screen: the invitation of this computer, the one draft and
// its sending. Only the server's signed-in routes call this (server/reports-api.ts): no command and
// no tool of an agent does.
//
// Both are files in the Otea home, not rows of machine.db: the code is a secret and is kept as the
// home's other secrets are (an owner-only file, as ui-token and push-keys.json), and a new machine.db
// version would make an older `otea` on the PATH refuse the whole file.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  InvitationResult,
  ReportContent,
  ReportDraft,
  ReportsState,
  SendResult,
} from '../core/reports.ts';
import { oteaHome } from './home.ts';
import { restrictToOwner } from './owner-only.ts';
import type { Env } from './project.ts';
import { checkInvitation, postReport, reportsUrl } from './reports-service.ts';

export const INVITATION_FILE = 'reports-invitation.json';
export const DRAFT_FILE = 'reports-draft.json';

type Invitation = { name: string; code?: string };
// The draft is kept here and not on the device because this server sends it: a retry, from the desk
// or the phone, must send the same bytes under the same key, and the desk's origin (where a page
// would keep it) changes with its port. `bytes` is what leaves, as it leaves.
type Kept = {
  key: string;
  bytes: string;
  wait?: { outcome: 'too_many' | 'service'; until: number };
};

function read<T>(env: Env, file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(join(oteaHome(env), file), 'utf8')) as T;
  } catch {
    return undefined;
  }
}

// Written whole and moved into place. `secret` also cuts Windows' ACL to the owner, before the file
// has its name.
function write(env: Env, file: string, value: unknown, secret = false): void {
  const home = oteaHome(env);
  mkdirSync(home, { recursive: true });
  const half = join(home, `${file}.${process.pid}.${randomUUID()}.tmp`);
  try {
    // A new file, never one that is there; the move replaces a link of this name, never writes
    // through it.
    writeFileSync(half, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    if (secret) restrictToOwner(half);
    renameSync(half, join(home, file));
  } finally {
    rmSync(half, { force: true });
  }
}

const erase = (env: Env, file: string) => rmSync(join(oteaHome(env), file), { force: true });

export function reportsState(env: Env): ReportsState {
  if (!reportsUrl(env)) return { available: false };
  const kept = read<Invitation>(env, INVITATION_FILE);
  if (!kept) return { available: true, invited: false };
  if (!kept.code) return { available: true, invited: false, revoked: true };
  return { available: true, invited: true, name: kept.name };
}

// Kept only once the service says it works. What could not be a code is never sent: a header takes
// no other characters, and an error about one would quote it.
export async function saveInvitation(env: Env, typed: string): Promise<InvitationResult> {
  const url = reportsUrl(env);
  if (!url) return { outcome: 'unavailable' };
  if (!/^[A-Za-z0-9 -]{1,100}$/.test(typed)) return { outcome: 'mistyped' };
  const code = typed.toUpperCase().replace(/[ -]/g, '');
  if (!code) return { outcome: 'mistyped' };
  const answer = await checkInvitation(url, code);
  if (answer.outcome === 'saved') {
    write(env, INVITATION_FILE, { name: answer.name, code } satisfies Invitation, true);
  }
  return answer;
}

export function removeInvitation(env: Env): void {
  erase(env, INVITATION_FILE);
}

export function reportDraft(env: Env): ReportDraft | null {
  const kept = read<Kept>(env, DRAFT_FILE);
  return kept ? { ...(JSON.parse(kept.bytes) as ReportContent), key: kept.key } : null;
}

// The same content keeps its key; any other content is another report, with a new one.
export function saveDraft(env: Env, content: ReportContent): ReportDraft {
  const bytes = JSON.stringify(content);
  const before = read<Kept>(env, DRAFT_FILE);
  const key = before?.bytes === bytes ? before.key : randomUUID();
  if (before?.bytes !== bytes) write(env, DRAFT_FILE, { key, bytes } satisfies Kept);
  return { ...content, key };
}

export function discardDraft(env: Env): void {
  erase(env, DRAFT_FILE);
}

const sending = new Map<string, Promise<SendResult>>();

// `key` names the draft the page showed: nothing else leaves. Two taps at once are one send.
export function sendReport(env: Env, key: string): Promise<SendResult> {
  const which = `${oteaHome(env)}|${key}`;
  const running = sending.get(which);
  if (running) return running;
  const made = send(env, key).finally(() => sending.delete(which));
  sending.set(which, made);
  return made;
}

async function send(env: Env, key: string): Promise<SendResult> {
  const url = reportsUrl(env);
  if (!url) return { outcome: 'unavailable' };
  const code = read<Invitation>(env, INVITATION_FILE)?.code;
  if (!code) return { outcome: 'not_invited' };
  const kept = read<Kept>(env, DRAFT_FILE);
  if (!kept || kept.key !== key) return { outcome: 'changed' };
  const left = kept.wait ? Math.ceil((kept.wait.until - Date.now()) / 1000) : 0;
  if (kept.wait && left > 0) return { outcome: kept.wait.outcome, retryAfter: left };
  const result = await postReport(url, code, kept.key, kept.bytes);
  // The draft or the invitation may be another by now: only what was sent is touched.
  const still = read<Kept>(env, DRAFT_FILE)?.key === key;
  if (result.outcome === 'sent') {
    if (still) erase(env, DRAFT_FILE);
  } else if (result.outcome === 'revoked') {
    const now = read<Invitation>(env, INVITATION_FILE);
    if (now?.code === code) {
      write(env, INVITATION_FILE, { name: now.name } satisfies Invitation);
    }
  } else if (still && 'retryAfter' in result && result.retryAfter) {
    const wait = { outcome: result.outcome, until: Date.now() + result.retryAfter * 1000 };
    write(env, DRAFT_FILE, { key: kept.key, bytes: kept.bytes, wait } satisfies Kept);
  }
  return result;
}
