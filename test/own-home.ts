// A test helper or a script of this repository never works in the person's own Otea folder: it says
// so and stops before anything is opened. Without this, a script that called a helper with no
// OTEA_HOME opened the person's registry. It is in test/, which no package carries.
import { readlinkSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { msysDrive } from '../src/app/msys-path.ts';

type Env = Readonly<Record<string, string | undefined>>;

// The folder as the system has it, however it was written: links followed, the part that is not
// there yet kept under the part that is, and letter case folded (Windows and macOS take .OTEA for
// .otea, and refusing it elsewhere costs nothing).
function spelled(path: string, hops = 0): string {
  const at = resolve(msysDrive(path) ?? path);
  try {
    return realpathSync.native(at).toLowerCase();
  } catch {
    const up = dirname(at);
    if (up === at || hops > 40) return at.toLowerCase();
    try {
      // A link to what is not there yet.
      return spelled(resolve(up, readlinkSync(at)), hops + 1);
    } catch {
      return join(spelled(up, hops + 1), basename(at).toLowerCase());
    }
  }
}

// The person's home as the account has it, which no variable changes.
function accountHome(): string | undefined {
  try {
    return userInfo().homedir;
  } catch {
    return undefined;
  }
}

function personsFolders(env: Env): string[] {
  const homes = [env.HOME, env.USERPROFILE, process.env.HOME, process.env.USERPROFILE];
  return [...homes, accountHome()].flatMap((home) => (home ? [spelled(join(home, '.otea'))] : []));
}

// Refuses an environment whose OTEA_HOME is missing, or is the person's own Otea folder or inside
// it. `base` is the folder a relative OTEA_HOME is read from.
export function assertOwnHome(env: Env = process.env, base: string = process.cwd()): void {
  const said = env.OTEA_HOME;
  const refuse = (why: string): never => {
    throw new Error(
      `Refused: ${why}. A test or a script never uses your own Otea folder: set OTEA_HOME to a folder of its own, such as an empty one under the system's temp folder.`,
    );
  };
  if (!said) refuse('OTEA_HOME is not set');
  else {
    const at = spelled(resolve(base, msysDrive(said) ?? said));
    if (personsFolders(env).some((own) => at === own || at.startsWith(`${own}${sep}`)))
      refuse(`OTEA_HOME (${said}) is your own Otea folder`);
  }
}
