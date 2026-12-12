import type { TypeView } from './types.ts';

// What `otea check` lets through for an item now, one row per gated action of its type: whether its
// state allows the action, and the states that do. The UI reads gates; it never runs them.
export type GateRow = { action: string; allowed: boolean; states: string[] };

// verdicts: the server's, when it sent them (the detail); otherwise read from the state, as the
// server derives them.
export function gateRows(
  type: TypeView | undefined,
  state: string,
  verdicts?: Readonly<Record<string, boolean>>,
): GateRow[] {
  return Object.entries(type?.gates ?? {}).map(([action, states]) => ({
    action,
    allowed: verdicts?.[action] ?? states.includes(state),
    states,
  }));
}

// The web addresses of a value that is nothing but addresses, one per line or split by spaces or
// commas (a field of sources holds several); undefined as soon as any part of it is something else,
// so one line of prose keeps the whole value as text, and a `javascript:` address is never a link.
export function externalUrls(value: string): string[] | undefined {
  const parts = value
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const urls = parts.map(externalUrl);
  return urls.length > 0 && urls.every((url) => url !== undefined) ? (urls as string[]) : undefined;
}

// A pull request as the forge links it: a URL opens it; a bare number (#482) is shown as written.
export function externalUrl(value: string): string | undefined {
  try {
    // An address has no space or line break in it: the URL parser would drop a line break and make
    // one address of two (https://a.dev/x then https://b.dev/y read as one).
    if (/\s/.test(value.trim())) return undefined;
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
