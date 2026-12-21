import { type ChildProcess, execFile } from 'node:child_process';
import { accessSync, constants as fsConstants, realpathSync, statSync } from 'node:fs';
import { constants, setPriority, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ToolName } from '../core/facts.ts';

// The programs a preview may use when the person's computer has them: ffmpeg (pictures, posters, GIF
// frames, a recording read by ffprobe) and a PDF renderer (pdftoppm, else mutool). Otea ships none of
// them and needs none: a file with no tool for it still has its own facts and the page falls back to the
// file itself. Nothing is installed.
//
// A tool is found only where the person put it, never where an agent can: an absolute folder of the PATH
// or of a known install place, or the path the person gave in OTEA_FFMPEG, OTEA_FFPROBE, OTEA_PDFTOPPM
// OTEA_MUTOOL or OTEA_GIT; never a relative entry (`.`, `node_modules/.bin`), never a folder under the project,
// the Otea home, a node_modules or a temporary folder (where an agent could plant a program of that name
// and have it run as the person), and always an executable file.

export type Tools = Partial<Record<ToolName, string>>;

const NAMES: readonly ToolName[] = ['ffmpeg', 'ffprobe', 'pdftoppm', 'mutool', 'git'];

const OVERRIDE: Record<ToolName, string> = {
  ffmpeg: 'OTEA_FFMPEG',
  ffprobe: 'OTEA_FFPROBE',
  pdftoppm: 'OTEA_PDFTOPPM',
  mutool: 'OTEA_MUTOOL',
  git: 'OTEA_GIT',
};

// Where the usual installs put them, looked in after the PATH's own folders.
function knownFolders(env: NodeJS.ProcessEnv): string[] {
  if (process.platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData].filter(
      (each): each is string => each !== undefined,
    );
    return [
      ...roots.flatMap((root) => [
        join(root, 'ffmpeg', 'bin'),
        join(root, 'poppler', 'Library', 'bin'),
        join(root, 'chocolatey', 'bin'),
      ]),
      ...(env.USERPROFILE ? [join(env.USERPROFILE, 'scoop', 'shims')] : []),
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : []),
    ];
  }
  return ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/snap/bin'];
}

// Whether `path` is the folder or inside it. A folder named `..x` inside it is inside it: only `..` and
// `../` are the way out.
function under(path: string, folder: string): boolean {
  const inside = relative(folder, path);
  if (inside === '') return true;
  return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

// The real place of a path with its short names (`PROGRA~1`) and links followed, or the path as it is.
function realOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

// Where a program may not come from: a folder of the project or the Otea home, the temporary folder,
// and any node_modules.
export function forbiddenPlace(path: string, deny: readonly string[]): boolean {
  const parts = path.split(/[\\/]/);
  if (parts.some((part) => part.toLowerCase() === 'node_modules')) return true;
  const places = [...deny, tmpdir()].filter((each) => each !== '');
  const real = realOf(path);
  return places.some((place) => {
    const folder = resolve(place);
    return under(path, folder) || under(real, folder) || under(real, realOf(place));
  });
}

// An executable file at an absolute place that is allowed, by its real path (a link into a forbidden
// place is the forbidden place).
function usable(path: string, deny: readonly string[]): string | undefined {
  if (!isAbsolute(path)) return undefined;
  try {
    const real = realpathSync.native(path);
    if (!statSync(real).isFile()) return undefined;
    if (forbiddenPlace(path, deny) || forbiddenPlace(real, deny)) return undefined;
    accessSync(real, fsConstants.X_OK);
    return path;
  } catch {
    return undefined;
  }
}

let kept: { key: string; tools: Tools } | undefined;

const stillThere = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// The tools found, looked for once for as long as the PATH and the places refused do not change. `deny`
// is where the project and the Otea home are.
export function findTools(
  env: NodeJS.ProcessEnv = process.env,
  deny: readonly string[] = [],
): Tools {
  // OTEA_FACTS_TOOLS=none: no tool at all (a test must not start ffmpeg by the way).
  if (env.OTEA_FACTS_TOOLS === 'none') return {};
  // A program run with no shell: on Windows an .exe (a .cmd would need one).
  const extension = process.platform === 'win32' ? '.exe' : '';
  const folders = [
    ...(env.PATH ?? env.Path ?? '').split(delimiter).filter((folder) => isAbsolute(folder)),
    ...knownFolders(env),
  ];
  const key = [
    folders.join(delimiter),
    deny.join(delimiter),
    ...NAMES.map((name) => env[OVERRIDE[name]] ?? ''),
  ].join('\0');
  // What was found is used again only while it is still there: a tool that was removed is looked for anew.
  if (kept?.key === key && Object.values(kept.tools).every(stillThere)) return kept.tools;
  const tools: Tools = {};
  for (const name of NAMES) {
    const said = env[OVERRIDE[name]];
    if (said !== undefined) {
      const path = said === '' || said === 'none' ? undefined : usable(said, deny);
      if (path) tools[name] = path;
      continue;
    }
    for (const folder of folders) {
      const path = usable(join(folder, `${name}${extension}`), deny);
      if (path) {
        tools[name] = path;
        break;
      }
    }
  }
  kept = { key, tools };
  return tools;
}

export type Ran = { ok: true; stdout: Buffer } | { ok: false; why: string };

const SAID = 300;

// What runs now, so that stopping the server ends it.
const running = new Set<ChildProcess>();

// Ends every tool still running (the desk's server is stopping): none outlives the process that started it.
export function stopTools(): void {
  for (const child of running) child.kill('SIGKILL');
  running.clear();
}

// ...and when the process itself ends.
process.once('exit', stopTools);

// One run of a tool: with a time limit after which it is killed (SIGKILL, no asking), no window, no
// input, a low priority so the person's computer stays theirs, and what it says of a failure cut to a line.
export function runTool(file: string, args: readonly string[], timeoutMs: number): Promise<Ran> {
  return new Promise((done) => {
    const child = execFile(
      file,
      [...args],
      {
        encoding: 'buffer',
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        running.delete(child);
        if (!error) {
          done({ ok: true, stdout });
          return;
        }
        const said = String(stderr).trim().split(/\r?\n/).filter(Boolean).at(-1) ?? error.message;
        const timedOut = 'killed' in error && error.killed === true;
        done({
          ok: false,
          why: timedOut
            ? `it took longer than ${Math.max(1, Math.round(timeoutMs / 1000))} s`
            : said.slice(0, SAID),
        });
      },
    );
    running.add(child);
    child.stdin?.end();
    try {
      if (child.pid !== undefined) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // a priority that cannot be set is not a reason to stop
    }
  });
}
