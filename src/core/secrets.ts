// What looks like a secret, in one list: the commit Otea makes never takes it (src/cli/handoff-one.ts),
// and what a check prints, and the evidence made of it, never carries it (src/app/checks-run.ts). Two
// lists would disagree, and a secret one of them lets pass would reach the review page or the history.

// The shapes of a key or a token, as a service writes them. Global, for replacing; `looksSecret`
// reads them without keeping a position.
export const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  // GitHub: personal, OAuth, user-to-server, server-to-server and refresh tokens, and fine-grained ones.
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // npm.
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  // OpenAI and Anthropic style keys (`sk-...`, `sk-ant-...`) and Stripe's (`sk_live_`, `rk_live_`, `sk_test_`).
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  // AWS access keys, Google API keys, Slack tokens.
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  // A JSON web token: three base64url parts, the first two starting as a header and a payload do.
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  // An `Authorization` value.
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
];

// Whether a line holds one of them.
export function looksSecret(text: string): boolean {
  return SECRET_SHAPES.some((shape) =>
    new RegExp(shape.source, shape.flags.replace('g', '')).test(text),
  );
}

// The assignment of a value to a name that looks like a secret (`API_TOKEN=…`, `password: …`).
export const SECRET_ASSIGNMENT =
  /^(\s*(?:export\s+)?[A-Za-z0-9_.-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY)[A-Za-z0-9_.-]*\s*[=:]\s*)(\S.*)$/gim;

export const HIDDEN = '[hidden by Otea]';

// The text with each shape, each value Otea hid from the environment, and the value of each assignment
// to a secret's name, taken out.
export function redactSecrets(text: string, hidden: readonly string[] = []): string {
  let out = text;
  for (const value of hidden) out = out.split(value).join(HIDDEN);
  for (const shape of SECRET_SHAPES) out = out.replace(shape, HIDDEN);
  return out.replace(SECRET_ASSIGNMENT, `$1${HIDDEN}`);
}

// The names of files that hold secrets: an environment file with values, a credentials file of a tool,
// a key or a certificate store, the variables or the state of an infrastructure run. By the file's own
// name and the folder it is in, never by what it holds (that is `SECRET_SHAPES`).
const SECRET_NAME =
  /^(\.env(\..+)?|\.envrc|\.netrc|_netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.htpasswd|\.dockercfg|credentials(\.[a-z]+)?|secrets?\.(json|ya?ml|toml)|id_(rsa|dsa|ecdsa|ed25519)|terraform\.tfstate(\..+)?|.+\.(pem|key|p8|p12|pfx|jks|keystore|ppk|kdbx|tfvars|tfvars\.json|tfstate))$/i;

// A folder whose files are all credentials.
const SECRET_FOLDER = /(^|\/)\.(ssh|aws|gnupg)\//i;

// What marks a file as the example of one: its names without their values, which is code.
const EXAMPLE = /\.(example|sample|template|dist|tpl|tmpl)$/i;

// Whether the file at `path` (relative, `/` or `\`) is named like a secret. `.env.example` and its
// kind are not.
export function secretFile(path: string): boolean {
  const slashed = path.replaceAll('\\', '/');
  const name = slashed.slice(slashed.lastIndexOf('/') + 1);
  if (EXAMPLE.test(name)) return false;
  return SECRET_FOLDER.test(slashed) || SECRET_NAME.test(name);
}
