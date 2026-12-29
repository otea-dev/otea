// The three routes. The order is the cheap before the costly: the address's limit, the code's
// form, the code's limit, the database, the body, GitHub.
//
// No CORS header is ever sent: only Otea's own server calls this.

import { addressKey } from './address.ts';
import { answer, Refusal } from './answer.ts';
import type { Env } from './env.ts';
import { type Fetch, GitHub, GitHubFailure } from './github.ts';
import { readCode, sha256 } from './invitation.ts';
import { bodyOf, colourOf, inertTitle, labelsOf, marker, titleOf } from './issue.ts';
import { isPanel, panel, secured } from './panel/routes.ts';
import { LIMITS, parseReport, readBody } from './report.ts';
import { stateOf } from './state.ts';

export const REPORTS_PER_DAY = 20;
// Where the panel's host sends whoever opens its root.
const SITE = 'https://otea.lartweib.com';
// Longer than the slowest a report can be: eleven requests to GitHub (the token, each of three
// pictures and the look for one already there, three pages of issues, the new issue) of at most
// 15 s each.
const LEASE_MS = 180_000;
const DAY_MS = 24 * 60 * 60_000;
const SEEN_EVERY_MS = 60 * 60_000;

interface Invitation {
  id: number;
  name: string;
  revoked_at: number | null;
  last_used_at: number | null;
}

interface Row {
  id: string;
  fingerprint: string;
  title: string;
  created_at: number;
  issue_tried: number;
  issue_number: number | null;
}

interface Context {
  env: Env;
  github: GitHub;
  now: () => number;
}

const log = (event: Record<string, string | number>) => console.log(JSON.stringify(event));

async function invitationOf(request: Request, { env, now }: Context): Promise<Invitation> {
  const header = request.headers.get('authorization') ?? '';
  const typed = /^Bearer (.{1,100})$/.exec(header)?.[1];
  if (!typed) throw new Refusal(401, 'code_missing');
  const code = readCode(typed);
  if (!code) throw new Refusal(400, 'code_mistyped');
  const hash = await sha256(code);
  if (!(await env.LIMIT_INVITATION.limit({ key: hash })).success) {
    throw new Refusal(429, 'rate_limited', 60);
  }
  const found = await env.DB.prepare(
    'SELECT id, name, revoked_at, last_used_at FROM invitations WHERE code_hash = ?',
  )
    .bind(hash)
    .first<Invitation>();
  if (!found) throw new Refusal(401, 'code_refused');
  if (found.revoked_at !== null) throw new Refusal(401, 'code_revoked');
  if ((found.last_used_at ?? 0) < now() - SEEN_EVERY_MS) {
    await env.DB.prepare('UPDATE invitations SET last_used_at = ? WHERE id = ?')
      .bind(now(), found.id)
      .run();
  }
  return found;
}

const ROW = 'SELECT id, fingerprint, title, created_at, issue_tried, issue_number FROM reports';

// The row of this key, made if it is new and the day has room for it.
async function rowOf(
  { env, now }: Context,
  invitation: Invitation,
  key: string,
  fingerprint: string,
  title: string,
  pictures: number,
): Promise<Row> {
  const read = () =>
    env.DB.prepare(`${ROW} WHERE invitation_id = ? AND key = ?`)
      .bind(invitation.id, key)
      .first<Row>();
  let row = await read();
  if (!row) {
    // Counted and written in one statement: requests at once cannot each find room for itself.
    await env.DB.prepare(
      'INSERT INTO reports (id, invitation_id, key, fingerprint, title, created_at, pictures) ' +
        'SELECT ?, ?, ?, ?, ?, ?, ? WHERE ' +
        '(SELECT COUNT(*) FROM reports WHERE invitation_id = ? AND created_at > ?) < ? ' +
        'ON CONFLICT (invitation_id, key) DO NOTHING',
    )
      .bind(
        crypto.randomUUID(),
        invitation.id,
        key,
        fingerprint,
        title,
        now(),
        pictures,
        invitation.id,
        now() - DAY_MS,
        REPORTS_PER_DAY,
      )
      .run();
    // Also there when another request with the same key wrote it first.
    row = await read();
  }
  if (!row) throw new Refusal(429, 'daily_limit', 3600);
  if (row.fingerprint !== fingerprint) throw new Refusal(409, 'key_reused');
  return row;
}

async function send(request: Request, context: Context, invitation: Invitation) {
  const { env, github, now } = context;
  const key = request.headers.get('idempotency-key') ?? '';
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw new Refusal(400, 'key_missing');
  const raw = await readBody(request, LIMITS.body);
  const report = parseReport(new TextDecoder().decode(raw));
  const title = titleOf(report.text);
  // Of the bytes as they came, so that another report under the same key is told wherever it
  // differs. The digest is native code, under a millisecond for the largest.
  const fingerprint = await sha256(raw);
  let row = await rowOf(context, invitation, key, fingerprint, title, report.pictures.length);
  if (row.issue_number !== null) return answer(200, { number: row.issue_number });

  const lease = await env.DB.prepare(
    'UPDATE reports SET lease_until = ? WHERE id = ? AND issue_number IS NULL AND lease_until <= ?',
  )
    .bind(now() + LEASE_MS, row.id, now())
    .run();
  if (lease.meta.changes !== 1) throw new Refusal(409, 'in_progress', LEASE_MS / 1000);
  // Read again, now that it is this request's alone.
  row = (await env.DB.prepare(`${ROW} WHERE id = ?`).bind(row.id).first<Row>()) ?? row;

  // Whether an issue may exist that the database does not know of. If so the lease stays, so that
  // a retry does not look for it before GitHub has had time to show it.
  let inDoubt = false;
  const save = async (number: number) => {
    await env.DB.prepare('UPDATE reports SET issue_number = ?, lease_until = 0 WHERE id = ?')
      .bind(number, row.id)
      .run();
    return answer(201, { number });
  };
  try {
    if (row.issue_number !== null) return answer(200, { number: row.issue_number });
    if (row.issue_tried) {
      const found = await github.findIssue(marker(row.id), row.created_at);
      if (found !== undefined) return await save(found);
    }
    const year = new Date(row.created_at).getUTCFullYear();
    const paths = report.pictures.map(
      (picture, at) => `pictures/${year}/${row.id}-${at + 1}.${picture.extension}`,
    );
    const pictureUrls = paths.map(
      (path) => `https://github.com/${env.GITHUB_REPO}/blob/${env.GITHUB_BRANCH}/${path}`,
    );
    const body = bodyOf(report, { reportId: row.id, name: invitation.name, pictureUrls });
    // One at a time: two commits to a branch at once collide.
    for (const [at, picture] of report.pictures.entries()) {
      await github.putPicture(paths[at] as string, picture.base64);
    }
    // Before: a token that is not given must not leave the report in doubt, and locked.
    await github.authorize();
    await env.DB.prepare('UPDATE reports SET issue_tried = 1 WHERE id = ?').bind(row.id).run();
    inDoubt = true;
    let made: Awaited<ReturnType<GitHub['createIssue']>>;
    try {
      made = await github.createIssue(inertTitle(title), body, labelsOf(report, invitation.name));
    } catch (error) {
      if (error instanceof GitHubFailure && !error.uncertain) inDoubt = false;
      throw error;
    }
    const saved = await save(made.number);
    await github.paint(made.labels ?? [], colourOf);
    return saved;
  } catch (error) {
    if (!inDoubt) {
      await env.DB.prepare('UPDATE reports SET lease_until = 0 WHERE id = ?')
        .bind(row.id)
        .run()
        .catch(() => {});
    }
    throw error;
  }
}

async function list({ env, github }: Context, invitation: Invitation) {
  const { results } = await env.DB.prepare(
    'SELECT issue_number AS number, title FROM reports ' +
      'WHERE invitation_id = ? AND issue_number IS NOT NULL ORDER BY created_at DESC LIMIT 50',
  )
    .bind(invitation.id)
    .all<{ number: number; title: string }>();
  const states = results.length
    ? await github.states(results.map((row) => row.number))
    : new Map<number, never>();
  return answer(200, {
    reports: results.flatMap(({ number, title }) => {
      const issue = states.get(number);
      return issue ? [{ number, title, ...stateOf(issue) }] : [];
    }),
  });
}

async function route(request: Request, context: Context): Promise<Response> {
  const address = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!(await context.env.LIMIT_ADDRESS.limit({ key: addressKey(address) })).success) {
    throw new Refusal(429, 'rate_limited', 60);
  }
  const { pathname } = new URL(request.url);
  const methods =
    pathname === '/v1/reports' ? ['GET', 'POST'] : pathname === '/v1/invitation' ? ['GET'] : [];
  if (!methods.length) throw new Refusal(404, 'not_found');
  if (!methods.includes(request.method)) throw new Refusal(405, 'method_not_allowed');
  const invitation = await invitationOf(request, context);
  if (pathname === '/v1/invitation') {
    return answer(200, { active: true, name: invitation.name });
  }
  return request.method === 'POST' ? send(request, context, invitation) : list(context, invitation);
}

export function createWorker({
  send: sendToGitHub = (url, init) => fetch(url, init),
  now = Date.now,
  panelOrigin,
}: {
  send?: Fetch;
  now?: () => number;
  // The address the panel is opened at, when it is not `https://` and its host.
  panelOrigin?: string;
} = {}) {
  const failure = (error: unknown) => {
    if (error instanceof Refusal) {
      return answer(
        error.status,
        { error: error.code },
        error.retryAfter ? { 'retry-after': String(error.retryAfter) } : {},
      );
    }
    if (error instanceof GitHubFailure) {
      log({ event: 'github_failed', step: error.step, status: error.status });
      return answer(503, { error: 'unavailable' }, { 'retry-after': '60' });
    }
    // Only the kind of error: a message could carry what somebody sent.
    log({ event: 'failed', kind: error instanceof Error ? error.name : 'unknown' });
    return answer(500, { error: 'internal' });
  };
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const owners = isPanel(url.pathname);
      const ownHost = url.hostname === env.ADMIN_HOST?.trim().toLowerCase();
      let response: Response;
      try {
        const context = { env, github: new GitHub(env, sendToGitHub, now), now };
        if (owners) response = await panel(request, url, { ...context, origin: panelOrigin });
        else if (url.pathname === '/' && ownHost) {
          response = new Response(null, { status: 302, headers: { location: `${SITE}/` } });
        } else response = await route(request, context);
      } catch (error) {
        response = failure(error);
      }
      // The browser never asks the panel's host without TLS again, for a year.
      if (ownHost) response.headers.set('strict-transport-security', 'max-age=31536000');
      return owners ? secured(response) : response;
    },
  };
}
