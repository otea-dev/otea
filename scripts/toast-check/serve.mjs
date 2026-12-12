// The harness page's own Vite dev server, for the checks of this folder (run.mjs, dock.mjs): a free
// port, stopped by its process id (`child.kill()`), never anything else running on the machine.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');

function portFree(port) {
  return new Promise((ok) => {
    const probe = net.connect(port, '127.0.0.1');
    probe.once('connect', () => {
      probe.destroy();
      ok(false);
    });
    probe.once('error', () => ok(true));
  });
}

export async function startVite() {
  let port = 4977;
  while (!(await portFree(port))) port++;
  const child = spawn(
    process.execPath,
    [
      // Found the way node finds any package, so a worktree that shares its parent's modules works.
      join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin', 'vite.js'),
      '--config',
      join(here, 'vite.config.ts'),
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
      '--strictPort',
    ],
    { cwd: repo, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout.on('data', (d) => {
    log += d;
  });
  child.stderr.on('data', (d) => {
    log += d;
  });
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.exitCode !== null) throw new Error(`vite exited:\n${log}`);
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return { child, url };
  }
  child.kill();
  throw new Error(`vite did not start:\n${log}`);
}
