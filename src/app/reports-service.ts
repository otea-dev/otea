// The only calls Otea's server makes to the reports service (services/reports). Nothing here logs,
// and no answer's or error's words are passed on: the invitation code travels in a header.
import {
  type InvitationResult,
  type MyReport,
  REPORT_STANDINGS,
  type SendResult,
} from '../core/reports.ts';
import { VERSION } from '../core/whats-new.ts';
import type { Env } from './project.ts';

// The deployed Worker (services/reports/README.md, «Set it up»). Empty, the feature reads as not
// available and nothing of it is shown.
const REPORTS_URL = 'https://otea-reports.otea-reports.workers.dev';

// OTEA_REPORTS_URL is for tests only: it takes a stand-in on this computer and nothing else, so it
// can never send a code anywhere. Set to anything else there is no service, never the real one.
export function reportsUrl(env: Env): string | undefined {
  const test = env.OTEA_REPORTS_URL;
  if (test) return /^http:\/\/127\.0\.0\.1:\d+$/.test(test) ? test : undefined;
  return REPORTS_URL || undefined;
}

const CHECK_MS = 15_000;
// Longer than the service's usual work (up to eleven calls to GitHub). Giving up is safe: a retry
// has the same key and bytes.
const SEND_MS = 60_000;

const NOT_REACHED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

type Answer =
  | { status: number; body: Record<string, unknown>; retryAfter: number | undefined }
  // `offline` only when the request surely never left; any other failure may have arrived.
  | { failed: 'offline' | 'service' };

// The longest answer there is, fifty titles of 72 characters, is under 20 KiB.
const MOST = 64 * 1024;

// The answer's words, or a failure past MOST: what answers is not trusted to stop.
async function text(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    // Leaving the loop cancels the stream.
    if (size > MOST) throw new Error('too long');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function call(url: string, code: string, ms: number, init: RequestInit): Promise<Answer> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${code}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(ms),
    });
    const said = await text(response);
    let body: unknown;
    try {
      body = JSON.parse(said);
    } catch {}
    const seconds = Number(response.headers.get('retry-after') ?? '');
    return {
      status: response.status,
      body: typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {},
      retryAfter: Number.isInteger(seconds) && seconds > 0 ? Math.min(seconds, 86_400) : undefined,
    };
  } catch (error) {
    const cause = (error as { cause?: { code?: unknown; errors?: { code?: unknown }[] } }).cause;
    const reason = String(cause?.code ?? cause?.errors?.[0]?.code ?? '');
    return { failed: NOT_REACHED.has(reason) ? 'offline' : 'service' };
  }
}

const later = <T extends 'too_many' | 'service'>(outcome: T, retryAfter: number | undefined) => ({
  outcome,
  ...(retryAfter ? { retryAfter } : {}),
});

const gone = (body: Record<string, unknown>) =>
  body.error === 'code_revoked' || body.error === 'code_refused';

export async function checkInvitation(base: string, code: string): Promise<InvitationResult> {
  const answer = await call(`${base}/v1/invitation`, code, CHECK_MS, { method: 'GET' });
  if ('failed' in answer) return { outcome: answer.failed };
  const { status, body, retryAfter } = answer;
  if (status === 200 && body.active === true && typeof body.name === 'string') {
    return { outcome: 'saved', name: body.name.slice(0, 40) };
  }
  if (status === 400 && body.error === 'code_mistyped') return { outcome: 'mistyped' };
  if (status === 401 && gone(body)) return { outcome: 'refused' };
  return later(status === 429 ? 'too_many' : 'service', retryAfter);
}

export type Listed =
  { outcome: 'ok'; reports: MyReport[] } | { outcome: 'offline' | 'revoked' | 'service' };

// Read field by field: what does not have the shape is left out, never drawn.
function readReport(raw: unknown): MyReport[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const { number, title, state, version, reply } = raw as Record<string, unknown>;
  const known = REPORT_STANDINGS.find((name) => name === state);
  if (!Number.isInteger(number) || typeof title !== 'string' || !known) return [];
  const said = typeof version === 'string' && VERSION.test(version) ? version : undefined;
  const dated = known === 'done' || known === 'in_progress';
  return [
    {
      number: number as number,
      title: title.slice(0, 80),
      state: known,
      ...(dated && said ? { version: said } : {}),
      ...(typeof reply === 'string' && reply.trim() ? { reply: reply.slice(0, 1000) } : {}),
    },
  ];
}

// The caller's own reports, newest first, as the service gives them (at most 50).
export async function listReports(base: string, code: string): Promise<Listed> {
  const answer = await call(`${base}/v1/reports`, code, CHECK_MS, { method: 'GET' });
  if ('failed' in answer) return { outcome: answer.failed };
  const { status, body } = answer;
  if (status === 401 && gone(body)) return { outcome: 'revoked' };
  if (status !== 200 || !Array.isArray(body.reports)) return { outcome: 'service' };
  return { outcome: 'ok', reports: body.reports.slice(0, 50).flatMap(readReport) };
}

export async function postReport(
  base: string,
  code: string,
  key: string,
  bytes: string,
): Promise<SendResult> {
  const answer = await call(`${base}/v1/reports`, code, SEND_MS, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: bytes,
  });
  if ('failed' in answer) return { outcome: answer.failed };
  const { status, body, retryAfter } = answer;
  if ((status === 200 || status === 201) && Number.isInteger(body.number)) {
    return { outcome: 'sent', number: body.number as number };
  }
  if (status === 401 && gone(body)) return { outcome: 'revoked' };
  if (status === 429) return later('too_many', retryAfter);
  if (status === 400 || status === 413 || (status === 409 && body.error !== 'in_progress')) {
    return { outcome: 'refused' };
  }
  return later('service', retryAfter);
}
