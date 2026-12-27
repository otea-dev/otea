import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, extname, join, resolve, win32 } from 'node:path';
import { systemProgram } from './process-start.ts';
import { endTree } from './run-tree.ts';

// Starts the command of `otea run` as it was given: no shell, so no argument is read as anything but
// itself. On Windows a .cmd or .bat can only be run by cmd, which reads its line twice over: a shim of
// npm or pnpm is read here and its script run with node instead, and any other batch file is given
// only arguments that cmd reads as they are.

type Env = Readonly<Record<string, string | undefined>>;

export type Resolved =
  | { ok: true; file: string; args: string[]; verbatim?: boolean; nodePath?: string }
  // Nothing in `why` comes from the arguments: they may hold secrets.
  | { ok: false; code: 'not_found' | 'refused'; why: string };

export const programName = (file: string): string => {
  const name = basename(file.replaceAll('\\', '/'));
  return (name.slice(0, name.length - extname(name).length) || name).slice(0, 40);
};

// A variable of the environment, whose names Windows reads in any case.
const variable = (env: Env, name: string): string | undefined =>
  Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const RUNNABLE = ['.com', '.exe', '.bat', '.cmd'];

// The file Windows would run for `name`: in the folder it names, else on the PATH. A bare name is not
// looked for in the folder the command runs in, where anything may have been left.
function find(name: string, cwd: string, env: Env): string | undefined {
  const extensions = (variable(env, 'PATHEXT') ?? RUNNABLE.join(';'))
    .toLowerCase()
    .split(';')
    .filter((each) => RUNNABLE.includes(each));
  const given = extname(name) !== '';
  const places = /[\\/]/.test(name)
    ? [resolve(cwd, name)]
    : (variable(env, 'PATH') ?? '')
        .split(delimiter)
        .map((folder) => folder.replaceAll('"', ''))
        .filter((folder) => folder !== '')
        .map((folder) => resolve(cwd, folder, name));
  for (const place of places) {
    // As it is when it has an extension, then with each of the system's.
    const tries = [...(given ? [place] : []), ...extensions.map((each) => `${place}${each}`)];
    const found = tries.find(isFile);
    if (found !== undefined) return found;
  }
  return undefined;
}

export type Shim = { to: string; flags: string[]; nodePath?: string };

// The lines a shim may hold besides the one that runs: anything else says it does more than run a
// script, and then it is left to cmd.
const SHIM_LINE =
  /^(@?echo off|goto start|:find_dp0|:start|set dp0=%~dp0|exit \/b|@?setlocal|call :find_dp0|@?if .*\(|\) else \(|\)|@?set "?(_prog|pathext|node_path)=.*|)$/i;
const DIR = '%(?:~dp0|dp0%)\\\\';
const RUN = new RegExp(
  `(?:"%_prog%"|"${DIR}node\\.exe"|(?<![\\w."\\\\])node)\\s+((?:--?[\\w=.,:-]+\\s+)*)"${DIR}([^"%]+)"\\s+%\\*\\s*$`,
  'i',
);
const NATIVE = new RegExp(`^@?"${DIR}([^"%]+\\.exe)"\\s+%\\*\\s*$`, 'i');

// What a shim of npm (cmd-shim) or pnpm runs, from its text; undefined for anything else.
export function shimTarget(text: string): Shim | undefined {
  let target: Shim | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const ran = RUN.exec(line);
    const native = ran ? null : NATIVE.exec(line);
    if (ran) target = { to: ran[2] as string, flags: (ran[1] ?? '').split(/\s+/).filter(Boolean) };
    else if (native) target = { to: native[1] as string, flags: [] };
    else if (!SHIM_LINE.test(line) && !/^endlocal & goto/i.test(line)) return undefined;
  }
  if (target === undefined) return undefined;
  const nodePath = /^\s*@?SET "NODE_PATH=([^"%]*)"/im.exec(text)?.[1];
  return nodePath === undefined ? target : { ...target, nodePath };
}

const nodeBeside = (folder: string, cwd: string, env: Env): string | undefined =>
  isFile(join(folder, 'node.exe')) ? join(folder, 'node.exe') : find('node.exe', cwd, env);

// npm's and npx's own shims, which first ask npm where the person's newer npm is.
function npmCli(file: string, text: string, cwd: string, env: Env): [string, string] | undefined {
  const tool = /NP([MX])_CLI_JS/.test(text) ? programName(file).toLowerCase() : undefined;
  if (tool !== 'npm' && tool !== 'npx') return undefined;
  const folder = win32.dirname(file);
  const node = nodeBeside(folder, cwd, env);
  if (node === undefined) return undefined;
  const at = (root: string) => join(root, 'node_modules', 'npm', 'bin', `${tool}-cli.js`);
  const asked = spawnSync(node, [join(folder, 'node_modules', 'npm', 'bin', 'npm-prefix.js')], {
    cwd,
    env: env as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 20_000,
    windowsHide: true,
  });
  const prefix = asked.status === 0 ? asked.stdout.trim() : '';
  const script = prefix !== '' && isFile(at(prefix)) ? at(prefix) : at(folder);
  return isFile(script) ? [node, script] : undefined;
}

// What cmd reads as something other than itself even inside quotes.
const UNSAFE = /["%!\r\n]/;
// An argument in quotes; backslashes before the closing one are doubled for the program that reads it.
const quoted = (arg: string): string => `"${arg.replace(/\\+$/, (slashes) => slashes + slashes)}"`;

function batch(file: string, args: readonly string[]): Resolved {
  if (args.some((arg) => UNSAFE.test(arg)) || /[%!]/.test(file)) {
    return {
      ok: false,
      code: 'refused',
      why: `"${programName(file)}" is a batch file, which only cmd can run, and an argument (or its path) holds ", %, ! or a line break, which cmd would read as something else: run the program it starts instead (node, java, the .exe), or pass that value in a file or a variable`,
    };
  }
  return {
    ok: true,
    file: systemProgram('cmd.exe'),
    args: ['/d', '/s', '/c', `"${[file, ...args].map(quoted).join(' ')}"`],
    verbatim: true,
  };
}

export function resolveCommand(
  command: readonly string[],
  cwd: string,
  env: Env,
  platform: NodeJS.Platform = process.platform,
): Resolved {
  const [name = '', ...args] = command;
  // Elsewhere the system itself looks on the PATH and reads a script's first line.
  if (platform !== 'win32') return { ok: true, file: name, args };
  const file = find(name, cwd, env);
  if (file === undefined) {
    const there = /[\\/]/.test(name) && existsSync(resolve(cwd, name));
    return there
      ? {
          ok: false,
          code: 'refused',
          why: `Windows cannot run "${basename(name)}" without a shell: name the shell too (otea run -- powershell -File <script>, or otea run -- bash <script>)`,
        }
      : {
          ok: false,
          code: 'not_found',
          why: `no program "${basename(name)}" was found on the PATH`,
        };
  }
  const extension = extname(file).toLowerCase();
  if (extension === '.exe' || extension === '.com') return { ok: true, file, args };
  if (extension !== '.cmd' && extension !== '.bat') {
    return {
      ok: false,
      code: 'refused',
      why: `Windows cannot run "${basename(file)}" without a shell: name the shell too (otea run -- powershell -File <script>, or otea run -- bash <script>)`,
    };
  }
  let text = '';
  try {
    if (statSync(file).size <= 64 * 1024) text = readFileSync(file, 'utf8');
  } catch {
    // Left to cmd, which says what it finds.
  }
  const npm = npmCli(file, text, cwd, env);
  if (npm) return { ok: true, file: npm[0], args: [npm[1], ...args] };
  const shim = shimTarget(text);
  if (shim) {
    const folder = win32.dirname(file);
    const to = resolve(folder, shim.to);
    const nodePath = shim.nodePath === undefined ? {} : { nodePath: shim.nodePath };
    if (to.toLowerCase().endsWith('.exe') && isFile(to)) return { ok: true, file: to, args };
    const node = nodeBeside(folder, cwd, env);
    if (node !== undefined && isFile(to)) {
      return { ok: true, file: node, args: [...shim.flags, to, ...args], ...nodePath };
    }
  }
  return batch(file, args);
}

export type Started = ChildProcess;

// Starts it with this process's input and output, in this process's group: whatever ends this whole
// group, or reads and signals at the terminal, reaches the command as it would with no otea between.
export function startCommand(
  run: Extract<Resolved, { ok: true }>,
  { cwd, env }: { cwd: string; env: Env },
): Started {
  const nodePath = run.nodePath;
  const before = variable(env, 'NODE_PATH');
  return spawn(run.file, run.args, {
    cwd,
    env: (nodePath === undefined
      ? env
      : {
          ...env,
          NODE_PATH: before ? `${nodePath};${before}` : nodePath,
        }) as NodeJS.ProcessEnv,
    stdio: 'inherit',
    windowsVerbatimArguments: run.verbatim === true,
  });
}

// `pid` and the processes under it, from the system's table (macOS and Linux).
function under(pid: number): number[] {
  const { stdout } = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], {
    encoding: 'utf8',
    timeout: 5000,
  });
  const rows = String(stdout ?? '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [pid];
  for (let at = 0; at < found.length; at++) {
    for (const [child, parent] of rows) {
      if (parent === found[at] && child && !found.includes(child)) found.push(child);
    }
  }
  return found;
}

// How long a command told to stop has before it is killed.
const GRACE_MS = 5000;

// Ends the command and all it started, and nothing else: by the ids of its own tree. Windows has no
// gentle way for a program with no window, so it is ended at once; elsewhere it is told first.
export function endCommand(child: Started, signal: NodeJS.Signals): void {
  const { pid } = child;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    endTree(child);
    return;
  }
  // Read while the tree is whole: once a parent ends, its children are no longer under it.
  const ids = under(pid);
  const send = (with_: NodeJS.Signals) => {
    for (const id of ids) {
      try {
        process.kill(id, with_);
      } catch {
        // Ended meanwhile.
      }
    }
  };
  send(signal);
  const later = setTimeout(() => send('SIGKILL'), GRACE_MS);
  later.unref();
  child.once('exit', () => {
    // What it started and left behind goes with it.
    send('SIGKILL');
    clearTimeout(later);
  });
}
