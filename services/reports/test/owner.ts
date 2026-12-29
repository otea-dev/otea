// What the owner does to get in, through the Worker's fetch as the pages do it.

import { readFileSync } from 'node:fs';
import { admin, type Run } from '../admin.ts';
import { createWorker } from '../src/app.ts';
import { type Authenticator, authenticator } from './authenticator.ts';
import { environment, fakeGitHub } from './stand-ins.ts';

export const HOST = 'panel.example';
export const ORIGIN = `https://${HOST}`;

export interface Ask {
  // Sent as a write when there is one.
  body?: unknown;
  cookie?: string | null;
  headers?: Record<string, string>;
  host?: string;
  method?: string;
}

export function service() {
  const world = environment();
  const github = fakeGitHub();
  let now = Date.now();
  const served: string[] = [];
  Object.assign(world.env, {
    ADMIN_HOST: HOST,
    ASSETS: {
      fetch: async (request: Request) => {
        const name = new URL(request.url).pathname;
        served.push(name);
        return new Response(readFileSync(new URL(`../admin-ui${name}`, import.meta.url)));
      },
    },
  });
  const worker = createWorker({ send: github.send, now: () => now });

  // Signed in with `owner.cookie` unless told otherwise.
  const owner: { cookie: string | null } = { cookie: null };
  const raw = (path: string, ask: Ask = {}) => {
    const { body, host = HOST, method, cookie = owner.cookie } = ask;
    const headers = new Headers(
      body === undefined ? {} : { 'content-type': 'application/json', origin: ORIGIN },
    );
    for (const [name, value] of Object.entries(ask.headers ?? {})) headers.set(name, value);
    if (cookie) headers.set('cookie', cookie);
    return worker.fetch(
      new Request(`https://${host}${path}`, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      world.env,
    );
  };
  // An auth route: its status, its answer and the cookie it set.
  const auth = async (path: string, ask: Ask = {}) => {
    const response = await raw(`/admin/auth/${path}`, ask);
    const set = response.headers.get('set-cookie');
    return {
      status: response.status,
      body: (await response.json()) as Record<string, never>,
      set,
      cookie: set?.split(';')[0] ?? null,
    };
  };

  // The real command, over this database.
  const run: Run = async (sql) => world.sqlite.prepare(sql).all() as Record<string, unknown>[];
  const accessCode = async () => {
    const lines: string[] = [];
    await admin(['access-code'], run, (line) => lines.push(line));
    return lines.at(-1) as string;
  };

  const device = () => authenticator({ rpID: HOST, origin: ORIGIN });
  const options = async (path: string, body: unknown = {}, ask: Ask = {}) =>
    (await auth(path, { ...ask, body })).body as unknown as { challenge: string };

  const setup = async (passkey: Authenticator, code?: string) => {
    const used = code ?? (await accessCode());
    const asked = await auth('setup/options', { cookie: null, body: { code: used } });
    // Refused already: there is nothing to answer.
    if (asked.status !== 200) return asked;
    const credential = passkey.register(asked.body as unknown as { challenge: string });
    return auth('setup/verify', {
      cookie: null,
      body: { code: used, name: 'Linux', credential },
    });
  };
  const signIn = async (passkey: Authenticator) => {
    const asked = await options('sign-in/options', {}, { cookie: null });
    return auth('sign-in/verify', { cookie: null, body: { credential: passkey.assert(asked) } });
  };
  const check = async (passkey: Authenticator, cookie = owner.cookie) => {
    const asked = await options('check/options', {}, { cookie });
    return auth('check/verify', { cookie, body: { credential: passkey.assert(asked) } });
  };
  const add = async (passkey: Authenticator, cookie = owner.cookie) => {
    const asked = await options('add/options', {}, { cookie });
    return auth('add/verify', {
      cookie,
      body: { name: 'iPhone', credential: passkey.register(asked) },
    });
  };

  // Registers the first passkey and stays signed in with it.
  const enter = async () => {
    const passkey = device();
    const entered = await setup(passkey);
    if (entered.status !== 200) throw new Error(`setup: ${entered.status}`);
    owner.cookie = entered.cookie;
    return passkey;
  };

  return {
    ...world,
    github,
    served,
    worker,
    owner,
    raw,
    auth,
    options,
    accessCode,
    device,
    setup,
    signIn,
    check,
    add,
    enter,
    later: (ms: number) => {
      now += ms;
    },
  };
}
