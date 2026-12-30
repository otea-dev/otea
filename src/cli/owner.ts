import { basename } from 'node:path';
import { ownerGone, processAlive } from '../app/presence.ts';
import { differentProcess } from '../app/process-start.ts';
import { gitPsFor } from './git-ps.ts';
import { type RawListing, readListing, readRaw } from './listing.ts';
import { STARTED_BY } from './started-by.ts';

// `command`: the command line, when the system says it (Windows does): npm and npx are node
// programs there, told from the harness only by it.
export type ProcessRow = {
  pid: number;
  parent: number;
  name: string;
  path?: string;
  command?: string;
  // When it started (epoch ms; to the millisecond on Windows, to the second where `ps` says it),
  // when the system says it: a process id handed out again is another process. Windows hands ids
  // out within a second, so a start time to the second cannot tell a parent that ended from the
  // process that took its id in the same second as the child's start.
  started?: number;
};

// The programs that only run a command for someone else: a harness runs `otea` through them (its
// shell, npm's sh or cmd shim), and on Windows they outlive the harness that started them.
const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh']);
for (const shell of ['ash', 'busybox', 'csh', 'tcsh', 'mksh', 'yash', 'nu', 'elvish', 'xonsh']) {
  SHELLS.add(shell);
}

export const isShell = (name: string) =>
  SHELLS.has(
    basename(name.replaceAll('\\', '/'))
      .toLowerCase()
      .replace(/\.exe$/, ''),
  );

// The process that started `row`, when the table says so and it can be: a parent that started after
// its child is a process id handed out again, not the child's parent (Windows keeps the parent id of
// a process whose parent ended, and hands the id out within seconds), so the real one is gone.
export function parentOf(
  byPid: ReadonlyMap<number, ProcessRow>,
  row: ProcessRow,
): ProcessRow | undefined {
  const parent = byPid.get(row.parent);
  if (parent === undefined) return undefined;
  if (row.started !== undefined && parent.started !== undefined && parent.started > row.started)
    return undefined;
  return parent;
}

// The processes a command started by `parent` belongs to: the parent, and while it is a shell the
// one that started it, up to the first that is none (the harness). Claude Code on Windows runs a
// command through bash and npm's sh shim; ending its session leaves both running, so watching the
// parent alone would never see the session end. `complete`: each parent in `rows` is the real one,
// so a shell whose parent is not listed outlived it (a session that ended before the listing), and
// that parent joins the chain as gone; otherwise a missing parent may be a shell's ended fork.
export function ownerChain(
  rows: readonly ProcessRow[],
  parent: number,
  complete = false,
): number[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const chain = [parent];
  let row = byPid.get(parent);
  while (row && isShell(row.name)) {
    const next = parentOf(byPid, row);
    if (!next && complete && row.parent > 0 && !chain.includes(row.parent)) chain.push(row.parent);
    if (!next || chain.includes(next.pid)) break;
    chain.push(next.pid);
    row = next;
  }
  return chain;
}

// The programs that run another one for a moment and end with it (`timeout 600 otea wait`, `nohup`,
// npm's launcher): never the session, however far up they stand.
const WRAPPERS = new Set([
  'timeout',
  'nohup',
  'env',
  'time',
  'setsid',
  'stdbuf',
  'nice',
  'ionice',
  'sudo',
  'doas',
  'xargs',
  'npx',
  'npm',
  'pnpm',
  'yarn',
  'winpty',
  // Launchers of a script or a task a harness runs for its agent: they end with their command.
  'python',
  'python3',
  'pythonw',
  'py',
  'uv',
  'uvx',
  'pipx',
  'make',
  'gmake',
  'just',
  'bunx',
]);

// The program a process runs, by its name without its version: `npm exec otea` (a process title)
// is npm, `python3.12` python, `node22` node, `tmux: server` tmux, `Relay(8)` relay.
const programOf = (name: string) =>
  (
    basename(name.replaceAll('\\', '/'))
      .toLowerCase()
      .replace(/\.(exe|cmd|bat)$/, '')
      .split(/[\s(]+/)[0] as string
  )
    .replace(/:$/, '')
    .replace(/(?<=[a-z])-?\d+(\.\d+)*$/, '');

// The words of a command line, a double-quoted one whole (a folder with a space in its name).
function commandWords(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? (match[2] as string));
}

// The options of node that take the next word as their value.
const NODE_VALUE_OPTIONS = new Set(['-r', '--require', '--import', '--loader', '--env-file']);

// The script a node command line runs: its first word that is no option; undefined for an inline
// script (-e, -p) or none. Its other words are the harness's own arguments, the person's prompt
// among them, which may name npm without being it.
function scriptOf(command: string): string | undefined {
  const words = commandWords(command).slice(1);
  for (let at = 0; at < words.length; at++) {
    const word = words[at] as string;
    if (/^(-e|-p|-c|--eval|--print)$/.test(word)) return undefined;
    if (NODE_VALUE_OPTIONS.has(word)) at++;
    else if (!word.startsWith('-')) return word;
  }
  return undefined;
}

// npm, npx, pnpm and yarn are node programs: node running their script is a wrapper too, however
// the system names the process.
const PACKAGE_RUNNER =
  /(?:^|[\\/])(?:npm-cli|npx-cli|npm|npx|pnpm|pnpm\.cjs|yarn(?:-[\d.]+)?)(?:\.c?js)?$/i;

export function isWrapper(row: ProcessRow): boolean {
  const program = programOf(row.name);
  if (WRAPPERS.has(program)) return true;
  if (program !== 'node' || row.command === undefined) return false;
  // npm retitles its process `npm exec otea`: the program is then the first word.
  const title = commandWords(row.command)[0];
  if (title !== undefined && PACKAGE_RUNNER.test(title)) return true;
  const script = scriptOf(row.command);
  return script !== undefined && PACKAGE_RUNNER.test(script);
}

// The system's own processes: they last as long as the computer runs and are no agent's session.
const SYSTEM_PROGRAMS = new Set(
  [
    'init systemd launchd',
    'system registry smss csrss wininit winlogon services svchost lsass wmiprvse taskhostw taskeng',
  ]
    .join(' ')
    .split(' '),
);

// Never noted as an agent's session, nor believed if one was: it would refuse the person for as
// long as it runs. A harness known by name is the session even as process 1 (a container).
export function isSystemProcess(row: { pid: number; name: string; command?: string }): boolean {
  if (SYSTEM_PROGRAMS.has(programOf(row.name))) return true;
  return row.pid <= 1 && !runsKnownHarness(row);
}

// The harness session a command started by `start` runs under: the first process above it that is
// no shell and no wrapper, and so lasts as long as the session does. Undefined when the table does
// not reach one (a parent it does not list), or what stands there is the system's own.
export function harnessOf(rows: readonly ProcessRow[], start: number): number | undefined {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(start);
  while (row && !seen.has(row.pid)) {
    seen.add(row.pid);
    if (!SHELLS.has(programOf(row.name)) && !isWrapper(row)) {
      return isSystemProcess(row) ? undefined : row.pid;
    }
    row = parentOf(byPid, row);
  }
  return undefined;
}

// Whether the command started by `start` has lost the chain above it: reading up through its shells
// and wrappers, a parent has ended and is not listed (Windows keeps the dead parent's id), or what
// stands first above them is the system's own process, which an orphan is handed to (pid 1 on
// macOS and Linux). A command a person types has something that lasts above its shells, their
// terminal, an ssh session, a login; one whose parent ended (a double fork, `nohup ... &`,
// `start /b`, a script that replaced itself) has none, and nothing says whose it is. A parent
// the table does not know (0: the first process of a container, a namespace edge) says nothing:
// that is no ended parent.
export function detachedFrom(rows: readonly ProcessRow[], start: number): boolean {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  let row = byPid.get(start);
  if (row === undefined) return start > 1;
  const seen = new Set<number>();
  while (!seen.has(row.pid)) {
    seen.add(row.pid);
    if (!SHELLS.has(programOf(row.name)) && !isWrapper(row)) return row.pid <= 1;
    const next = parentOf(byPid, row);
    if (next === undefined) return row.parent > 1;
    row = next;
  }
  return false;
}

// The processes above `pid`, nearest first, as far as the table's parent links can be trusted: a
// parent that started after its child is a process id handed out again, not the child's parent, and
// the walk stops there.
export function ancestorsOf(rows: readonly ProcessRow[], pid: number): number[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const above: number[] = [];
  let row = byPid.get(pid);
  while (row && above.length < 64) {
    const parent = parentOf(byPid, row);
    if (!parent || parent.pid === pid || above.includes(parent.pid)) break;
    above.push(parent.pid);
    row = parent;
  }
  return above;
}

// The agent harnesses Otea knows by name: a process that is one (or node running one) is the
// session itself, never an intermediary that ends with its command (bwrap, docker exec, ssh,
// wsl.exe, script). Its first find is trusted at once; an unknown process needs two waits.
const KNOWN_HARNESS = /^(claude|opencode|codex|agy|gemini|antigravity)(-[a-z]+)?$/;

// The harnesses' own names, without the other suffixes KNOWN_HARNESS takes: a script called
// claude-notify.js is somebody's, not Claude.
const HARNESS_ITSELF =
  /^(claude(-code)?|codex(-cli)?|opencode(-ai)?|agy|gemini(-cli)?|antigravity(-cli)?)$/;

const harnessWord = (token: string, names: RegExp = KNOWN_HARNESS) =>
  names.test(
    basename(token.replaceAll('\\', '/'))
      .replace(/\.(exe|c?js|mjs|cmd)$/i, '')
      .toLowerCase(),
  );

// The folders a harness's own package is installed in. A plain folder called claude or gemini is
// somebody's project.
const HARNESS_PACKAGE = /^(claude-code|gemini-cli|codex-cli|antigravity-cli|opencode-ai)$/i;

// Whether the script is a harness: its file is called as one, or it is inside a harness's package.
function scriptIsHarness(script: string, names: RegExp): boolean {
  const parts = script.split(/[\\/]/).filter(Boolean);
  const modules = parts.indexOf('node_modules');
  return parts.some(
    (part, at) =>
      HARNESS_PACKAGE.test(part) ||
      ((at === parts.length - 1 || (modules >= 0 && at > modules)) && harnessWord(part, names)),
  );
}

// Whether the command line runs a known harness: its program (a bin called claude), or the script
// it runs (node .../claude-code/cli.js), never a word further on (`ssh host claude` is ssh). Some
// systems name a process by its thread, whatever it runs, so the name alone cannot say it.
function commandRunsHarness(command: string, names: RegExp = KNOWN_HARNESS): boolean {
  const program = commandWords(command)[0] ?? '';
  const script = scriptOf(command)?.replace(/^["']|["']$/g, '');
  return harnessWord(program, names) || (script !== undefined && scriptIsHarness(script, names));
}

function runsKnownHarness(
  row: { name: string; command?: string },
  names: RegExp = KNOWN_HARNESS,
): boolean {
  if (names.test(programOf(row.name))) return true;
  return row.command !== undefined && commandRunsHarness(row.command, names);
}

export function isKnownHarness(rows: readonly ProcessRow[], pid: number): boolean {
  const row = rows.find((each) => each.pid === pid);
  return row !== undefined && runsKnownHarness(row);
}

// A harness by its own name (HARNESS_ITSELF), for what a session that ended started: a program it
// left behind that is only called after a harness is not one.
export function isHarnessItself(rows: readonly ProcessRow[], pid: number): boolean {
  const row = rows.find((each) => each.pid === pid);
  return row !== undefined && runsKnownHarness(row, HARNESS_ITSELF);
}

// The programs that run a script: what such a process is, only its command line says. Linux names
// node by its main thread where the command lines were not read.
const RUNTIMES = new Set(['node', 'nodejs', 'mainthread', 'bun', 'deno']);
// Programs that run a script or another's command. (Shells and wrappers are these too.)
const SCRIPT_RUNNERS = new Set([...RUNTIMES, 'ruby', 'perl', 'php', 'java', 'dotnet', 'lua']);
for (const runner of ['cscript', 'wscript', 'git', 'tsx', 'ts-node', 'go', 'julia', 'rscript']) {
  SCRIPT_RUNNERS.add(runner);
}
// The system's processes an orphan is handed to (besides pid 1).
const ADOPTERS = new Set(['init', 'systemd']);

// Where a person types: what a terminal window, an editor's terminal, a remote login or the desktop
// runs them from. Without one of these above it, a command cut off from what started it is nobody's.
const TERMINALS = new Set(
  [
    // Windows' desktop and terminals.
    'explorer windowsterminal wt mintty git-bash conemu cmder',
    // Editors with a terminal of their own.
    'code codium vscodium cursor windsurf antigravity zed zed-editor devenv emacs electron',
    'idea pycharm webstorm phpstorm rider goland clion rubymine datagrip rustrover studio',
    // Otea's desktop app.
    'otea otea-desktop',
    // Terminal emulators (Linux cuts a program's name at 15 letters).
    'terminal iterm iterm2 itermserver gnome-terminal gnome-terminal- kgx ptyxis ptyxis-agent',
    'konsole yakuake xterm uxterm rxvt urxvt alacritty kitty wezterm wezterm-gui',
    'wezterm-mux-server foot ghostty terminator tilix xfce4-terminal mate-terminal lxterminal',
    'qterminal terminology guake tilda blackbox deepin-terminal io.elementary.t cool-retro-term',
    'hyper tabby warp warp-terminal orca st sakura rio cosmic-term',
    // Sessions: multiplexers, logins, SSH, WSL.
    'tmux screen zellij login sshd sshd-session tailscaled mosh-server relay sessionleader',
  ]
    .join(' ')
    .split(' '),
);

// The folder an editor installs its remote server in.
const EDITOR_SERVER = /[\\/]\.(vscode|vscode-insiders|cursor|windsurf|antigravity)-server[\\/]/i;

// Warp's program on a Mac has a name anything could have (`stable`): only its bundle says it is
// Warp's. macOS names a process by its program's whole path.
const WARP_BUNDLE = /(^|\/)Warp[A-Za-z]*\.app\/Contents\/MacOS\/[^/]+$/;

function isTerminal(
  byPid: ReadonlyMap<number, ProcessRow>,
  row: ProcessRow,
  program: string,
): boolean {
  if (TERMINALS.has(program) || WARP_BUNDLE.test(row.path ?? row.name)) return true;
  // An editor's server on a remote machine (SSH, WSL, a container): a node of its own install.
  if (RUNTIMES.has(program) && row.command !== undefined && EDITOR_SERVER.test(row.command)) {
    return true;
  }
  // A console host with a console somebody sees: a headless one is any program's.
  if (program === 'conhost' || program === 'openconsole') {
    return row.command !== undefined && !row.command.includes('--headless');
  }
  // WSL's own init stands under the system's: an init whose parent is an init too.
  const parent = program === 'init' ? parentOf(byPid, row) : undefined;
  return parent !== undefined && programOf(parent.name) === 'init';
}

// A terminal or a desktop, by its name: a window a person types in, never an agent's session. The
// editors are left out, as an agent may run inside one.
const EDITORS = new Set(['code', 'codium', 'vscodium', 'cursor', 'windsurf', 'antigravity', 'zed']);
export const isTerminalProgram = (name: string) => {
  const program = programOf(name);
  return (TERMINALS.has(program) && !EDITORS.has(program)) || WARP_BUNDLE.test(name);
};

// An agent by its program's name. An editor whose name a harness also has is no agent by its name:
// the agent inside Antigravity is its language server.
function isAgentProgram(row: ProcessRow, program: string): boolean {
  if (program.startsWith('language_server')) {
    return /antigravity/i.test(row.command ?? row.path ?? '');
  }
  return program !== 'antigravity' && KNOWN_HARNESS.test(program);
}

export type Who = 'person' | 'agent' | 'detached' | 'unknown';

// The rows without `start`'s when it is shown not to be what started `self`: the listing names
// another parent for `self` (macOS and Linux change it when a parent ends), or it began after
// `self`, since what started a process was there before it. The same instant, as far as the system
// tells it, counts as before.
export function withoutTakenStarter(
  rows: readonly ProcessRow[],
  start: number,
  self: number = process.pid,
): ProcessRow[] {
  const own = rows.find((row) => row.pid === self);
  if (own === undefined) return [...rows];
  return rows.filter(
    (row) =>
      row.pid !== start ||
      (own.parent === start &&
        (own.started === undefined || row.started === undefined || row.started <= own.started)),
  );
}

// The harness session a command started by `start` runs under, from a listing of the processes:
// what is noted for a worker.
export function workerHarness(
  listed: ProcessTable | undefined,
  start: number,
): { pid: number; known: boolean; started: number | undefined } | undefined {
  if (listed === undefined) return undefined;
  const rows = withoutTakenStarter(listed.rows, start);
  const pid = harnessOf(rows, start);
  if (pid === undefined || pid === process.pid) return undefined;
  const started = rows.find((row) => row.pid === pid)?.started;
  return { pid, known: isKnownHarness(rows, pid), started };
}

// Whose a command started by `start` is, read up its whole chain: a script or a tool may stand
// between it and an agent's harness. A chain that ends at the system's first process, or breaks
// because a parent ended, is the person's only when a place a person types in stands above the
// command; otherwise it is `detached`. `unknown`: a process that may be a harness did not say its
// command line. With `self` (the command's own id) in a listing that says when it started, each
// step up to that place must be shown by both start times: one missing proves no parent.
export function whoRuns(rows: readonly ProcessRow[], start: number, self?: number): Who {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let terminal = false;
  let lasting = false;
  let unknown = false;
  let row = byPid.get(start);
  if (row === undefined) return 'detached';
  const timed = self !== undefined && byPid.get(self)?.started !== undefined;
  let unproven = timed && row.started === undefined;
  for (;;) {
    if (seen.has(row.pid)) return 'detached';
    seen.add(row.pid);
    const program = programOf(row.name);
    if (isAgentProgram(row, program)) return 'agent';
    if (RUNTIMES.has(program)) {
      if (row.command === undefined) unknown = true;
      else if (commandRunsHarness(row.command)) return 'agent';
    }
    if (isTerminal(byPid, row, program)) {
      if (!unproven) terminal = true;
      lasting = true;
    } else if (
      !lasting &&
      !SHELLS.has(program) &&
      !isWrapper(row) &&
      !SCRIPT_RUNNERS.has(program)
    ) {
      // The nearest program that lasts is also known by what it runs (a harness under another
      // name). Further up only a runtime is: a program opened on a folder named as one is none.
      if (row.command !== undefined && commandRunsHarness(row.command)) return 'agent';
      lasting = true;
    }
    const parent = parentOf(byPid, row);
    if (!terminal && (ADOPTERS.has(program) || row.pid <= 1)) return 'detached';
    if (parent === undefined) {
      // 0 is no ended parent (the first process of a container).
      if (!terminal && (row.parent >= 1 || unproven)) return 'detached';
      return unknown ? 'unknown' : 'person';
    }
    if (timed && (parent.started === undefined || row.started === undefined)) unproven = true;
    row = parent;
  }
}

// Lines of "pid parent name", as both listings below print them; on Windows a tab and the program's
// file follow, when Windows says it.
export function readProcessTable(text: string): ProcessRow[] {
  return text.split(/\r?\n/).flatMap((line) => {
    // A start time may close the line: a tab, @ and epoch milliseconds.
    // The blanks after the name are never tabs: a tab there opens a column, an empty program file
    // included, and the command line after it must not be read as that file.
    // `s`: a command line holds U+2028 or U+2029 as pasted, and the process still runs.
    const match =
      /^\s*(\d+)\s+(\d+)\s+([^\t]+?)[^\S\t]*(?:\t([^\t]*)(?:\t(.*?))?)?(?:\t@(\d+))?\s*$/s.exec(
        line,
      );
    if (!match) return [];
    const [, pid, parent, name, path, command, started] = match;
    const row: ProcessRow = { pid: Number(pid), parent: Number(parent), name: name as string };
    return [
      {
        ...row,
        ...(path?.trim() ? { path: path.trim() } : {}),
        ...(command?.trim() ? { command: command.trim() } : {}),
        // 0: the system did not say.
        ...(started === undefined || Number(started) === 0 ? {} : { started: Number(started) }),
      },
    ];
  });
}

// The rows with the command line of each, from lines of "pid command line" (ps -o pid=,args=).
export function withCommands(rows: readonly ProcessRow[], text: string): ProcessRow[] {
  const commands = new Map<number, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.+?)\s*$/s.exec(line);
    if (match) commands.set(Number(match[1]), match[2] as string);
  }
  return rows.map((row) => {
    const command = commands.get(row.pid);
    if (command === undefined) return row;
    // Linux names a process by its main thread, and recent Node calls that one «MainThread»: the
    // program is then the first word of its command line, as older ones said it.
    const program = row.name === 'MainThread' ? commandWords(command)[0] : undefined;
    return { ...row, ...(program === undefined ? {} : { name: program }), command };
  });
}

// The rows with the start time of each, from lines of "pid <start as ps -o lstart= prints it>".
export function withStarts(rows: readonly ProcessRow[], text: string): ProcessRow[] {
  const starts = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    const at = match ? Date.parse(match[2] as string) : Number.NaN;
    if (match && !Number.isNaN(at)) starts.set(Number(match[1]), Math.floor(at / 1000) * 1000);
  }
  return rows.map((row) => {
    const started = starts.get(row.pid);
    return started === undefined ? row : { ...row, started };
  });
}

// A process as Git Bash's MSYS lists it (its ps): its MSYS id, its MSYS parent's, and its Windows id.
export type PosixRow = { pid: number; parent: number; winpid: number };

export function readPosixTable(text: string): PosixRow[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+\d+\s+(\d+)\s/.exec(line);
    if (!match) return [];
    const [, pid, parent, winpid] = match;
    return [{ pid: Number(pid), parent: Number(parent), winpid: Number(winpid) }];
  });
}

// The Windows rows with each lost parent as MSYS knows it. Git Bash runs a command in a fork of
// itself that becomes the command and ends, so Windows names as parent a process long gone, while
// MSYS still links the command to the bash that forked it. A program that is no MSYS one (node)
// runs from MSYS with the shell left as its stub: Windows lists the stub as its parent, MSYS lists
// the program under the stub's id, so the stub's parent is the program's MSYS parent. A parent
// Windows lists is never replaced: MSYS's table only fills what Windows does not say.
export function withPosixParents(
  rows: readonly ProcessRow[],
  posix: readonly PosixRow[],
): ProcessRow[] {
  const byPid = new Map(posix.map((row) => [row.pid, row]));
  const listed = new Set(posix.map((row) => row.winpid));
  const parents = new Map<number, number>();
  for (const row of posix) {
    const parent = row.parent > 1 ? byPid.get(row.parent) : undefined;
    if (parent) parents.set(row.winpid, parent.winpid);
  }
  for (const row of rows) {
    const parent = parents.get(row.pid);
    if (parent !== undefined && !listed.has(row.parent) && !parents.has(row.parent)) {
      parents.set(row.parent, parent);
    }
  }
  const windows = new Map(rows.map((row) => [row.pid, row]));
  return rows.map((row) => {
    const parent = parents.get(row.pid);
    return parent === undefined || parentOf(windows, row) !== undefined ? row : { ...row, parent };
  });
}

// What a program prints (listing.ts, where main.ts starts the listing a command is sure to need).
export { readListing };

const run = readListing;

type PsOf = (shell: string) => string | undefined | Promise<string | undefined>;

// The ps of the Git installation whose shell is `start` (git-ps.ts), if it is one; with `further`,
// of the first shell above it too: a script started from Git Bash has that shell further up, past
// links only MSYS knows. `own`: it is `start` itself.
async function posixLister(
  rows: readonly ProcessRow[],
  start: number,
  further: boolean,
  psOf: PsOf,
): Promise<{ ps: string; own: boolean } | undefined> {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(start);
  while (row && !seen.has(row.pid)) {
    seen.add(row.pid);
    if (row.path && isShell(row.path)) {
      const ps = await psOf(row.path);
      if (ps !== undefined) return { ps, own: row.pid === start };
    }
    if (!further) break;
    row = parentOf(byPid, row);
  }
  return undefined;
}

// The processes, and whether each parent there is the real one (ownerChain's `complete`). `partial`:
// the listing answered only in part: it does not say of this very command what it asks of every
// process (when it started; outside Windows, its command line too). The person-only check takes such
// a listing as not answered; the session guard still reads it.
export type ProcessTable = { rows: ProcessRow[]; complete: boolean; partial?: boolean };

function inPart(table: ProcessTable | undefined, commands: boolean): ProcessTable | undefined {
  const own = table?.rows.find((row) => row.pid === process.pid);
  if (!table || !own) return table;
  if (own.started !== undefined && (!commands || own.command !== undefined)) return table;
  return { ...table, partial: true };
}

// A way to list them: listProcesses, or a test's own table.
export type ProcessLister = (signal: AbortSignal) => Promise<ProcessTable | undefined>;

// Every process on this computer with its parent, or undefined when the system does not say. On
// Windows, a command `start` runs through Git Bash gets its parents from MSYS (withPosixParents);
// without MSYS's table, a parent Windows names may be a shell's fork that ended.
export async function listProcesses(
  signal: AbortSignal,
  start: number = STARTED_BY,
  // The reading main.ts started with the process (listing.ts takeEarly), given by the session guard
  // alone: it stands as this reading, and one that failed or ran out of time is not tried again.
  early?: Promise<RawListing | undefined>,
  // Ask a Git Bash further up too (the person-only check, which reads the whole chain).
  further = false,
): Promise<ProcessTable | undefined> {
  const read = early === undefined ? await readRaw(signal, undefined, start) : await early;
  if (read === undefined) return undefined;
  if (read.kind === 'posix') {
    // The program alone says `node` for Claude Code: its command line, from a second listing,
    // tells it from any node (isKnownHarness). Without it the rows are still good.
    const rows = readProcessTable(read.out);
    const named = read.commands === undefined ? rows : withCommands(rows, read.commands);
    // When each started, from a third listing: a process id handed out again is another process.
    const timed = read.starts === undefined ? named : withStarts(named, read.starts);
    return inPart({ rows: timed, complete: true }, true);
  }
  return inPart(
    await withMsysParents(readProcessTable(read.out), start, signal, run, further),
    false,
  );
}

// The Windows rows with their MSYS parents when `start` runs through Git Bash, whose ps lists them.
// Without an MSYS there to ask (no ps next to the shell) the parents Windows names may be a shell's
// fork that ended: the rows stand, not `complete`. When `start` is that shell and its ps cannot be
// read in time or fails, the table is unverified (undefined), as one the system does not give: a
// slow machine must not read as a table whose shells all outlived their parents. With `further`, a
// shell above `start` is asked too, and when that one does not answer the Windows rows stand, not
// `complete`.
export async function withMsysParents(
  rows: ProcessRow[],
  start: number,
  signal: AbortSignal,
  read: typeof readListing = run,
  further = false,
  psOf: PsOf = gitPsFor,
): Promise<ProcessTable | undefined> {
  const found = await posixLister(rows, start, further, psOf);
  if (found === undefined) return { rows, complete: false };
  const posix = await read(found.ps, [], signal);
  if (posix === undefined) return found.own ? undefined : { rows, complete: false };
  return { rows: withPosixParents(rows, readPosixTable(posix)), complete: true };
}

// How often a long-running command checks that the processes that started it still run.
// OTEA_OWNER_CHECK_MS may shorten it (a test that shows a server outliving its starter need not wait
// several of these), never lengthen it: a check that comes sooner only finds a gone owner sooner.
const OWNER_CHECK_MS = 5_000;
const MIN_OWNER_CHECK_MS = 100;
export function ownerCheckMsOf(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const given = env.OTEA_OWNER_CHECK_MS ? Number(env.OTEA_OWNER_CHECK_MS) : Number.NaN;
  return Number.isFinite(given)
    ? Math.min(OWNER_CHECK_MS, Math.max(MIN_OWNER_CHECK_MS, given))
    : OWNER_CHECK_MS;
}

// Every this many checks the watch of a session also asks whether its id is another process's now
// (five minutes at the default five seconds; the id of a session that ended is found at once, by the
// signal, unless another process took it within those seconds).
const OTHER_EVERY_CHECKS = 60;

// `started`: the process that started this one, which the watch stops it with.
export type OwnerWatch = {
  signal: AbortSignal;
  orphaned: () => boolean;
  stop: () => void;
  started: number;
  // The harness session it runs under (harnessOf), once the processes were listed; undefined when
  // they could not be, or the watch stopped first.
  harness: Promise<number | undefined>;
  // Whether that process is a harness known by name (isKnownHarness); false while unknown.
  harnessKnown: Promise<boolean>;
  // When that process started (epoch ms), when the system says.
  harnessStarted: Promise<number | undefined>;
  // The processes above that harness that the table's parent links vouch for (ancestorsOf): the
  // session noted for the agent may be one of them.
  harnessAbove: Promise<number[]>;
  // Ends an early listing still running (a watch started with `early` leaves it to its caller).
  release: () => void;
  // Whether the session that started this process was found by the listing and can be watched to
  // its end: a harness process (never the system's own, which an orphan is handed to) with a start
  // time that tells a process id handed out again, reached by parent links the table vouches for.
  // False when the listing could not be read or does not say so. It is the only ground for a wait
  // that is long: a session that cannot be seen to end must not hold an item for hours.
  verified: Promise<boolean>;
};

// Aborts `signal` once the session that started this process is gone (ownerGone), on `parent` (the
// command's interrupt): left running, a wait would keep its agent shown as listening until its
// timeout, and a server would keep serving no one. The shells above it are read on the first
// check, so a command that ends at once never lists the processes.
export function watchOwner(
  parent: AbortSignal,
  {
    list = listProcesses,
    alive = processAlive,
    everyMs = ownerCheckMsOf(),
    early = false,
    watchSession = false,
    other = differentProcess,
    platform = process.platform,
    now = Date.now,
  }: {
    list?: (signal: AbortSignal) => Promise<ProcessTable | undefined>;
    alive?: (pid: number) => boolean;
    everyMs?: number;
    // List the processes at once, not on the first check: for a command that must know its
    // session soon (the assistant's wait), at the cost of one listing even when it ends at once.
    early?: boolean;
    // Go on watching the session itself, once it is verified (OwnerWatch.verified): the watch ends
    // as soon as that process is gone, or is another process that took its id. For a wait of hours.
    watchSession?: boolean;
    other?: (pid: number, started: number | null) => boolean;
    // The system and the clock (epoch ms) that judge whether the starter's id was taken.
    platform?: NodeJS.Platform;
    now?: () => number;
  } = {},
): OwnerWatch {
  // The parent the process started under, not the one it has when this runs: a shell that ended
  // while the command loaded has left the system's own process in its place.
  const start = STARTED_BY;
  const controller = new AbortController();
  const listing = new AbortController();
  let chain = [start];
  let listed = false;
  let orphaned = false;
  const onAbort = () => controller.abort();
  parent.addEventListener('abort', onAbort, { once: true });
  const harness = Promise.withResolvers<number | undefined>();
  const known = Promise.withResolvers<boolean>();
  const started = Promise.withResolvers<number | undefined>();
  const above = Promise.withResolvers<number[]>();
  const verified = Promise.withResolvers<boolean>();
  // The session once it is verified: its id and when it started.
  let session: { pid: number; started: number } | undefined;
  let sessionChecks = 0;
  // Whether the process listed under the starter's id took it after the starter ended. The id
  // answers, so the check by id alone would wait on that process for as long as it runs. Windows
  // only: elsewhere an orphan gets another parent, which ownerGone sees. It began after this one and
  // not after the listing was read: a clock set back before this command started leaves a living
  // parent with a start in the future. Both are whole milliseconds, and the listing takes longer to
  // come back than the two clocks differ by. What remains: a step back so small that the parent's
  // start falls between this command's start and the listing reads as a reuse.
  const startIdTaken = (rows: readonly ProcessRow[]) => {
    if (platform !== 'win32' || start <= 1) return false;
    const own = rows.find((row) => row.pid === process.pid)?.started;
    const taken = rows.find((row) => row.pid === start)?.started;
    return own !== undefined && taken !== undefined && taken > own && taken <= now();
  };
  const look = () => {
    if (listed) return;
    listed = true;
    void list(listing.signal).then((listed) => {
      const table = listed && { ...listed, rows: withoutTakenStarter(listed.rows, start) };
      if (table) chain = ownerChain(table.rows, start, table.complete);
      if (listed && startIdTaken(listed.rows)) {
        orphaned = true;
        controller.abort();
      }
      const pid = table ? harnessOf(table.rows, start) : undefined;
      const wasKnown = table !== undefined && pid !== undefined && isKnownHarness(table.rows, pid);
      const began = table?.rows.find((row) => row.pid === pid)?.started;
      harness.resolve(pid);
      known.resolve(wasKnown);
      started.resolve(began);
      above.resolve(table ? ancestorsOf(table.rows, start) : []);
      // Verified: a harness process that is neither this one nor the system's (pid 1, where an
      // orphan is handed), whose start time says it apart from a process id handed out again, above
      // a chain the table vouches for (complete, or the process is a harness known by name), and
      // that did not lose the parent it started under (a detached command has none to watch).
      if (
        table !== undefined &&
        pid !== undefined &&
        pid > 1 &&
        pid !== process.pid &&
        began !== undefined &&
        (table.complete || wasKnown) &&
        !detachedFrom(table.rows, start)
      )
        session = { pid, started: began };
      verified.resolve(session !== undefined);
    });
  };
  const timer = setInterval(() => {
    if (ownerGone(start, process.ppid, alive, chain)) {
      orphaned = true;
      controller.abort();
      return;
    }
    // A session watched to its end: gone, or its id is another process's now. That it runs is read
    // at every check (a signal sent to nobody); that it is the same process is read from the system's
    // start time, which costs a process spawned on Windows (half a second of processor, a minute's
    // worth of the rest of the wait), so it is read once every OTHER_EVERY_CHECKS: an id handed out
    // again is found within minutes.
    if (watchSession && session) {
      sessionChecks++;
      if (
        !alive(session.pid) ||
        (sessionChecks % OTHER_EVERY_CHECKS === 0 && other(session.pid, session.started))
      ) {
        orphaned = true;
        controller.abort();
        return;
      }
    }
    look();
  }, everyMs);
  timer.unref();
  // Lets the listing go: nothing waits for the harness any more.
  const release = () => {
    listing.abort();
    harness.resolve(undefined);
    known.resolve(false);
    started.resolve(undefined);
    above.resolve([]);
    verified.resolve(false);
  };
  const stop = () => {
    clearInterval(timer);
    parent.removeEventListener('abort', onAbort);
    // A listing started early outlives the watch until its caller has what it needs (release).
    if (!early || listed === false) release();
  };
  // Once stopped for any reason it lists nothing more, so a listing never keeps the process alive.
  controller.signal.addEventListener('abort', stop, { once: true });
  if (early) look();
  return {
    signal: controller.signal,
    orphaned: () => orphaned,
    stop,
    started: start,
    harness: harness.promise,
    harnessKnown: known.promise,
    harnessStarted: started.promise,
    harnessAbove: above.promise,
    release,
    verified: verified.promise,
  };
}
