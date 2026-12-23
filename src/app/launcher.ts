import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

// How what Otea writes for later (an MCP entry, a hook) runs this Otea again. A checkout runs on the
// system's Node; the desktop app runs its own CLI on its Electron as Node (ELECTRON_RUN_AS_NODE), the
// way VS Code's `code` does, so a machine with the app needs no Node.
export type Launcher = {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
};

// `electron` is process.versions.electron: set only when Electron runs the CLI.
export type Runtime = { execPath: string; electron?: string | undefined };

export function oteaLauncher(main: string, runtime: Runtime): Launcher {
  if (runtime.electron === undefined) {
    return { command: 'node', args: ['--disable-warning=ExperimentalWarning', main] };
  }
  // The same flag as on Node: Node's notice that type stripping and node:sqlite are experimental
  // stays out of what a person or an agent reads.
  return {
    command: runtime.execPath,
    args: ['--disable-warning=ExperimentalWarning', main],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}

// Whether path is a file this computer can run: any file on Windows (PATHEXT picks the ending), an
// executable one elsewhere.
function runnable(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== 'win32') accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// The otea command on $PATH (npm link, an installed package), as a harness starts it, so what the
// agent adds survives a checkout that moves; undefined when no otea is there. A harness on Windows
// starts the .cmd shim npm puts there only through cmd /c, as it does npx.
export function pathLauncher(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): Launcher | undefined {
  return findOnPath(env, platform)?.launcher;
}

// The otea on $PATH: how a harness starts it, and the file that answers to the name.
export function findOnPath(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): { launcher: Launcher; file: string } | undefined {
  const windows = platform === 'win32';
  const dirs = (env.PATH ?? env.Path ?? '').split(windows ? ';' : ':').filter(Boolean);
  const endings = windows
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  for (const dir of dirs) {
    for (const ending of endings) {
      const file = join(dir, `otea${ending}`);
      if (!runnable(file, platform)) continue;
      const launcher: Launcher = /^\.(bat|cmd)$/i.test(ending)
        ? { command: 'cmd', args: ['/c', 'otea'] }
        : { command: 'otea', args: [] };
      return { launcher, file };
    }
  }
  return undefined;
}

// The folder of the nearest package.json at or above dir, as the disk spells it.
function packageRoot(dir: string): string | undefined {
  for (let at = realpathSync(dir); ; at = dirname(at)) {
    if (existsSync(join(at, 'package.json'))) return at;
    if (dirname(at) === at) return undefined;
  }
}

// The Otea install a command file belongs to: the package root of the file's real path (an npm
// symlink to bin/otea.mjs), of the package an npm .cmd shim names, or of the `otea` folder next to
// the desktop app's resources/bin. Undefined when it cannot be told.
export function installRoot(file: string): string | undefined {
  try {
    const real = realpathSync(file);
    const dir = dirname(real);
    const app = join(dir, '..', 'otea');
    if (existsSync(join(app, 'package.json'))) return realpathSync(app);
    if (/\.(bat|cmd)$/i.test(real) && statSync(real).size < 8192) {
      if (/node_modules[\\/]@otea[\\/]cli/.test(readFileSync(real, 'utf8'))) {
        const named = join(dir, 'node_modules', '@otea', 'cli');
        if (existsSync(join(named, 'package.json'))) return realpathSync(named);
      }
      return undefined;
    }
    return packageRoot(dir);
  } catch {
    return undefined;
  }
}

// The install the code at `main` runs from.
export function runningRoot(main: string): string | undefined {
  try {
    return packageRoot(dirname(main));
  } catch {
    return undefined;
  }
}

// The version a package.json at an install's root names, or none when it cannot be read.
export function installVersion(root: string | undefined): string | undefined {
  if (root === undefined) return undefined;
  try {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

const samePath = (a: string, b: string, platform: NodeJS.Platform) =>
  platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

// The otea on $PATH next to the one running: where it is, which install it belongs to and its
// version, and whether it is the running one. Undefined when no otea is on the PATH.
export type PathInstall = {
  file: string;
  root: string | undefined;
  version: string | undefined;
  same: boolean;
};

export function pathInstallOf(
  found: { file: string; root: string | undefined } | undefined,
  running: string | undefined,
  platform: NodeJS.Platform = process.platform,
): PathInstall | undefined {
  if (found === undefined) return undefined;
  return {
    file: found.file,
    root: found.root,
    version: installVersion(found.root),
    same:
      found.root !== undefined && running !== undefined && samePath(found.root, running, platform),
  };
}

export function pathInstall(
  env: Readonly<Record<string, string | undefined>>,
  running: string | undefined,
  platform: NodeJS.Platform = process.platform,
): PathInstall | undefined {
  const found = findOnPath(env, platform);
  return pathInstallOf(
    found && { file: found.file, root: installRoot(found.file) },
    running,
    platform,
  );
}

// What a person needs to tell two Otea installs apart: this one (its version and folder) and the
// otea the PATH finds, said in a few lines. Under `otea version`, and after the error of a
// database a newer Otea made.
export function installLines(
  version: string,
  running: string | undefined,
  onPath: PathInstall | undefined,
): string[] {
  const here = `This is Otea ${version}${running === undefined ? '' : `, run from ${running}`}.`;
  if (onPath === undefined) return [here, 'No otea command is on your PATH.'];
  const named = `${onPath.file}${onPath.version === undefined ? '' : ` (Otea ${onPath.version})`}`;
  return [
    here,
    onPath.same
      ? `It is the otea your PATH finds: ${named}.`
      : `The otea on your PATH is another install: ${named}.`,
  ];
}

// Why a database a newer Otea made cannot be opened here, and where to go: the install that
// answered, the one the PATH finds, and the way to the newer one. A build already published cannot
// say this, so only an Otea from this version on does.
export function newerDatabaseHint(
  version: string,
  running: string | undefined,
  onPath: PathInstall | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  const find = platform === 'win32' ? 'where otea' : 'which -a otea';
  return [
    ...installLines(version, running, onPath),
    `Another Otea install made this database (the desktop app, or npm in another folder): list the installs with \`${find}\` (then \`<path> --version\`), and run the newest one, or put it first on your PATH. To make this install the newest: \`npm i -g @otea/cli\` (or update the desktop app).`,
  ].join('\n');
}

// The launcher carrying an Otea home set apart ($OTEA_HOME), so what runs it later (the MCP
// server, a hook) finds the same projects; as it is without one.
export function withHome(launcher: Launcher, home: string | undefined): Launcher {
  if (home === undefined) return launcher;
  return { ...launcher, env: { ...launcher.env, OTEA_HOME: home } };
}

// A bare word or a flag goes as it is; anything else (a path) in double quotes, with the characters
// the shell reads inside them (a quote, $, a backtick, a backslash) escaped. A Windows path comes
// out with its backslashes doubled, which the shell reads back as one.
export const word = (part: string) =>
  /^(--)?[\w=.-]+$/.test(part) ? part : `"${part.replace(/(["$`\\])/g, '\\$1')}"`;

// The launcher as the start of a POSIX shell command line (git hooks, Claude Code hooks).
export function shellLine(launcher: Launcher): string {
  const env = Object.entries(launcher.env ?? {}).map(([name, value]) => `${name}=${word(value)} `);
  return `${env.join('')}${[launcher.command, ...launcher.args].map(word).join(' ')}`;
}
