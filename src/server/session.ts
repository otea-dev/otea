import type { Context, Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Device } from '../app/devices.ts';
import { sameToken } from './token.ts';

export type Port = () => number;

export const sessionCookie = (port: number) => `otea_session_${port}`;

// The desk's sign-in lasts 30 days, so closing the browser does not sign the person out (D-d6ea71);
// the cookie holds the home's key, and the server refuses it the moment the key is no longer its own.
export const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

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
<p>This sign-in link is not valid for this Otea server. Run <code>otea open</code> in a project folder to open the UI with a fresh link, or <code>otea open --no-open</code> to print one to open by hand.</p>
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
};

export function session(token: string | undefined, port: Port): Session {
  const signedIn = (c: Context) =>
    clientOf(c).kind === 'local' &&
    token !== undefined &&
    sameToken(getCookie(c, sessionCookie(port())) ?? '', token);
  return {
    canRead: (c) => clientOf(c).kind === 'device' || signedIn(c),
    canWrite: (c) => clientOf(c).kind === 'device' || signedIn(c),
    canManageDevices: signedIn,
    canConfigure: signedIn,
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

// `redeem` takes a single-use link a command printed in place of the key (signin-links.ts): the
// browser it signs in gets the same session as the key's.
export function mountAuth(
  app: Hono<OteaEnv>,
  token: string | undefined,
  port: Port,
  redeem: (given: string) => boolean = () => false,
): void {
  app.get('/auth', (c) => {
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
    const given = c.req.query('token') ?? '';
    // The sign-in link is for this computer's browser; a device on the LAN pairs instead.
    const local = clientOf(c).kind === 'local';
    if (!local || token === undefined) return c.html(BAD_LINK, 401);
    if (!sameToken(given, token) && !redeem(given)) return c.html(BAD_LINK, 401);
    setCookie(c, sessionCookie(port()), token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: SESSION_COOKIE_MAX_AGE,
    });
    return c.redirect(nextPage(c.req.query('next')), 302);
  });
}
