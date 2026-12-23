import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { realSyncPort } from './terminal-real.ts';
import { TerminalSync } from './terminal-sync.ts';

// The whole path together, as the app walks it, over a temp prefix: find the otea, prove it, find
// npm, run it, ask `otea --version` again. The npm is a local npm-cli.js that really replaces the
// package's files (removes the folder, writes the new one), so a cut one leaves what a real cut
// leaves: the shim standing and no package. Nothing here touches the owner's npm or otea.

const WIN = process.platform === 'win32';
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 50 });
    } catch (error) {
      // A process the test ended can hold its folder a moment longer on Windows (EPERM): CI failed a
      // job whose every assertion held on this. The folder is in the temp folder; leave it.
      if (!WIN) throw error;
    }
  }
});

const FAKE_NPM = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const at = (flag) => args[args.indexOf(flag) + 1];
const prefix = at('--prefix');
const spec = args.find((a) => a.startsWith('@otea/cli@'));
const version = spec.slice('@otea/cli@'.length);
fs.appendFileSync(path.join(path.dirname(process.argv[1]), 'calls.log'), args.join(' ') + '\\n');
if (!args.includes('--registry=https://registry.npmjs.org/')) process.exit(9);
const mode = process.env.FAKE_NPM_MODE;
const lib = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules');
const pkg = path.join(lib, '@otea', 'cli');
// Like npm: the command goes first and comes back last.
const shim = process.platform === 'win32' ? path.join(prefix, 'otea.cmd') : path.join(prefix, 'bin', 'otea');
fs.rmSync(shim, { force: true });
fs.rmSync(pkg, { recursive: true, force: true });
if (mode === 'hang') {
  fs.writeFileSync(process.env.FAKE_NPM_PID, String(process.pid));
  setInterval(() => {}, 1000);
} else {
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@otea/cli', version, repository: { type: 'git', url: 'git+https://github.com/otea-dev/otea.git' } }));
  fs.writeFileSync(path.join(pkg, 'bin', 'otea.mjs'), "#!/usr/bin/env node\\nimport { readFileSync } from 'node:fs';\\nconsole.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);\\n", { mode: 0o755 });
  if (process.platform === 'win32') fs.writeFileSync(shim, '@echo off\\r\\n"' + process.env.FAKE_NODE + '" "%~dp0node_modules\\\\@otea\\\\cli\\\\bin\\\\otea.mjs" %*\\r\\n');
  else fs.symlinkSync('../lib/node_modules/@otea/cli/bin/otea.mjs', shim);
}
`;

function machine(version: string) {
  // By its real name: macOS gives the temp folder two.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'otea-flow-')));
  roots.push(root);
  const prefix = join(root, 'prefix');
  const nodehome = join(root, 'nodehome');
  const work = join(root, 'work');
  const locks = join(root, 'locks');
  // A node with its npm, as each system lays them: beside node.exe on Windows, bin/ and lib/ elsewhere.
  const nodeBin = WIN ? nodehome : join(nodehome, 'bin');
  const npmBin = join(nodehome, ...(WIN ? [] : ['lib']), 'node_modules', 'npm', 'bin');
  for (const dir of [prefix, locks, nodeBin, npmBin]) mkdirSync(dir, { recursive: true });
  const nodeName = WIN ? 'node.exe' : 'node';
  try {
    linkSync(process.execPath, join(nodeBin, nodeName));
  } catch {
    copyFileSync(process.execPath, join(nodeBin, nodeName));
  }
  writeFileSync(join(npmBin, 'npm-cli.js'), FAKE_NPM);
  // The package as npm laid it, and the command in front of it.
  const lib = WIN ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
  const pkg = join(lib, '@otea', 'cli');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeFileSync(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: '@otea/cli',
      version,
      repository: { type: 'git', url: 'git+https://github.com/otea-dev/otea.git' },
    }),
  );
  writeFileSync(
    join(pkg, 'bin', 'otea.mjs'),
    "#!/usr/bin/env node\nimport { readFileSync } from 'node:fs';\nconsole.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);\n",
    { mode: 0o755 },
  );
  if (WIN) {
    writeFileSync(
      join(prefix, 'otea.cmd'),
      `@echo off\r\n"${process.execPath}" "%~dp0node_modules\\@otea\\cli\\bin\\otea.mjs" %*\r\n`,
    );
  } else {
    mkdirSync(join(prefix, 'bin'), { recursive: true });
    symlinkSync('../lib/node_modules/@otea/cli/bin/otea.mjs', join(prefix, 'bin', 'otea'));
  }
  const sep = WIN ? ';' : ':';
  const path = [
    WIN ? prefix : join(prefix, 'bin'),
    nodeBin,
    WIN ? 'C:\\Windows\\System32' : '/usr/bin:/bin',
  ].join(sep);
  const env = {
    ...process.env,
    PATH: path,
    Path: path,
    FAKE_NODE: process.execPath,
  } as NodeJS.ProcessEnv;
  return { root, prefix, npmBin, work, locks, pkg, env };
}
const versionOn = (pkg: string) =>
  existsSync(join(pkg, 'package.json'))
    ? (JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version as string)
    : undefined;

const syncOn = (m: ReturnType<typeof machine>, extra: { timeoutMs?: number; app?: string } = {}) =>
  new TerminalSync(
    realSyncPort({
      app: extra.app ?? '0.11.0',
      appBin: [],
      workDir: m.work,
      lockDir: m.locks,
      enabled: () => true,
      setEnabled: () => {},
      env: m.env,
      ...extra,
    }),
  );

describe('the whole path over a temp prefix, with an npm that really replaces files', () => {
  it('finds the otea, proves it, finds npm, installs exactly the app version and verifies it', async () => {
    const m = machine('0.10.0');
    const sync = syncOn(m);
    await sync.run('start');
    expect(sync.view()).toMatchObject({ state: 'done', version: '0.11.0', from: '0.10.0' });
    expect(versionOn(m.pkg)).toBe('0.11.0');
    expect(existsSync(join(m.work, 'installing.json'))).toBe(false);
    const calls = readFileSync(join(m.npmBin, 'calls.log'), 'utf8');
    expect(calls).toContain('@otea/cli@0.11.0');
    expect(calls).toContain('--@otea:registry=https://registry.npmjs.org/');
    // Equal now: the next start does nothing.
    await syncOn(m).run('start');
    expect(readFileSync(join(m.npmBin, 'calls.log'), 'utf8').trim().split('\n')).toHaveLength(1);
  }, 60_000);

  it('a real child killed half way (the package gone, npm hanging), then a next start repairs it', async () => {
    const m = machine('0.10.0');
    const npmPid = join(m.root, 'npm.pid');
    const child = join(m.root, 'child.ts');
    const here = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');
    writeFileSync(
      child,
      `import { realSyncPort } from 'file:///${here}terminal-real.ts';
import { TerminalSync } from 'file:///${here}terminal-sync.ts';
const env = JSON.parse(process.env.FLOW_ENV);
const sync = new TerminalSync(realSyncPort({ app: '0.11.0', appBin: [], workDir: ${JSON.stringify(m.work)}, lockDir: ${JSON.stringify(m.locks)}, enabled: () => true, setEnabled: () => {}, env }));
await sync.run('start');
`,
    );
    const running = spawn(process.execPath, [child], {
      env: {
        ...process.env,
        FLOW_ENV: JSON.stringify({ ...m.env, FAKE_NPM_MODE: 'hang', FAKE_NPM_PID: npmPid }),
      },
      stdio: 'ignore',
      windowsHide: true,
    });
    // The file exists before its id is in it, and '' read then is 0: a signal to 0 goes to this run's
    // own process group, the CI runner's too.
    const npm = () => (existsSync(npmPid) ? Number(readFileSync(npmPid, 'utf8')) : 0);
    // Until npm has taken the package away: the shim stands with nothing behind it.
    for (let i = 0; i < 200 && !(npm() > 0 && !existsSync(m.pkg)); i++)
      await new Promise((done) => setTimeout(done, 100));
    expect(npm()).toBeGreaterThan(0);
    expect(existsSync(m.pkg)).toBe(false);
    expect(existsSync(join(m.work, 'installing.json'))).toBe(true);
    // The cut: the app and the npm it started, ended at once.
    if (WIN)
      execFileSync('taskkill', ['/PID', String(running.pid), '/T', '/F'], { stdio: 'ignore' });
    else {
      process.kill(npm(), 'SIGKILL');
      running.kill('SIGKILL');
    }
    await new Promise((done) => running.once('exit', done));
    // Left as a real cut leaves it: the marker, and no package.
    expect(existsSync(join(m.work, 'installing.json'))).toBe(true);
    expect(versionOn(m.pkg)).toBeUndefined();
    // npm took the command away first: there is no otea to find at all.
    expect(existsSync(join(m.prefix, WIN ? 'otea.cmd' : join('bin', 'otea')))).toBe(false);
    // The next start (the lock of the dead process is taken over).
    const next = syncOn(m);
    await next.run('start');
    expect(next.view()).toMatchObject({ state: 'done', version: '0.11.0', from: '0.10.0' });
    expect(versionOn(m.pkg)).toBe('0.11.0');
    expect(existsSync(join(m.work, 'installing.json'))).toBe(false);
  }, 90_000);

  it("a start of a newer app after the cut installs that app's version (the update applied the next one)", async () => {
    const m = machine('0.10.0');
    // Cut half way, as above, while installing 0.11.0: the package gone, the marker there.
    rmSync(m.pkg, { recursive: true, force: true, maxRetries: 10 });
    rmSync(join(m.prefix, WIN ? 'otea.cmd' : join('bin', 'otea')), { force: true });
    mkdirSync(m.work, { recursive: true });
    writeFileSync(
      join(m.work, 'installing.json'),
      JSON.stringify({ from: '0.10.0', to: '0.11.0', prefix: m.prefix }),
    );
    const next = syncOn(m, { app: '0.12.0' });
    await next.run('start');
    expect(next.view()).toMatchObject({ state: 'done', version: '0.12.0', from: '0.10.0' });
    expect(versionOn(m.pkg)).toBe('0.12.0');
    expect(existsSync(join(m.work, 'installing.json'))).toBe(false);
  }, 60_000);

  it('a marker of another folder, or a strange one, repairs nothing and is forgotten', async () => {
    for (const marker of [
      { from: '0.10.0', to: '0.11.0', prefix: join(tmpdir(), 'somewhere-else') },
      { from: 'x', to: 'y', prefix: 3 },
    ]) {
      const m = machine('0.10.0');
      // The package is gone (a cut one), but the marker names another place.
      rmSync(m.pkg, { recursive: true, force: true, maxRetries: 10 });
      mkdirSync(m.work, { recursive: true });
      writeFileSync(join(m.work, 'installing.json'), JSON.stringify(marker));
      const sync = syncOn(m);
      await sync.run('start');
      expect(existsSync(join(m.npmBin, 'calls.log'))).toBe(false);
      expect(existsSync(join(m.work, 'installing.json'))).toBe(false);
    }
  }, 60_000);
});
