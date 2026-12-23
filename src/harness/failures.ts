import type { LinkFailureKind } from '../core/assistant-link.ts';
import { HIDDEN, redactSecrets } from '../core/secrets.ts';

// What a harness says when something fails, read into the kinds the page words. The patterns are what
// Claude Code, Codex and ACP agents print; a text that matches none is shown as it came.

const SIGNED_OUT =
  /not (?:logged|signed) ?in|please (?:run \/login|log ?in|sign ?in|authenticate)|authentication[ _](?:required|failed|error)|unauthori[sz]ed|invalid (?:api[ _-]?key|authentication|x-api-key)|no api key|missing (?:api key|credentials|bearer)|oauth token (?:has )?expired|\b401\b/i;

const LIMIT =
  /limit|quota|too many requests|\b429\b|billing|credit balance|insufficient[ _](?:funds|credits|quota)|overloaded|\b529\b|subscription|plan does not/i;

// Another version of the program: an option or a command it no longer has.
const UNKNOWN_SHAPE =
  /unknown (?:option|argument|command|subcommand|flag)|unrecognized (?:option|argument|subcommand)|unexpected argument|invalid choice|unsupported protocol/i;

// A password in an address, and the value given to a name that is a secret's, anywhere in a line.
const IN_ADDRESS = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const NAMED =
  /([\w-]*(?:token|secret|passw(?:or)?d|api[_-]?key|signature)["']?\s*[:=]\s*["']?)[^\s"',;&}]{8,}/gi;
const BASIC = /\bBasic\s+[A-Za-z0-9+/=]{8,}/g;

// What a program said of its failure is kept and shown, also on a paired phone: with no key, token or
// password that it printed.
export const withoutSecrets = (said: string): string =>
  redactSecrets(said)
    .replace(IN_ADDRESS, `$1${HIDDEN}@`)
    .replace(NAMED, `$1${HIDDEN}`)
    .replace(BASIC, `Basic ${HIDDEN}`);

export const isSignedOut = (said: string): boolean => SIGNED_OUT.test(said);

// A turn the service answered with a no: signed out, else refused (a limit, a plan, an outage).
export const turnFailure = (said: string): { kind: LinkFailureKind; said: string } => ({
  kind: isSignedOut(said) ? 'signed-out' : 'refused',
  said,
});

// Why a program that was starting is gone or said no.
export function startFailure(said: string): LinkFailureKind {
  if (isSignedOut(said)) return 'signed-out';
  if (UNKNOWN_SHAPE.test(said)) return 'protocol';
  return LIMIT.test(said) ? 'refused' : 'ended';
}
