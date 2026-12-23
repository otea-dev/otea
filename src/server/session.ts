import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  endSessionsOfAnotherKey,
  keyWindowOpen,
  openSession,
  SESSION_IDLE_MS,
  sessionLives,
  sessionOf,
} from '../app/browser-sessions.ts';
import { type Device, stillPaired } from '../app/devices.ts';
import type { SignInUse } from '../core/sign-in-agents.ts';
import { sameToken, serverProof } from './token.ts';

const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

export type Port = () => number;

export const sessionCookie = (port: number) => `otea_session_${port}`;

// A paired device's token, set once by POST /api/pair (local network or Tailscale).
export const deviceCookie = (port: number) => `otea_device_${port}`;

// Who is on the other end: this computer, a paired device, or a device that has not paired yet (it
// only reaches the pairing screen). A device comes through a phone transport: `address` is what its
// pairing attempts are counted by, and `secure` says it came over HTTPS (Tailscale).
export type Client =
  | { kind: 'local' }
  | { kind: 'device'; device: Device; address: string; secure: boolean }
  | { kind: 'unpaired'; address: string; secure: boolean };

export type OteaEnv = { Variables: { client: Client } };

export const LOCAL: Client = { kind: 'local' };

export function clientOf(c: Context): Client {
  return (c.get('client') as Client | undefined) ?? LOCAL;
}

const BAD_LINK = `<!doctype html>
<meta charset="utf-8">
<title>Otea</title>
<p>This sign-in link is not valid for this Otea server. Run <code>otea open</code> in a project folder to open the UI with a fresh link, or <code>otea open --no-open</code> to print one to open by hand. If an older Otea brought you here, update it first.</p>
`;

export type Session = {
  // Reads the API: this computer's signed-in browser, or a paired device. A request from this
  // computer without the sign-in cookie is no one's yet: another program or another local user.
  canRead(c: Context): boolean;
  // Acts on items: this computer's signed-in browser, or a paired device.
  canWrite(c: Context): boolean;
  // Shows the pairing code and pairs or revokes devices: this computer's signed-in browser only.
  canManageDevices(c: Context): boolean;
  // Changes how the project is set up (its paths, presets and blueprint): this computer's
  // signed-in browser only. A paired device works on items; it does not reconfigure the project.
  canConfigure(c: Context): boolean;
  // Whether the home's key itself is still taken (app/browser-sessions.ts).
  takesKey(): boolean;
  // Signs this browser in: the session it holds already, or a new one.
  signIn(c: Context, use?: SignInUse): void;
  // Keeps this browser signed in for a month more, and hands back its session's id. One still holding
  // the home's key, from before each had a session, is given one now while that is still taken; past
  // it the cookie is removed.
  renew(c: Context): string | undefined;
  // The browser session of this request, when it has one.
  current(c: Context): string | undefined;
  // Removes this browser's cookie.
  forget(c: Context): void;
  // Whether who asks now is still signed in later: what keeps its open streams.
  keeps(c: Context): () => boolean;
};

export function session(
  token: string | undefined,
  port: Port,
  machine: DatabaseSync,
  now: () => number = Date.now,
  // `swapped`: a browser's cookie that held the key became a session. `newKey`: the home has another
  // key than the last time.
  on: { swapped?: () => void; newKey?: (() => void) | undefined } = {},
): Session {
  const takesKey = () => keyWindowOpen(machine, now());
  // The month is counted from the first run.
  takesKey();
  if (token !== undefined && endSessionsOfAnotherKey(machine, token)) on.newKey?.();
  // Moves with each swap: what was opened with the key ends, and is opened again with the session.
  // No two browsers holding the key can be told apart, so each request that swaps gets its own.
  let swaps = 0;
  const cookieOf = (c: Context) => getCookie(c, sessionCookie(port())) ?? '';
  const holdsKey = (cookie: string) => token !== undefined && sameToken(cookie, token);
  const local = (c: Context) => token !== undefined && clientOf(c).kind === 'local';
  const current = (c: Context) => (local(c) ? sessionOf(machine, cookieOf(c), now()) : undefined);
  const signedIn = (c: Context) => {
    if (!local(c)) return false;
    if (holdsKey(cookieOf(c))) return takesKey();
    return current(c) !== undefined;
  };
  const give = (c: Context, cookie: string) =>
    setCookie(c, sessionCookie(port()), cookie, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: SESSION_IDLE_MS / 1_000,
    });
  const open = (c: Context, use?: SignInUse) => {
    const agent = c.req.header('user-agent') ?? '';
    const { session, cookie } = openSession(machine, agent, now(), use);
    const swap = holdsKey(cookieOf(c));
    give(c, cookie);
    if (swap) {
      swaps++;
      on.swapped?.();
    }
    return session.id;
  };
  const forget = (c: Context) => {
    deleteCookie(c, sessionCookie(port()), { path: '/' });
  };
  return {
    canRead: (c) => clientOf(c).kind === 'device' || signedIn(c),
    canWrite: (c) => clientOf(c).kind === 'device' || signedIn(c),
    canManageDevices: signedIn,
    canConfigure: signedIn,
    takesKey,
    signIn(c, use) {
      if (current(c) === undefined) open(c, use);
    },
    renew(c) {
      const id = current(c);
      if (id !== undefined) {
        give(c, cookieOf(c));
        return id;
      }
      if (!local(c) || !holdsKey(cookieOf(c))) return undefined;
      if (takesKey()) return open(c);
      forget(c);
      return undefined;
    },
    current,
    forget,
    keeps(c) {
      const client = clientOf(c);
      if (client.kind === 'device') return () => stillPaired(machine, client.device);
      if (client.kind !== 'local') return () => true;
      const id = current(c);
      if (id !== undefined) return () => sessionLives(machine, id, now());
      if (!holdsKey(cookieOf(c))) return () => false;
      const opened = swaps;
      return () => opened === swaps && takesKey();
    },
  };
}

// What the API answers without a session or a device token: who the caller is (the UI asks before
// it knows whether it is signed in) and the two pairing calls (their own code check guards them).
// Everything else under an API path reads or writes only for a signed-in browser or a paired device.
export function isOpenApiCall(method: string, path: string): boolean {
  if (method === 'POST') return /^\/api\/pair(?:\/peek)?$/.test(path);
  return (method === 'GET' || method === 'HEAD') && /^(?:\/p\/[^/]+)?\/api\/session$/.test(path);
}

// Where a sign-in goes on to: a project's page on this server (`otea open` names the project it
// was run in), never another site; anything else lands on `/`, which opens the last project.
const PROJECT_PAGE = /^\/p\/[a-z0-9-]{1,64}\/(?:#[^\s]*)?$/;

export function nextPage(next: string | undefined): string {
  return next !== undefined && PROJECT_PAGE.test(next) ? next : '/';
}

// What `redeem` answers for a single-use link a command printed or a program made for itself
// (signin-links.ts): what it was made for, or nothing for one that signs nobody in.
export type Redeem = (given: string) => boolean | SignInUse | undefined;

// The key itself is taken only while the month after the upgrade runs (an older `otea` or desktop
// app signs in with it). Either way the browser gets a session of its own.
export function mountAuth(
  app: Hono<OteaEnv>,
  token: string | undefined,
  port: Port,
  auth: Session,
  redeem: Redeem = () => false,
): void {
  // The command line asks here whether this is its home's server (cli/probe.ts). It gives nothing
  // that signs anyone in.
  app.get('/auth/proof', (c) => {
    c.header('cache-control', 'no-store');
    const nonce = c.req.query('nonce') ?? '';
    if (clientOf(c).kind !== 'local' || token === undefined || !NONCE.test(nonce)) {
      return c.json({}, 401);
    }
    return c.json({ proof: serverProof(token, port(), nonce) });
  });
  app.get('/auth', (c) => {
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
    const given = c.req.query('token') ?? '';
    // The sign-in link is for this computer's browser; a device on the LAN pairs instead.
    const local = clientOf(c).kind === 'local';
    if (!local || token === undefined) return c.html(BAD_LINK, 401);
    const key = sameToken(given, token);
    const link = key ? undefined : redeem(given);
    if (!link && !(key && auth.takesKey())) return c.html(BAD_LINK, 401);
    auth.signIn(c, typeof link === 'object' ? link : undefined);
    return c.redirect(nextPage(c.req.query('next')), 302);
  });
}
