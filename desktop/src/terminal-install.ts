// Runs the one npm command terminal-npm.ts builds: node on npm's own script, from a folder of ours,
// with a fixed argument list and no shell, and a time limit that ends the tree it started, by PID.
// Nothing a page or a bridge says reaches it. Never sudo, never an administrator prompt: a folder
// that cannot be written is a failure (and the person is shown the command), not something to
// work around.
import { spawn } from 'node:child_process';
import { delimiter, dirname } from 'node:path';
import { endTree } from './terminal.ts';
import { type Failure, failureOf, installArgs, type Npm } from './terminal-npm.ts';
import type { InstallResult } from './terminal-sync.ts';

export const INSTALL_TIMEOUT_MS = 5 * 60_000;

export type InstallPlan = {
  npm: Npm;
  prefix: string;
  version: string;
  // A folder of ours (never the working folder: an .npmrc or a package.json there would count).
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
};

export function runNpm(plan: InstallPlan): Promise<InstallResult> {
  return new Promise((done) => {
    const lost = (failure: Failure, timedOut = false) => done({ ok: false, failure, timedOut });
    let args: string[];
    try {
      args = installArgs(plan.npm.cli, plan.prefix, plan.version);
    } catch {
      return lost('other');
    }
    // npm's own node first on the PATH: what npm starts (a script, a child node) is the same one.
    const path = [dirname(plan.npm.node), plan.env.PATH ?? plan.env.Path ?? ''].join(delimiter);
    // No npm_config_* from the app's environment (it could name another registry, prefix or script
    // shell); the person's .npmrc files, with their proxy and certificates, still count.
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(plan.env))
      if (!/^npm_config_/i.test(key)) env[key] = value;
    env.PATH = path;
    env.Path = path;
    let err = '';
    let over = false;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(plan.npm.node, args, {
        cwd: plan.cwd,
        env,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch {
      return lost('other');
    }
    child.stderr?.on('data', (chunk) => {
      if (err.length < 16_000) err += chunk;
    });
    const timer = setTimeout(() => {
      over = true;
      endTree(child.pid);
    }, plan.timeoutMs ?? INSTALL_TIMEOUT_MS);
    child.once('error', () => {
      clearTimeout(timer);
      lost('other');
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (over) lost('other', true);
      else if (code === 0) done({ ok: true });
      else lost(failureOf(err));
    });
  });
}
