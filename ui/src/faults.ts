// The desk says to Otea's own server that it broke: a crash of the page, an error nothing caught, a
// rejection nothing handled. The server scrubs it and keeps it on the computer (app/fault-log.ts);
// nothing is shown and nothing leaves. A page sends each fault once and at most twenty, so one that
// loops floods nobody, and saying it can never be a fault of its own.
import type { ViewName } from '../../src/core/fault.ts';
import { HarnessFailed, PairingRefused, Refused, Unheard } from './api.ts';
import { apiUrl } from './base.ts';
import { routeFromHash } from './selection.ts';

const MOST_A_LOAD = 20;

// An answer, not a fault: the server's refusals, a PC that cannot be reached and a call the page
// itself cut.
function expected(error: unknown): boolean {
  if (
    error instanceof Refused ||
    error instanceof Unheard ||
    error instanceof PairingRefused ||
    error instanceof HarnessFailed
  )
    return true;
  const { name, message, status } = (error ?? {}) as {
    name?: unknown;
    message?: unknown;
    status?: unknown;
  };
  if (typeof status === 'number' && status < 500) return true;
  if (name === 'AbortError') return true;
  // What Chrome, Safari and Firefox each say of a fetch that got no answer.
  return (
    name === 'TypeError' &&
    typeof message === 'string' &&
    /^(Failed to fetch$|Load failed$|NetworkError when)/.test(message)
  );
}

function view(): ViewName {
  return window.location.pathname === '/pair' ? 'pair' : routeFromHash(window.location.hash).view;
}

export function faultReporter(): (error: unknown) => void {
  const sent = new Set<string>();
  return (error) => {
    try {
      if (error === null || error === undefined || expected(error)) return;
      const { name, message, stack } = error as Partial<Error>;
      const body = {
        name: String(name ?? 'ThrownValueError').slice(0, 100),
        message: String(message ?? '').slice(0, 1000),
        stack: String(stack ?? '').slice(0, 8000),
        view: view(),
      };
      const key = `${body.name}|${body.message}|${body.stack.slice(0, 300)}`;
      if (sent.has(key) || sent.size >= MOST_A_LOAD) return;
      sent.add(key);
      void fetch(apiUrl('/api/errors'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        // It still goes when the person reloads at once.
        keepalive: true,
      }).catch(() => {});
    } catch {
      // never a fault of its own
    }
  };
}

export const reportFault = faultReporter();

export function watchPageFaults(
  target: Pick<Window, 'addEventListener'> = window,
  report: (error: unknown) => void = reportFault,
): void {
  // An event with no error says nothing to keep (a script of another origin, ResizeObserver).
  target.addEventListener('error', (event) => report((event as ErrorEvent).error));
  target.addEventListener('unhandledrejection', (event) =>
    report((event as PromiseRejectionEvent).reason),
  );
}
