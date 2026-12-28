// Everything under `/admin`: the page, its files and its API. Nothing is served before the request
// is for the panel's own host, is a read or a write from the panel's own page, and carries the
// owner's token. The files are Workers static assets behind `run_worker_first` (wrangler.jsonc),
// so none is reachable without passing here.

import { answer, Refusal } from '../answer.ts';
import type { Env } from '../env.ts';
import type { GitHub } from '../github.ts';
import { readBody } from '../report.ts';
import { type AccessConfig, accessConfig } from './access.ts';
import { createInvitation, listInvitations, revokeInvitation } from './invitations.ts';
import { listReports, picture, preview, saveReport, showReport } from './reports.ts';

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

// The files there are, by name: nothing else is asked of the assets.
const FILES = new Set([
  'app.js',
  'app.css',
  'dom.js',
  'logic.js',
  'list.js',
  'report.js',
  'invitations.js',
  'icon.svg',
  'fonts/newsreader.woff2',
  'fonts/newsreader-italic.woff2',
  'fonts/schibsted-grotesk.woff2',
  'fonts/dm-mono.woff2',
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
  check: (request: Request, config: AccessConfig) => Promise<void>;
}

// A write names the page it comes from, and is JSON: neither a form nor another site can make it.
function assertOwnWrite(request: Request, url: URL): void {
  if (request.headers.get('origin') !== url.origin) throw new Refusal(403, 'bad_origin');
  const type = request.headers.get('content-type') ?? '';
  if (type.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new Refusal(415, 'bad_content_type');
  }
}

async function json(request: Request): Promise<unknown> {
  const raw = await readBody(request, 64 * 1024);
  try {
    return JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new Refusal(400, 'bad_request');
  }
}

export async function panel(request: Request, url: URL, context: PanelContext): Promise<Response> {
  const { env, now, check } = context;
  const config = accessConfig(env);
  if (!config || url.hostname !== config.host) throw new Refusal(404, 'not_found');
  const { method } = request;
  const writing = method === 'POST';
  if (!writing && method !== 'GET' && method !== 'HEAD') {
    throw new Refusal(405, 'method_not_allowed');
  }
  if (writing) assertOwnWrite(request, url);
  await check(request, config);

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
  if (FILES.has(name)) return file(env, url, name);
  return answer(404, { error: 'not_found' });
}
