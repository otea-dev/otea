import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { delimiter, join } from 'node:path';
import type { ToolName } from '../core/facts.ts';

// The programs a preview may use when the person's computer has them: ffmpeg (pictures, posters, GIF
// frames, a recording read by ffprobe) and a PDF renderer (pdftoppm, else mutool). Otea ships none of
// them and needs none: a file with no tool for it still has its own facts and the page falls back to the
// file itself. Nothing is installed, and a file is opened by a tool only after its bytes were read as the
// kind it is named (never by the name alone).

export type Tools = Partial<Record<ToolName, string>>;

const NAMES: readonly ToolName[] = ['ffmpeg', 'ffprobe', 'pdftoppm', 'mutool'];

// OTEA_FFMPEG=/path uses that one; OTEA_FFMPEG=none says there is none.
const OVERRIDE: Record<ToolName, string> = {
  ffmpeg: 'OTEA_FFMPEG',
  ffprobe: 'OTEA_FFPROBE',
  pdftoppm: 'OTEA_PDFTOPPM',
  mutool: 'OTEA_MUTOOL',
};

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

let kept: { key: string; tools: Tools } | undefined;

// The tools found on the PATH, looked for once for as long as the PATH does not change.
export function findTools(env: NodeJS.ProcessEnv = process.env): Tools {
  // OTEA_FACTS_TOOLS=none: no tool at all (a test must not start ffmpeg by the way).
  if (env.OTEA_FACTS_TOOLS === 'none') return {};
  const folders = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  // A program run with no shell: on Windows an .exe (a .cmd would need one).
  const extension = process.platform === 'win32' ? '.exe' : '';
  const key = [folders.join(delimiter), ...NAMES.map((name) => env[OVERRIDE[name]] ?? '')].join(
    '\0',
  );
  if (kept?.key === key) return kept.tools;
  const tools: Tools = {};
  for (const name of NAMES) {
    const said = env[OVERRIDE[name]];
    if (said !== undefined) {
      if (said !== '' && said !== 'none' && isFile(said)) tools[name] = said;
      continue;
    }
    for (const folder of folders) {
      const path = join(folder, `${name}${extension}`);
      if (isFile(path)) {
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

// One run of a tool: with a time limit, no window, no input, a low priority so the person's computer stays
// theirs, and what it says of a failure cut to a line.
export function runTool(file: string, args: readonly string[], timeoutMs: number): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      [...args],
      {
        encoding: 'buffer',
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, stdout });
          return;
        }
        const said = String(stderr).trim().split(/\r?\n/).filter(Boolean).at(-1) ?? error.message;
        const timedOut = 'killed' in error && error.killed === true;
        resolve({
          ok: false,
          why: timedOut
            ? `it took longer than ${Math.round(timeoutMs / 1000)} s`
            : said.slice(0, SAID),
        });
      },
    );
    child.stdin?.end();
    try {
      if (child.pid !== undefined) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // a priority that cannot be set is not a reason to stop
    }
  });
}
