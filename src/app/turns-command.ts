import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, extname, join, resolve, win32 } from 'node:path';
import { psEnv, psProgram, systemProgram } from './process-start.ts';
import { endTree, spawnWatched } from './run-tree.ts';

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

// A shim is read only when every one of its lines is one that npm (cmd-shim) or pnpm writes, whole:
// anything else says it does more than run a script, and then it is left to cmd.
const DIR = '%(?:~dp0|dp0%)\\\\';
const whole = (line: string): RegExp => new RegExp(`^@?(?:${line})$`, 'i');
const SHIM_LINES = [
  '',
  'echo off',
  'goto start',
  ':find_dp0',
  ':start',
  'set dp0=%~dp0',
  'exit /b',
  'setlocal',
  'call :find_dp0',
  '\\) else \\(',
  '\\)',
  `if exist "${DIR}node\\.exe" \\(`,
  'if not defined node_path \\(',
  `set "_prog=(?:${DIR}node\\.exe|node)"`,
  'set pathext=%pathext:;\\.js;=;%',
  'set "node_path=[^"%]*(?:;%node_path%)?"',
].map(whole);
// What cmd-shim puts before the program on the line that runs, and nothing else.
const BEFORE = '(?:endlocal & goto #_undefined_# 2>nul \\|\\| title %comspec% & )?';
const RUN = whole(
  `${BEFORE}(?:"%_prog%"|"${DIR}node\\.exe"|node)\\s+((?:--?[\\w=.,:-]+\\s+)*)"${DIR}([^"%]+)"\\s+%\\*`,
);
const NATIVE = whole(`${BEFORE}"${DIR}([^"%]+\\.exe)"\\s+%\\*`);

// What a shim of npm or pnpm runs, from its text; undefined for anything else.
export function shimTarget(text: string): Shim | undefined {
  let target: Shim | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const ran = RUN.exec(line);
    const native = ran ? null : NATIVE.exec(line);
    if (!ran && !native) {
      if (SHIM_LINES.some((known) => known.test(line))) continue;
      return undefined;
    }
    const next: Shim = ran
      ? { to: ran[2] as string, flags: (ran[1] ?? '').split(/\s+/).filter(Boolean) }
      : { to: (native as RegExpExecArray)[1] as string, flags: [] };
    // A shim may run it on two lines, one for each node: the same script both times.
    if (target && (target.to !== next.to || target.flags.join() !== next.flags.join())) {
      return undefined;
    }
    target = next;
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

// Otea's launchers run it on Electron by a variable, and mark it theirs where nobody had set it
// (desktop/bin, server/held-bin.ts): then it is not the command's. One the person set stays.
const MARK = 'OTEA_AS_NODE';
const LAUNCHERS = [MARK, 'ELECTRON_RUN_AS_NODE'];

function commandEnv(env: Env, nodePath: string | undefined): NodeJS.ProcessEnv {
  const own =
    variable(env, MARK) === '1'
      ? Object.fromEntries(
          Object.entries(env).filter(([key]) => !LAUNCHERS.includes(key.toUpperCase())),
        )
      : env;
  if (nodePath === undefined) return own as NodeJS.ProcessEnv;
  const before = variable(env, 'NODE_PATH');
  return { ...own, NODE_PATH: before ? `${nodePath};${before}` : nodePath } as NodeJS.ProcessEnv;
}

// Starts it with this process's input and output.
// At a terminal it shares this process's console and group, as with no otea between: Ctrl+C reaches
// it, and what it opens is seen. With no terminal, one that holds a turn (`held`) runs under a
// watchdog, so that nothing it starts stays running once this process is gone, however it goes.
export function startCommand(
  run: Extract<Resolved, { ok: true }>,
  {
    cwd,
    env,
    name,
    held,
    atTerminal,
  }: { cwd: string; env: Env; name: string; held: boolean; atTerminal: boolean },
): Started {
  const own = commandEnv(env, run.nodePath);
  const verbatim = run.verbatim === true;
  if (held && !atTerminal) {
    return spawnWatched(run.file, run.args, { cwd, env: own, name, verbatim });
  }
  return spawn(run.file, run.args, {
    cwd,
    env: own,
    stdio: 'inherit',
    // With no terminal there may be no console to share, and one of its own would flash.
    windowsHide: !atTerminal,
    windowsVerbatimArguments: verbatim,
  });
}

// Passes a signal on to a command the system did not send it to: the whole group of a watched one.
// Windows has none to pass.
export function passSignal(child: Started, signal: NodeJS.Signals, ownGroup: boolean): void {
  const { pid } = child;
  if (process.platform === 'win32' || pid === undefined) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(ownGroup ? -pid : pid, signal);
  } catch {
    // Ended meanwhile.
  }
}

// `pid` and the processes under it, from the system's table (macOS and Linux).
function under(pid: number): number[] {
  const ps = psProgram();
  if (ps === undefined) return [pid];
  const { stdout } = spawnSync(ps, ['-A', '-o', 'pid=,ppid='], {
    encoding: 'utf8',
    env: psEnv(),
    timeout: 5000,
    windowsHide: true,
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

// Ends the command and all it started, and nothing else, at once: by the ids of its own tree.
export function endCommand(child: Started): void {
  const { pid } = child;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    endTree(child, undefined, undefined, systemProgram('taskkill.exe'));
    return;
  }
  // Read while the tree is whole: once a parent ends, its children are no longer under it.
  for (const id of under(pid)) {
    try {
      process.kill(id, 'SIGKILL');
    } catch {
      // Ended meanwhile.
    }
  }
}
