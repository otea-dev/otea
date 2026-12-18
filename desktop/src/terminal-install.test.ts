import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runNpm } from './terminal-install.ts';
import { findNpm } from './terminal-npm.ts';

const WIN = process.platform === 'win32';
const roots: string[] = [];
const root = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `otea-inst-${name}-`)));
  roots.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

// A pretend npm: a script run by this very node, that writes what it was given into `out`.
function pretend(body: string): { npm: { node: string; cli: string }; dir: string; out: string } {
  const dir = root('npm');
  const out = join(dir, 'seen.json');
  const cli = join(dir, 'npm-cli.js');
  writeFileSync(
    cli,
    `const fs = require('node:fs');
const out = ${JSON.stringify(out)};
const seen = () => ({ argv: process.argv.slice(2), cwd: process.cwd(), path: process.env.PATH ?? process.env.Path });
${body}`,
  );
  return { npm: { node: process.execPath, cli }, dir, out };
}

const run = (npm: { node: string; cli: string }, o: { timeoutMs?: number; cwd?: string } = {}) =>
  runNpm({
    npm,
    prefix: WIN ? 'C:\\temp\\prefix' : '/tmp/prefix',
    version: '0.11.0',
    cwd: o.cwd ?? root('cwd'),
    env: process.env,
    timeoutMs: o.timeoutMs ?? 20_000,
  });

describe('running npm', () => {
  it('runs node on npm-cli.js with the fixed list, from the folder it was given', async () => {
    const work = root('work');
    const { npm, out } = pretend('fs.writeFileSync(out, JSON.stringify(seen()));');
    expect(await run(npm, { cwd: work })).toEqual({ ok: true });
    const seen = JSON.parse(readFileSync(out, 'utf8'));
    expect(seen.argv).toEqual([
      'install',
      '--global',
      '--prefix',
      WIN ? 'C:\\temp\\prefix' : '/tmp/prefix',
      '@otea/cli@0.11.0',
      '--registry=https://registry.npmjs.org/',
      '--@otea:registry=https://registry.npmjs.org/',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-update-notifier',
      '--loglevel=error',
    ]);
    expect(seen.cwd.toLowerCase()).toBe(work.toLowerCase());
  });

  it('leaves npm_config_* of the app environment out, and keeps the rest', async () => {
    const { npm, out } = pretend(
      'fs.writeFileSync(out, JSON.stringify(Object.keys(process.env).filter((k) => /^npm_config_|^KEEP_/i.test(k))));',
    );
    await runNpm({
      npm,
      prefix: WIN ? 'C:\\\\temp\\\\prefix' : '/tmp/prefix',
      version: '0.11.0',
      cwd: root('cwd'),
      env: {
        ...process.env,
        npm_config_registry: 'https://evil.test/',
        NPM_CONFIG_PREFIX: '/x',
        KEEP_ME: '1',
      },
      timeoutMs: 20_000,
    });
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(['KEEP_ME']);
  });

  it("reads npm's own error code from what it printed", async () => {
    const { npm } = pretend("console.error('npm error code ETARGET'); process.exit(1);");
    expect(await run(npm)).toEqual({ ok: false, failure: 'unpublished', timedOut: false });
    const denied = pretend("console.error('npm error code EACCES'); process.exit(243);");
    expect(await run(denied.npm)).toMatchObject({ ok: false, failure: 'permission' });
  });

  it('ends a hang, and the process it started, by its PID when the time is up', async () => {
    const dir = root('hang');
    const pidFile = join(dir, 'pid');
    const { npm } = pretend(
      `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`,
    );
    const result = await run(npm, { timeoutMs: 700 });
    expect(result).toMatchObject({ ok: false, timedOut: true });
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await new Promise((done) => setTimeout(done, 300));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it('is a failure, not a throw, when node is not there', async () => {
    const { npm } = pretend('');
    const gone = { ...npm, node: join(tmpdir(), 'otea-no-such-node') };
    expect(await run(gone)).toMatchObject({ ok: false });
  });
});

describe('a fake npm in the working folder', () => {
  it('is never found, so it never runs', () => {
    const work = root('planted');
    const marker = join(work, 'ran');
    const nodeName = WIN ? 'node.exe' : 'node';
    writeFileSync(join(work, nodeName), `#!/bin/sh\necho ran > "${marker}"\n`);
    const cli = WIN
      ? join(work, 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : join(work, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    mkdirSync(join(cli, '..'), { recursive: true });
    writeFileSync(cli, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`);
    const sep = WIN ? ';' : ':';
    expect(
      findNpm({
        prefix: join(root('nowhere'), 'prefix'),
        path: [work, '.', ''].join(sep),
        platform: process.platform,
        cwd: work,
      }),
    ).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
  });
});
