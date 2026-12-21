import { execFileSync } from 'node:child_process';

// The environment git runs in when Otea itself acts in the person's name with nobody at a keyboard to
// answer it: a landing, the fetch at a claim, the server's looks at the remote. (What an agent's own
// command runs keeps the environment it always had: its harness may supply an askpass helper, and a
// push it makes is its own.) It never opens a prompt of any kind: git asks for no
// password on a terminal, the credential manager (Git Credential Manager on Windows, macOS and Linux)
// opens no window, and ssh asks for no passphrase or host confirmation (BatchMode) and starts no askpass
// program. What cannot be done without a question fails, saying so, and is the person's to settle.
//
// The person's own configuration stays theirs: a `core.sshCommand` they set, or a GIT_SSH_COMMAND or
// GIT_SSH in the environment, is run as they wrote it (Otea cannot tell what one will ask), and so are
// the hooks and the settings of the repository (docs/security.md says so).

export function quietGitEnv(
  cwd: string,
  base: NodeJS.ProcessEnv = process.env,
  config: (cwd: string) => string | undefined = sshCommandOf,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    SSH_ASKPASS_REQUIRE: 'never',
    // An askpass program (the environment's, `core.askPass`, ssh's) is a window or a prompt: an empty
    // GIT_ASKPASS is set, so git asks none of them (it reads an empty one as «none», and does not go on
    // to core.askPass or SSH_ASKPASS), and a prompt it cannot ask is a refusal that says so.
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  };
  if (env.GIT_SSH_COMMAND === undefined && env.GIT_SSH === undefined) {
    const own = config(cwd);
    if (own === undefined || own === '') env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  }
  return env;
}

// What was read of a folder lately: git is asked once in a while, not before each of its commands.
const KEPT_MS = 30_000;
const kept = new Map<string, { at: number; value: string | undefined }>();

// The `core.sshCommand` of the repository at `cwd`, or undefined when it sets none.
function sshCommandOf(cwd: string): string | undefined {
  const known = kept.get(cwd);
  if (known !== undefined && Date.now() - known.at < KEPT_MS) return known.value;
  const value = readSshCommand(cwd);
  if (kept.size > 200) kept.clear();
  kept.set(cwd, { at: Date.now(), value });
  return value;
}

function readSshCommand(cwd: string): string | undefined {
  try {
    return execFileSync('git', ['config', '--get', 'core.sshCommand'], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim();
  } catch {
    return undefined;
  }
}
