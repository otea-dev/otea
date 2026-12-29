// Everything under `/admin`: the sign-in page, the panel, their files and their API. The request
// must be for the panel's own host and be a read or a write from the panel's own page; then,
// without a session, only the sign-in page, its files and the routes that get one in are
// answered. The files are Workers static assets behind `run_worker_first` (wrangler.jsonc), so
// none is reachable without passing here.

import { addressKey } from '../address.ts';
import { answer, Refusal } from '../answer.ts';
import type { Env } from '../env.ts';
import type { GitHub } from '../github.ts';
import { readBody } from '../report.ts';
import { KEY_BYTES } from './challenges.ts';
import { createInvitation, listInvitations, revokeInvitation } from './invitations.ts';
import * as keys from './passkeys.ts';
import { listReports, picture, preview, saveReport, showReport } from './reports.ts';
import { type Session, sessionOf } from './sessions.ts';

export const isPanel = (pathname: string) =>
  pathname === '/admin' || pathname.startsWith('/admin/');

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

export function secured(response: Response): Response {
  for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
  return response;
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};

// What the sign-in page is made of: there for anyone.
const SIGN_IN_FILES = new Set([
  'signin.js',
  'passkey.js',
  'app.css',
  'icon.svg',
  'fonts/newsreader.woff2',
  'fonts/newsreader-italic.woff2',
  'fonts/schibsted-grotesk.woff2',
  'fonts/dm-mono.woff2',
]);

// The panel's own: with a session. Nothing else is asked of the assets.
const PANEL_FILES = new Set([
  'app.js',
  'dom.js',
  'logic.js',
  'list.js',
  'report.js',
  'invitations.js',
  'access.js',
]);

// The addresses of the page: one document, which reads the address.
const PAGE = /^\/admin(\/|\/invitaciones|\/comentarios\/[1-9]\d{0,8})?$/;

async function file(env: Env, url: URL, name: string): Promise<Response> {
  const found = await env.ASSETS?.fetch(new Request(new URL(`/${name}`, url)));
  if (found?.status !== 200) throw new Refusal(404, 'not_found');
  const extension = name.slice(name.lastIndexOf('.') + 1);
  return new Response(found.body, {
    headers: {
      'content-type': TYPES[extension] as string,
      // A font never changes under its name; the rest is asked for again each time.
      'cache-control': extension === 'woff2' ? 'private, max-age=31536000' : 'no-store',
    },
  });
}

export interface PanelContext {
  env: Env;
  github: GitHub;
  now: () => number;
  // The address the panel is opened at, when it is not `https://` and its host: only the script
  // that shows it on this computer gives it.
  origin?: string | undefined;
}

// A write names the page it comes from, and is JSON: neither a form nor another site can make it.
function assertOwnWrite(request: Request, url: URL): void {
  if (request.headers.get('origin') !== url.origin) throw new Refusal(403, 'bad_origin');
  const type = request.headers.get('content-type') ?? '';
  if (type.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new Refusal(415, 'bad_content_type');
  }
}

async function json(request: Request): Promise<Record<string, unknown>> {
  const raw = await readBody(request, 64 * 1024);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new Refusal(400, 'bad_request');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Refusal(400, 'bad_request');
  }
  return value as Record<string, unknown>;
}

const AUTH = '/admin/auth/';

// Getting in and out, and the passkeys. Counted by address before anything is read or computed.
async function auth(
  request: Request,
  path: string,
  { env, now }: PanelContext,
  party: keys.Party,
  key: string,
): Promise<Response> {
  const address = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!(await env.LIMIT_SIGN_IN.limit({ key: addressKey(address) })).success) {
    throw new Refusal(429, 'rate_limited', 60);
  }
  const doing: keys.Doing = { db: env.DB, now, party, key };
  const name = path.slice(AUTH.length);
  const writing = request.method === 'POST';
  if (writing) {
    if (name === 'setup/options') return keys.setupOptions(doing, await json(request));
    if (name === 'setup/verify') return keys.setup(doing, await json(request));
    if (name === 'sign-in/options') return keys.signInOptions(doing);
    if (name === 'sign-in/verify') return keys.signIn(doing, await json(request));
    if (name === 'sign-out') return keys.signOut(request, env.DB);
  }
  const session = await sessionOf(request, env.DB, now());
  if (!session) throw new Refusal(401, 'signed_out');
  const response = await (async () => {
    if (!writing) {
      if (name === 'passkeys') return keys.list(doing, session);
    } else {
      if (name === 'check/options') return keys.checkOptions(doing, session);
      if (name === 'check/verify') return keys.check(doing, session, await json(request));
      if (name === 'add/options') return keys.addOptions(doing, session);
      if (name === 'add/verify') return keys.add(doing, session, await json(request));
      if (name === 'remove') return keys.remove(doing, session, await json(request));
    }
    throw new Refusal(404, 'not_found');
  })();
  return kept(response, session);
}

// Sends the cookie again when the session's expiry has just moved on.
function kept(response: Response, session: Session): Response {
  if (session.cookie) response.headers.append('set-cookie', session.cookie);
  return response;
}

async function owners(
  request: Request,
  url: URL,
  context: PanelContext,
  writing: boolean,
): Promise<Response> {
  const { env, now } = context;
  const path = url.pathname;
  const report = /^\/admin\/api\/reports\/([1-9]\d{0,8})$/.exec(path)?.[1];
  if (writing) {
    const revoke = /^\/admin\/api\/invitations\/([1-9]\d{0,8})\/revoke$/.exec(path)?.[1];
    if (report) return saveReport(context, Number(report), await json(request));
    if (path === '/admin/api/preview') return preview(await json(request));
    if (path === '/admin/api/invitations') {
      return createInvitation(env, await json(request), now());
    }
    if (revoke) return revokeInvitation(env, Number(revoke), now());
    throw new Refusal(404, 'not_found');
  }
  if (PAGE.test(path)) return file(env, url, 'index.html');
  if (report) return showReport(context, Number(report));
  if (path === '/admin/api/reports') return listReports(context);
  if (path === '/admin/api/invitations') return listInvitations(env);
  const shot = /^\/admin\/api\/(pictures\/.+)$/.exec(path)?.[1];
  if (shot) return picture(context, shot);
  const name = path.slice('/admin/'.length);
  if (PANEL_FILES.has(name)) return file(env, url, name);
  return answer(404, { error: 'not_found' });
}

export async function panel(request: Request, url: URL, context: PanelContext): Promise<Response> {
  const { env, now } = context;
  const host = env.ADMIN_HOST?.trim().toLowerCase();
  const key = env.CHALLENGE_KEY ?? '';
  // Without its key no challenge can be told from a made-up one: no panel.
  if (!host || url.hostname !== host || new TextEncoder().encode(key).length < KEY_BYTES) {
    throw new Refusal(404, 'not_found');
  }
  const { method } = request;
  const writing = method === 'POST';
  if (!writing && method !== 'GET' && method !== 'HEAD') {
    throw new Refusal(405, 'method_not_allowed');
  }
  if (writing) assertOwnWrite(request, url);
  const path = url.pathname;
  if (path.startsWith(AUTH)) {
    const party = { id: host, origin: context.origin ?? `https://${host}` };
    return auth(request, path, context, party, key);
  }
  const asset = path.slice('/admin/'.length);
  if (!writing && SIGN_IN_FILES.has(asset)) return file(env, url, asset);
  const session = await sessionOf(request, env.DB, now());
  if (!session) {
    if (!writing && PAGE.test(path)) return file(env, url, 'signin.html');
    throw new Refusal(401, 'signed_out');
  }
  return kept(await owners(request, url, context, writing), session);
}
