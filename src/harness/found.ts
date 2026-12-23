import { execFile } from 'node:child_process';
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { posix, win32 } from 'node:path';
import { forbiddenPlace } from '../app/facts-tools.ts';
import { oteaHome } from '../app/home.ts';
import type { HarnessFound, HarnessId } from '../core/assistant-link.ts';
import { HARNESS } from './connect.ts';
import { harnessEnv } from './env.ts';

// Which agents are on this computer and how to start each without a shell. npm leaves a shim on the
// PATH (`codex.cmd` on Windows): it is read to find what it runs, and where that is a launcher that
// starts a second process, the program itself is run, so that the process Otea holds is the one that
// runs the commands. None is taken from where an agent can plant one: a relative entry of the PATH,
// the project, the Otea home, a temporary folder or a node_modules there.

export type Launch = { command: string; prefix: string[] };
export type Place = {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  arch: string;
  // The project's folder and whatever else no program may come from, besides the Otea home.
  deny?: readonly string[];
};

const here = (): Place => ({ env: process.env, platform: process.platform, arch: process.arch });

const paths = (place: Place) => (place.platform === 'win32' ? win32 : posix);

// Windows' variables are read without regard to case; a copied environment is a plain object.
function variable(place: Place, name: string): string | undefined {
  if (place.platform !== 'win32') return place.env[name];
  const key = Object.keys(place.env).find((each) => each.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : place.env[key];
}

// The PATH, then the folders installers use: a server started by the desktop app on macOS or Linux
// has a PATH with little in it.
export function searchFolders(place: Place = here()): string[] {
  const { join, delimiter, isAbsolute } = paths(place);
  const home = variable(place, 'HOME') ?? variable(place, 'USERPROFILE');
  // A relative entry is a folder of wherever this runs, which may be the project.
  const listed = (variable(place, 'PATH') ?? '')
    .split(delimiter)
    .filter((each) => isAbsolute(each));
  const usual: (string | undefined)[] = [];
  const under = (base: string | undefined, ...parts: string[]) =>
    usual.push(base ? join(base, ...parts) : undefined);
  under(home, '.local', 'bin');
  under(home, '.bun', 'bin');
  if (place.platform === 'win32') {
    under(variable(place, 'APPDATA'), 'npm');
    under(variable(place, 'LOCALAPPDATA'), 'agy', 'bin');
    under(variable(place, 'LOCALAPPDATA'), 'pnpm');
    under(variable(place, 'LOCALAPPDATA'), 'Volta', 'bin');
  } else {
    usual.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin');
    under(home, '.npm-global', 'bin');
    under(home, '.opencode', 'bin');
    under(home, '.volta', 'bin');
    const nvm = home ? join(home, '.nvm', 'versions', 'node') : undefined;
    if (nvm && existsSync(nvm))
      for (const version of readdirSync(nvm).sort().reverse())
        usual.push(join(nvm, version, 'bin'));
  }
  return [...new Set([...listed, ...usual.filter((each) => each !== undefined)])];
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const realOf = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

const denied = (place: Place): string[] => {
  const home = variable(place, 'HOME') ?? variable(place, 'USERPROFILE');
  const otea = variable(place, 'OTEA_HOME')
    ? oteaHome(place.env)
    : home && paths(place).join(home, '.otea');
  return [...(place.deny ?? []), ...(otea ? [otea] : [])];
};

// What npm installs for the whole computer lives in a node_modules of its own, which forbiddenPlace
// refuses as such: what a file of the PATH leads to is judged by the folder that holds that one, so
// that a node_modules (or a link into one) under the project or a temporary folder is still refused.
function installed(path: string, place: Place): boolean {
  return ![path, realOf(path)].some((each) => {
    const parts = each.split(/[\\/]/);
    const at = parts.findIndex((part) => part.toLowerCase() === 'node_modules');
    const holder = at < 0 ? each : parts.slice(0, at).join(paths(place).sep) || paths(place).sep;
    return forbiddenPlace(holder, denied(place));
  });
}

// What may be run: `installed`, or whatever was chosen by name (the person's own command, the folder
// given to the contract check).
type May = (path: string) => boolean;

function onPath(name: string, place: Place): string | undefined {
  const { join } = paths(place);
  const names = place.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const folder of searchFolders(place))
    for (const each of names) {
      const file = join(folder, each);
      // The file itself is in no node_modules at all (a project's .bin).
      if (isFile(file) && !forbiddenPlace(file, denied(place)) && installed(file, place))
        return file;
    }
  return undefined;
}

const head = (path: string): string => {
  const bytes = Buffer.alloc(2);
  try {
    const file = openSync(path, 'r');
    readSync(file, bytes, 0, 2, 0);
    closeSync(file);
  } catch {
    // Unreadable: taken for a program.
  }
  return bytes.toString('latin1');
};

// What a shim runs: npm's and pnpm's `.cmd` name it from `%dp0%`, their shell shims from `$basedir`.
function behind(shim: string, place: Place): string | undefined {
  const { join, dirname } = paths(place);
  const text = readFileSync(shim, 'utf8');
  const named = [...text.matchAll(/"(?:%~?dp0%?|\$basedir)[\\/]?([^"%$]+)"/g)]
    .map((match) => join(dirname(shim), (match[1] as string).replaceAll('\\', paths(place).sep)))
    .filter((target) => !/[\\/]node(\.exe)?$/i.test(target) && isFile(target));
  return named.at(-1);
}

// The folder of the package a file belongs to, and its name.
function packageOf(file: string, place: Place): { root: string; name: string } | undefined {
  const { join, dirname } = paths(place);
  for (let folder = dirname(file); folder !== dirname(folder); folder = dirname(folder)) {
    const manifest = join(folder, 'package.json');
    if (!isFile(manifest)) continue;
    try {
      const { name } = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string };
      if (name) return { root: folder, name };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const TRIPLES: Record<string, string> = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'darwin-x64': 'x86_64-apple-darwin',
  'darwin-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl',
};

// The native program inside the npm package of Codex or OpenCode, past their launcher.
function native(root: string, name: string, place: Place): string | undefined {
  const { join, dirname } = paths(place);
  const exe = place.platform === 'win32' ? '.exe' : '';
  const system = `${place.platform}-${place.arch}`;
  // The package of this system's build: inside, or beside when npm hoisted it.
  const builds = (pkg: string) => [
    join(root, 'node_modules', pkg),
    join(name.startsWith('@') ? dirname(dirname(root)) : dirname(root), pkg),
  ];
  if (name === '@openai/codex') {
    const triple = TRIPLES[system];
    if (!triple) return undefined;
    return [...builds(`@openai/codex-${system}`), root]
      .flatMap((folder) => [
        join(folder, 'vendor', triple, 'bin', `codex${exe}`),
        join(folder, 'vendor', triple, 'codex', `codex${exe}`),
      ])
      .find(isFile);
  }
  if (name === 'opencode-ai' || name === '@opencode/cli') {
    const os = place.platform === 'win32' ? `windows-${place.arch}` : system;
    return [`opencode-${os}`, `@opencode/cli-${os}`]
      .flatMap(builds)
      .map((folder) => join(folder, 'bin', `opencode${exe}`))
      .find(isFile);
  }
  return undefined;
}

// A script needs a Node to run it: the one beside it, one on the PATH, else the one running this
// (never the desktop app's Electron, which would need a variable the harness would inherit).
function nodeFor(file: string, place: Place, may: May): string | undefined {
  const { join, dirname } = paths(place);
  const beside = join(dirname(file), place.platform === 'win32' ? 'node.exe' : 'node');
  if (isFile(beside) && may(beside)) return beside;
  return onPath('node', place) ?? (process.versions.electron ? undefined : process.execPath);
}

// How to start what a file on the PATH stands for. `chosen`: it was named, not found, so where it is
// is not judged.
export function launchOf(file: string, place: Place = here(), chosen = false): Launch | undefined {
  const may: May = (path) => chosen || installed(path, place);
  let target: string | undefined = file;
  if (place.platform !== 'win32') {
    try {
      target = realpathSync(file);
    } catch {
      return undefined;
    }
  }
  const shell = /\.cmd$|\.bat$/i.test(target) || (head(target) === '#!' && isShellShim(target));
  if (shell) target = behind(target, place);
  if (!target || !may(target)) return undefined;
  const found = packageOf(target, place);
  const program = found && native(found.root, found.name, place);
  if (program) return may(program) ? { command: program, prefix: [] } : undefined;
  if (/\.[cm]?js$/i.test(target) || head(target) === '#!') {
    const node = nodeFor(file, place, may);
    return node ? { command: node, prefix: [target] } : undefined;
  }
  return { command: target, prefix: [] };
}

const isShellShim = (path: string) =>
  /^#!\s*\/(?:usr\/)?bin\/(?:env )?(?:ba)?sh\b/.test(readFileSync(path, 'utf8').slice(0, 80));

export function locate(id: HarnessId, place: Place = here()): Launch | undefined {
  if (id === 'custom') return undefined;
  const file = onPath(id, place);
  return file ? launchOf(file, place) : undefined;
}

// The person's command for another agent, split as they would type it. Quotes group; a backslash is
// a character, since it is Windows' own separator. None for a quote left open.
export function splitCommand(line: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote = '';
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = '';
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
    } else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = `${word ?? ''}${char}`;
  }
  if (quote) return undefined;
  if (word !== undefined) words.push(word);
  return words;
}

// The custom agent's program and arguments; never a shell. None when the program is not found.
export function locateCustom(
  line: string,
  place: Place = here(),
): (Launch & { args: string[] }) | undefined {
  const [program, ...args] = splitCommand(line) ?? [];
  if (!program) return undefined;
  const { join, dirname, resolve } = paths(place);
  // A path the person wrote is their choice, read from the project; a bare name is looked for as any
  // other.
  const chosen = /[\\/]/.test(program);
  const file = chosen
    ? resolve(place.deny?.[0] ?? '.', program)
    : onPath(program.replace(/\.(exe|cmd)$/i, ''), place);
  if (!file || !isFile(file)) return undefined;
  // npx's shim on Windows names its script by variables: it is where npm keeps it.
  const npx = join(dirname(file), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  const launch = /[\\/]npx\.cmd$/i.test(file) && isFile(npx) ? nodeScript(npx, place) : undefined;
  const found = launch ?? launchOf(file, place, chosen);
  return found ? { ...found, args } : undefined;
}

// npx's own script, beside an npx that was already judged.
const nodeScript = (script: string, place: Place): Launch | undefined => {
  const node = nodeFor(script, place, (path) => installed(path, place));
  return node ? { command: node, prefix: [script] } : undefined;
};

export function versionOf(
  launch: Launch,
  env: NodeJS.ProcessEnv = harnessEnv(),
): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      launch.command,
      [...launch.prefix, '--version'],
      { env, windowsHide: true, timeout: 15_000 },
      (error, out) => done(error ? undefined : /\d+\.\d+\.\d+[\w.-]*/.exec(String(out))?.[0]),
    ).stdin?.end();
  });
}

// What the page lists for one of them, and how to start it when it is here.
export async function findHarness(
  id: HarnessId,
  place: Place = here(),
): Promise<HarnessFound & { launch?: Launch }> {
  const { name, site, untried, ownPermissions, writesHome } = HARNESS[id];
  const about = {
    id,
    name,
    ...(untried ? { untried } : {}),
    ...(ownPermissions ? { ownPermissions } : {}),
    ...(writesHome ? { writesHome } : {}),
  };
  const launch = locate(id, place);
  if (!launch) return { ...about, installed: false, ...(site ? { site } : {}) };
  const version = await versionOf(launch, harnessEnv(place.env));
  return { ...about, installed: true, ...(version ? { version } : {}), launch };
}

export const findHarnesses = (place: Place = here()) =>
  Promise.all(
    (Object.keys(HARNESS) as HarnessId[])
      .filter((id) => id !== 'custom')
      .map((id) => findHarness(id, place)),
  );
