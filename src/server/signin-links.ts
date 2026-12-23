import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SignInUse } from '../core/sign-in-agents.ts';

// A sign-in link a command prints for a person (or the agent that relays it) when it does not open a
// browser itself: it works once, for ten minutes, and is worth nothing after that. The long-lived
// key (ui-token) stays in the Otea home; it is never what a transcript or a log keeps.
//
// The command and the server are two processes of one Otea home, so a link is a file there: named by
// the hash of its token (a stolen directory listing is no link), holding when it ends and, on a
// second line, what it was made for when that is no browser.
export const SIGNIN_DIR = 'signin-links';
export const SIGNIN_LINK_LIFETIME_MS = 10 * 60 * 1000;

const LINK_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const USED_SUFFIX = '.used';

const fileOf = (home: string, link: string) =>
  join(home, SIGNIN_DIR, createHash('sha256').update(link).digest('hex'));

// A link another process is writing right now (the file exists a moment before its end time is in
// it) is no ended link: an empty or unparsable file that young is left alone.
const WRITING_MS = 5_000;

const APP_MARK = /^app ([A-Za-z0-9-]{1,64})$/;

// When a link's file says it ends, and what for.
function linkFile(path: string): { endsAt: number; use: SignInUse } {
  const [first = '', mark = ''] = readFileSync(path, 'utf8').split('\n');
  const instance = APP_MARK.exec(mark)?.[1];
  return {
    endsAt: Number(first),
    use:
      instance !== undefined
        ? { as: 'app', instance }
        : { as: mark === 'command' ? 'command' : 'browser' },
  };
}

// Links that ended are cleared as a new one is issued.
function sweep(home: string, now: number): void {
  const dir = join(home, SIGNIN_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      const { endsAt } = linkFile(path);
      if (Number.isFinite(endsAt) && endsAt > 0) {
        if (endsAt <= now) rmSync(path, { force: true });
      } else if (Date.now() - statSync(path).mtimeMs >= WRITING_MS) {
        rmSync(path, { force: true });
      }
    } catch {
      // Redeemed or swept by another process in between.
    }
  }
}

export function issueSignInLink(
  home: string,
  now = Date.now(),
  use: SignInUse = { as: 'browser' },
): string {
  mkdirSync(join(home, SIGNIN_DIR), { recursive: true, mode: 0o700 });
  sweep(home, now);
  const link = randomBytes(32).toString('base64url');
  const mark = use.as === 'app' ? `app ${use.instance}\n` : use.as === 'command' ? 'command\n' : '';
  writeFileSync(fileOf(home, link), `${now + SIGNIN_LINK_LIFETIME_MS}\n${mark}`, { mode: 0o600 });
  return link;
}

// The links still waiting are taken away: a new key leaves none that signs in (server.ts).
export function clearSignInLinks(home: string): void {
  rmSync(join(home, SIGNIN_DIR), { recursive: true, force: true, maxRetries: 5 });
}

// The id of a session in its cookie, `name=b….secret`; a cookie that holds anything else (the key
// itself, from a server older than sessions) has none.
const SESSION_ID = /=(b[0-9a-f]{12})\./;

// Signs a program of this home in on its server, as a browser does with a link: the cookie of the
// session it got (`name=value`). `agent` is what the person reads the session's system from, and
// `use` what it is listed as. The key is not sent; call it only to a server that has shown it holds
// it (cli/probe.ts). A cookie that is no session is never handed back, so it is never sent again.
export async function signInByLink(
  origin: string,
  home: string,
  agent: string,
  use?: SignInUse,
): Promise<string> {
  const response = await fetch(`${origin}/auth?token=${issueSignInLink(home, Date.now(), use)}`, {
    redirect: 'manual',
    headers: { 'user-agent': agent },
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
  if (response.status !== 302 || !cookie || !SESSION_ID.test(cookie))
    throw new SignInRefused(response.status);
  return cookie;
}

export class SignInRefused extends Error {
  constructor(status: number) {
    super(
      `it did not sign this program in (HTTP ${status}). If it is from an older Otea, end it with otea serve stop (add --force if it will not), then start Otea again`,
    );
  }
}

// Ends the session a program signed in with, once it is done with it.
export async function endProgramSession(origin: string, cookie: string): Promise<void> {
  const id = SESSION_ID.exec(cookie)?.[1];
  if (id === undefined) return;
  try {
    const response = await fetch(`${origin}/api/browsers/${id}/close`, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5_000),
    });
    await response.body?.cancel();
  } catch {
    // Left to run out.
  }
}

// Whether `given` is a link that was issued, has not ended and was not used: it is used up by this.
// Using it up is creating a file beside the link's own that must not exist yet (the 'wx' flag): the
// file system lets exactly one caller create it, whatever the others read or remove meanwhile. Reading
// the link's file and then removing it, or renaming it, is no such thing: on Windows several
// processes can hold the same file open, and each one's remove or rename then goes through. The
// winner removes the link's file; the mark stays (and holds when the link ends, so it is swept with
// it) in case that removing fails.
export function takeSignInLink(
  home: string,
  given: string,
  now = Date.now(),
): SignInUse | undefined {
  if (!LINK_PATTERN.test(given)) return undefined;
  const path = fileOf(home, given);
  let link: ReturnType<typeof linkFile>;
  try {
    link = linkFile(path);
  } catch {
    return undefined;
  }
  try {
    writeFileSync(`${path}${USED_SUFFIX}`, `${link.endsAt}\n`, { flag: 'wx', mode: 0o600 });
  } catch {
    return undefined;
  }
  try {
    rmSync(path, { force: true });
  } catch {
    // Windows can refuse (EPERM, EBUSY) while another process still holds the file open. The link is
    // used up by the mark already, and the sweep clears the file when it ends: this sign-in goes on.
  }
  return link.endsAt > now ? link.use : undefined;
}

export function redeemSignInLink(home: string, given: string, now = Date.now()): boolean {
  return takeSignInLink(home, given, now) !== undefined;
}
