// The project a launch asks for: `Otea --project <dir>` (or `--project=<dir>`), the folder resolved
// against the folder the launch ran in.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

export function projectArg(argv: readonly string[], cwd: string): string | undefined {
  for (const [at, arg] of argv.entries()) {
    if (arg.startsWith('--project=')) return dirOf(arg.slice('--project='.length), cwd);
    if (arg === '--project') return dirOf(argv[at + 1], cwd);
  }
  return undefined;
}

const dirOf = (value: string | undefined, cwd: string) =>
  value === undefined || value === '' || value.startsWith('--') ? undefined : resolve(cwd, value);

// What a second launch hands the running app (app.requestSingleInstanceLock's additionalData).
export type LaunchData = { project?: string };

// The project a second launch asks the running app to open. The second launch resolves its own
// --project and hands it over: the argv the running app gets is Chromium's, its switches reordered
// and others added, so a folder read from it may be another switch, or relative to another folder.
export function secondLaunchProject(
  data: unknown,
  argv: readonly string[],
  workingDirectory: string,
): string | undefined {
  const handed = (data as LaunchData | undefined)?.project;
  if (typeof handed === 'string' && handed !== '') return handed;
  return projectArg(argv, workingDirectory);
}

// The id Windows groups a window, its taskbar button and its notifications under. The packaged app
// takes the installer's appId (electron-builder.yml), which its Start menu shortcut carries; a
// development run takes its own, so a shortcut made while testing it never stands for the
// installed app. A packed copy run on a user data folder of its own (`--user-data-dir`: a test
// build, a copy unpacked beside a checkout) takes one derived from that folder: it is not the
// installed app, and a Start menu shortcut it leaves behind, with the installed app's id and a
// target that later goes away, would take over the installed app's taskbar button.
const APP_ID = 'dev.otea.desktop';

export function appUserModelId(packaged: boolean, userDataDir?: string): string {
  if (!packaged) return `${APP_ID}.dev`;
  if (userDataDir === undefined || userDataDir === '') return APP_ID;
  const folder = createHash('sha256').update(resolve(userDataDir).toLowerCase()).digest('hex');
  return `${APP_ID}.copy${folder.slice(0, 8)}`;
}
