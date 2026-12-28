// An invited person's reports, under the screen: the invitation of this computer, the one draft and
// its sending. Only the server's signed-in routes call this (server/reports-api.ts): no command and
// no tool of an agent does.
//
// Both are files in the Otea home, not rows of machine.db: the code is a secret and is kept as the
// home's other secrets are (an owner-only file, as ui-token and push-keys.json), and a new machine.db
// version would make an older `otea` on the PATH refuse the whole file.
//
// The way back is here too: the person's own reports as the service last told them («Mis reportes»)
// and what of them was already told them in a new version, in two more files.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  InvitationResult,
  MyReport,
  MyReports,
  ReportContent,
  ReportDraft,
  ReportNews,
  ReportOrigin,
  ReportsState,
  SendResult,
} from '../core/reports.ts';
import { olderThan } from '../core/whats-new.ts';
import { oteaHome } from './home.ts';
import { restrictToOwner } from './owner-only.ts';
import type { Env } from './project.ts';
import {
  checkInvitation,
  type Listed,
  listReports,
  postReport,
  reportsUrl,
} from './reports-service.ts';

export const INVITATION_FILE = 'reports-invitation.json';
export const DRAFT_FILE = 'reports-draft.json';
export const MINE_FILE = 'reports-mine.json';
export const TOLD_FILE = 'reports-told.json';
export const SENT_FILE = 'reports-sent.json';

// How long a list just read answers «Mis reportes» again.
const FRESH_MS = 2 * 60_000;
// Between looks for what became of the reports, on one version: three a day at most.
export const LOOK_EVERY_MS = 8 * 60 * 60_000;

type Invitation = { name: string; code?: string };
// The draft is kept here and not on the device because this server sends it: a retry, from the desk
// or the phone, must send the same bytes under the same key, and the desk's origin (where a page
// would keep it) changes with its port. `bytes` is what leaves, as it leaves.
// `whose` is the invitation's name, in this and the two files below: one person's words and notices
// are never another's.
type Kept = {
  key: string;
  bytes: string;
  whose?: string;
  wait?: { outcome: 'too_many' | 'service'; until: number };
};
// The last one that arrived: another page that still holds it is told so, never sends it again.
type Sent = { key: string; number: number; whose: string };
// The list last read, and of whom: `who` is a hash of the code, so another invitation's list is never
// shown as this one's. `at` is when it was last read (absent: never, or something was sent since);
// `tried` and `ran` are when and at which version it was last asked.
type Mine = { who: string; at?: number; tried: number; ran: string; reports: MyReport[] };
// The reports already told in a new version, and the last version that told some.
type Told = { numbers: number[]; version: string; whose?: string };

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

export function reportsState(env: Env, origin: ReportOrigin): ReportsState {
  if (!reportsUrl(env)) return { available: false };
  const kept = read<Invitation>(env, INVITATION_FILE);
  if (!kept) return { available: true, invited: false };
  if (!kept.code) return { available: true, invited: false, revoked: true };
  return { available: true, invited: true, name: kept.name, ...origin };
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
    for (const file of [DRAFT_FILE, SENT_FILE, TOLD_FILE]) {
      const kept = read<{ whose?: string }>(env, file);
      if (kept && kept.whose !== answer.name) erase(env, file);
    }
    write(env, INVITATION_FILE, { name: answer.name, code } satisfies Invitation, true);
  }
  return answer;
}

// Removed by hand, what was written goes too: the next person on this computer may have the same
// name. A revoke keeps it for the invitation that replaces the code. What was told is numbers alone.
export function removeInvitation(env: Env): void {
  for (const file of [INVITATION_FILE, MINE_FILE, DRAFT_FILE, SENT_FILE]) erase(env, file);
}

const nameOf = (env: Env): string | undefined => read<Invitation>(env, INVITATION_FILE)?.name;

// Kept for the person this computer is invited as, and for no one else.
function ownOf<T extends { whose?: string }>(env: Env, file: string): T | undefined {
  const kept = read<T>(env, file);
  return kept && kept.whose === nameOf(env) ? kept : undefined;
}

// The service says the invitation no longer works: its code and its list go.
function revoke(env: Env, code: string): void {
  const now = read<Invitation>(env, INVITATION_FILE);
  if (now?.code !== code) return;
  write(env, INVITATION_FILE, { name: now.name } satisfies Invitation);
  erase(env, MINE_FILE);
}

const whoOf = (code: string) => createHash('sha256').update(code).digest('hex').slice(0, 16);

// What was last read for the invitation this computer has now.
function mineOf(env: Env, code: string): Mine | undefined {
  const kept = read<Mine>(env, MINE_FILE);
  return kept?.who === whoOf(code) && Array.isArray(kept.reports) ? kept : undefined;
}

const codeOf = (env: Env): string | undefined => read<Invitation>(env, INVITATION_FILE)?.code;

const looking = new Map<string, Promise<Listed['outcome']>>();

// Asks the service for the person's reports, once however many ask at once. That it was asked is
// kept before the answer, so a service that fails is not asked again at every page.
function look(env: Env, url: string, code: string, version: string): Promise<Listed['outcome']> {
  const which = `${oteaHome(env)}|${whoOf(code)}`;
  const running = looking.get(which);
  if (running) return running;
  const before = mineOf(env, code);
  const asked: Mine = {
    ...(before ?? { who: whoOf(code), reports: [] }),
    tried: Date.now(),
    ran: version,
  };
  write(env, MINE_FILE, asked, true);
  const made = listReports(url, code)
    .then((listed) => {
      // The invitation may be another by now, or gone: nothing of this answer is kept then.
      if (codeOf(env) !== code) return listed.outcome;
      if (listed.outcome === 'revoked') revoke(env, code);
      else if (listed.outcome === 'ok')
        write(env, MINE_FILE, { ...asked, at: Date.now(), reports: listed.reports }, true);
      return listed.outcome;
    })
    .finally(() => looking.delete(which));
  looking.set(which, made);
  return made;
}

export async function myReports(env: Env, version: string): Promise<MyReports> {
  const url = reportsUrl(env);
  const code = url ? codeOf(env) : undefined;
  if (!url || !code) return { outcome: 'off' };
  const kept = mineOf(env, code);
  if (kept?.at !== undefined && Date.now() - kept.at < FRESH_MS)
    return { outcome: 'ok', reports: kept.reports, at: kept.at };
  const outcome = await look(env, url, code, version);
  if (outcome === 'revoked' || codeOf(env) !== code) return { outcome: 'off' };
  const now = mineOf(env, code);
  const reports = now?.reports ?? [];
  if (outcome === 'ok') return { outcome, reports, at: now?.at ?? Date.now() };
  return { outcome, reports, at: now?.at ?? null };
}

function newsOf(env: Env, code: string, version: string): ReportNews {
  const told = ownOf<Told>(env, TOLD_FILE);
  // Once for a version: what is closed later waits for the next one.
  if (told?.version === version) return null;
  const known = new Set(Array.isArray(told?.numbers) ? told.numbers : []);
  const reports = (mineOf(env, code)?.reports ?? [])
    .filter(
      (each) =>
        each.state === 'done' &&
        each.version !== undefined &&
        !olderThan(version, each.version) &&
        !known.has(each.number),
    )
    .map(({ number, title }) => ({ number, title }));
  return reports.length ? { version, reports } : null;
}

const inCI = (env: Env) => !!env.CI && env.CI !== '0' && env.CI !== 'false';

// What the version that runs brings of what the person reported. The service is asked rarely: the
// first time a version runs (waited for, so a page does not say «updated» and then this), then at
// most every few hours, behind the answer. Never with no invitation, never in CI, and a failure says
// nothing. `found` is called when a look behind the answer changed it.
export async function reportNews(
  env: Env,
  version: string,
  found: () => void,
): Promise<ReportNews> {
  const url = reportsUrl(env);
  const code = url ? codeOf(env) : undefined;
  if (!url || !code || inCI(env)) return null;
  const kept = mineOf(env, code);
  const newVersion = kept?.ran !== version;
  if (newVersion) await look(env, url, code, version);
  else if (Date.now() - kept.tried >= LOOK_EVERY_MS) {
    const before = JSON.stringify(newsOf(env, code, version));
    void look(env, url, code, version).then(() => {
      if (JSON.stringify(newsOf(env, code, version)) !== before) found();
    });
  }
  return codeOf(env) === code ? newsOf(env, code, version) : null;
}

// The person saw these: they are not told again, and this version tells no more.
export function toldNews(env: Env, version: string, numbers: readonly number[]): void {
  const told = ownOf<Told>(env, TOLD_FILE);
  const all = new Set([...(Array.isArray(told?.numbers) ? told.numbers : []), ...numbers]);
  const whose = nameOf(env);
  write(env, TOLD_FILE, {
    numbers: [...all].slice(-500),
    version,
    ...(whose ? { whose } : {}),
  } satisfies Told);
}

export function reportDraft(env: Env): ReportDraft | null {
  const kept = ownOf<Kept>(env, DRAFT_FILE);
  return kept ? { ...(JSON.parse(kept.bytes) as ReportContent), key: kept.key } : null;
}

// The same content keeps its key; any other content is another report, with a new one.
export function saveDraft(env: Env, content: ReportContent): ReportDraft {
  const bytes = JSON.stringify(content);
  const before = ownOf<Kept>(env, DRAFT_FILE);
  const key = before?.bytes === bytes ? before.key : randomUUID();
  const whose = nameOf(env);
  if (before?.bytes !== bytes)
    write(env, DRAFT_FILE, { key, bytes, ...(whose ? { whose } : {}) } satisfies Kept);
  return { ...content, key };
}

// Only the draft the page names: a newer one, from another device, stays.
export function discardDraft(env: Env, key: string): void {
  if (read<Kept>(env, DRAFT_FILE)?.key === key) erase(env, DRAFT_FILE);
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
  const code = codeOf(env);
  if (!code) return { outcome: 'not_invited' };
  const sent = ownOf<Sent>(env, SENT_FILE);
  if (sent?.key === key) return { outcome: 'sent', number: sent.number };
  const kept = ownOf<Kept>(env, DRAFT_FILE);
  if (!kept || kept.key !== key) return { outcome: 'changed' };
  const left = kept.wait ? Math.ceil((kept.wait.until - Date.now()) / 1000) : 0;
  if (kept.wait && left > 0) return { outcome: kept.wait.outcome, retryAfter: left };
  const result = await postReport(url, code, kept.key, kept.bytes);
  // The draft or the invitation may be another by now: only what was sent is touched.
  const still = read<Kept>(env, DRAFT_FILE)?.key === key;
  if (result.outcome === 'sent') {
    if (kept.whose && kept.whose === nameOf(env))
      write(env, SENT_FILE, { key, number: result.number, whose: kept.whose } satisfies Sent);
    if (still) erase(env, DRAFT_FILE);
    // The list lacks this one now: the next «Mis reportes» reads it again.
    const mine = mineOf(env, code);
    if (mine) {
      const { at: _, ...stale } = mine;
      write(env, MINE_FILE, stale, true);
    }
  } else if (result.outcome === 'revoked') {
    revoke(env, code);
  } else if (still && 'retryAfter' in result && result.retryAfter) {
    const wait = { outcome: result.outcome, until: Date.now() + result.retryAfter * 1000 };
    write(env, DRAFT_FILE, { ...kept, wait } satisfies Kept);
  }
  return result;
}
