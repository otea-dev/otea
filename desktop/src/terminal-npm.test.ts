import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decide,
  type Found,
  failureOf,
  findNpm,
  inspectOtea,
  installArgs,
} from './terminal-npm.ts';

const WIN = process.platform === 'win32';
const roots: string[] = [];
const root = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `otea-npm-${name}-`)));
  roots.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

const OURS = { type: 'git', url: 'git+https://github.com/otea-dev/otea.git' };
const pkgJson = (name: string, version: string, repository: unknown = OURS) =>
  JSON.stringify({ name, version, repository });

// A global npm install of a package into `prefix`, laid out as npm does on this system. Returns the
// command file a PATH would find.
function npmInstall(
  prefix: string,
  o: { name?: string; version?: string; repository?: unknown } = {},
): string {
  const { name = '@otea/cli', version = '0.11.0', repository = OURS } = o;
  const lib = WIN ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
  const pkg = join(lib, '@otea', 'cli');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), pkgJson(name, version, repository));
  writeFileSync(join(pkg, 'bin', 'otea.mjs'), '// otea');
  if (WIN) {
    const file = join(prefix, 'otea.cmd');
    writeFileSync(file, '"%_prog%"  "%dp0%\\node_modules\\@otea\\cli\\bin\\otea.mjs" %*\r\n');
    return file;
  }
  mkdirSync(join(prefix, 'bin'), { recursive: true });
  const file = join(prefix, 'bin', 'otea');
  symlinkSync('../lib/node_modules/@otea/cli/bin/otea.mjs', file);
  return file;
}

const inspect = (file: string, appBin: string[] = []) =>
  inspectOtea(file, { platform: process.platform, appBin });

describe('proving the terminal otea is the global npm package', () => {
  it('reads the package folder beside the command: its name, its version, its prefix', () => {
    const prefix = root('npm');
    const file = npmInstall(prefix, { version: '0.10.0' });
    const found = inspect(file);
    expect(found).toMatchObject({ kind: 'npm', version: '0.10.0' });
    expect((found as { prefix: string }).prefix.toLowerCase()).toBe(prefix.toLowerCase());
  });

  it('is not the npm package when the folder is a link made with npm link', () => {
    const prefix = root('link');
    const checkout = root('checkout');
    writeFileSync(join(checkout, 'package.json'), pkgJson('@otea/cli', '0.12.0'));
    mkdirSync(join(checkout, 'bin'));
    writeFileSync(join(checkout, 'bin', 'otea.mjs'), '// otea');
    const lib = WIN ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
    mkdirSync(join(lib, '@otea'), { recursive: true });
    symlinkSync(checkout, join(lib, '@otea', 'cli'), 'junction');
    let file = join(prefix, 'otea.cmd');
    if (WIN) writeFileSync(file, '"%dp0%\\node_modules\\@otea\\cli\\bin\\otea.mjs" %*\r\n');
    else {
      mkdirSync(join(prefix, 'bin'));
      file = join(prefix, 'bin', 'otea');
      symlinkSync('../lib/node_modules/@otea/cli/bin/otea.mjs', file);
    }
    expect(inspect(file).kind).toBe('link');
  });

  it('is not the npm package when the package there has another name', () => {
    const prefix = root('name');
    expect(inspect(npmInstall(prefix, { name: '@someone/cli' })).kind).toBe('other');
  });

  it('is not ours when the package of that name comes from another repository (a private fork)', () => {
    const prefix = root('fork');
    const file = npmInstall(prefix, {
      repository: { url: 'git+https://github.com/acme/otea.git' },
    });
    expect(inspect(file).kind).toBe('other');
    expect(inspect(npmInstall(root('norepo'), { repository: null })).kind).toBe('other');
  });

  it('says broken, with where it is, when the shim stands and the package is gone', () => {
    const prefix = root('cut');
    const file = npmInstall(prefix);
    rmSync(
      join(WIN ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules'), '@otea'),
      {
        recursive: true,
        force: true,
      },
    );
    const found = inspect(file);
    expect(found.kind).toBe(WIN ? 'broken' : 'other');
    if (found.kind === 'broken') expect(found.prefix.toLowerCase()).toBe(prefix.toLowerCase());
  });

  it('is not the npm package when the version is not a plain x.y.z', () => {
    const prefix = root('ver');
    expect(inspect(npmInstall(prefix, { version: '0.12.0-beta.1' })).kind).toBe('other');
  });

  it("knows the app's own command and never acts on it", () => {
    const app = root('app');
    const bin = join(app, 'resources', 'bin');
    mkdirSync(bin, { recursive: true });
    const file = join(bin, WIN ? 'otea.cmd' : 'otea');
    writeFileSync(file, 'x');
    expect(inspect(file, [bin]).kind).toBe('app');
  });

  it("knows the app's command through a link to it (macOS puts one in /usr/local/bin)", (ctx) => {
    const app = root('applink');
    const bin = join(app, 'resources', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'otea'), 'x');
    const links = root('links');
    try {
      symlinkSync(join(bin, 'otea'), join(links, 'otea'));
    } catch {
      // Windows without the right to make file links: the case is the unix one.
      return ctx.skip();
    }
    expect(inspect(join(links, 'otea'), [bin]).kind).toBe('app');
  });

  it('names pnpm, yarn and volta by where they keep their commands, and a checkout by its package', () => {
    const base = root('others');
    const bin = (...parts: string[]) => {
      const dir = join(base, ...parts);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, WIN ? 'otea.cmd' : 'otea');
      writeFileSync(file, 'x');
      return file;
    };
    expect(inspect(bin('pnpm', 'home')).kind).toBe('pnpm');
    expect(inspect(bin('.yarn', 'bin')).kind).toBe('yarn');
    expect(inspect(bin('.volta', 'bin')).kind).toBe('volta');
    const checkout = join(base, 'src', 'otea');
    mkdirSync(join(checkout, 'bin'), { recursive: true });
    writeFileSync(join(checkout, 'package.json'), pkgJson('@otea/cli', '0.12.0'));
    const file = join(checkout, 'bin', WIN ? 'otea.cmd' : 'otea');
    writeFileSync(file, 'x');
    expect(inspect(file).kind).toBe('checkout');
    expect(inspect(bin('somewhere', 'else')).kind).toBe('other');
  });

  it('says whether it can write where the package lives', () => {
    const prefix = root('w');
    const found = inspect(npmInstall(prefix));
    expect(found).toMatchObject({ kind: 'npm', writable: true });
  });
});

describe('what to do, from what was found', () => {
  const npm = (over: Partial<Extract<Found, { kind: 'npm' }>> = {}): Found => ({
    kind: 'npm',
    version: '0.10.0',
    prefix: '/p',
    writable: true,
    ...over,
  });
  const go = (found: Found, app = '0.11.0', extra: { enabled?: boolean; npm?: boolean } = {}) =>
    decide({ found, app, enabled: extra.enabled ?? true, npmFound: extra.npm ?? true });

  it('installs exactly the app version over an older npm package', () => {
    expect(go(npm())).toEqual({ act: 'install', version: '0.11.0' });
    expect(go(npm({ version: '0.9.2' }), '0.11.1')).toEqual({ act: 'install', version: '0.11.1' });
  });
  it('leaves an equal or a newer one alone: never a downgrade', () => {
    expect(go(npm({ version: '0.11.0' }))).toEqual({ act: 'leave', why: 'equal' });
    expect(go(npm({ version: '0.12.0' }))).toEqual({ act: 'leave', why: 'newer' });
  });
  it('leaves everything that is not the npm package', () => {
    for (const kind of ['link', 'checkout', 'pnpm', 'yarn', 'volta', 'app', 'other'] as const)
      expect(go({ kind })).toEqual({ act: 'leave', why: 'not-npm' });
    expect(go({ kind: 'broken', prefix: '/p' })).toEqual({ act: 'leave', why: 'not-npm' });
    expect(go({ kind: 'none' })).toEqual({ act: 'leave', why: 'not-npm' });
  });
  it('leaves it alone when the person turned it off', () => {
    expect(go(npm(), '0.11.0', { enabled: false })).toEqual({ act: 'leave', why: 'off' });
  });
  it('gives the command to the person when the folder is not writable or no npm is found', () => {
    expect(go(npm({ writable: false }))).toEqual({ act: 'manual', why: 'permission' });
    expect(go(npm(), '0.11.0', { npm: false })).toEqual({ act: 'manual', why: 'no-npm' });
  });
});

describe('the arguments npm is run with', () => {
  it('are a fixed list over the exact version and the prefix', () => {
    const prefix = WIN ? 'C:\\Users\\A B\\AppData\\Roaming\\npm' : '/home/a b/.npm-global';
    expect(installArgs('/n/cli.js', prefix, '0.11.0')).toEqual([
      '/n/cli.js',
      'install',
      '--global',
      '--prefix',
      prefix,
      '@otea/cli@0.11.0',
      '--registry=https://registry.npmjs.org/',
      '--@otea:registry=https://registry.npmjs.org/',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-update-notifier',
      '--loglevel=error',
    ]);
  });
  it('refuse anything that is not a plain version or an absolute prefix', () => {
    const abs = WIN ? 'C:\\p' : '/p';
    for (const bad of ['latest', '^0.11.0', '0.11.0 && calc', '0.11', '-g', '0.11.0-beta.1'])
      expect(() => installArgs('/n/cli.js', abs, bad)).toThrow();
    for (const bad of ['relative', '--global', '', '.'])
      expect(() => installArgs('/n/cli.js', bad, '0.11.0')).toThrow();
  });
});

describe("finding the installation's own npm", () => {
  const exists = (set: string[]) => (file: string) => set.includes(file);
  const win = { platform: 'win32' as const, cwd: 'C:\\work', path: undefined };

  it.skipIf(!WIN)("takes the node and npm of the otea's own prefix first", () => {
    const set = [
      'C:\\pre\\node.exe',
      'C:\\pre\\node_modules\\npm\\bin\\npm-cli.js',
      'C:\\other\\node.exe',
      'C:\\other\\node_modules\\npm\\bin\\npm-cli.js',
    ];
    expect(findNpm({ ...win, prefix: 'C:\\pre', path: 'C:\\other', isFile: exists(set) })).toEqual({
      node: 'C:\\pre\\node.exe',
      cli: 'C:\\pre\\node_modules\\npm\\bin\\npm-cli.js',
    });
  });
  it.skipIf(!WIN)(
    "else the one beside the node the PATH leads to, as the otea's own shim would run",
    () => {
      const set = [
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
      ];
      expect(
        findNpm({
          ...win,
          prefix: 'C:\\Users\\a\\AppData\\Roaming\\npm',
          path: 'C:\\Program Files\\nodejs',
          isFile: exists(set),
        }),
      ).toEqual({
        node: 'C:\\Program Files\\nodejs\\node.exe',
        cli: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
      });
    },
  );
  it.skipIf(!WIN)(
    'never takes one from the working folder or from a relative entry of the PATH',
    () => {
      const set = [
        'C:\\work\\node.exe',
        'C:\\work\\node_modules\\npm\\bin\\npm-cli.js',
        'C:\\work\\bin\\node.exe',
      ];
      expect(
        findNpm({
          ...win,
          prefix: 'C:\\pre',
          path: ';.;C:\\work;bin;C:\\work\\bin',
          isFile: exists(set),
        }),
      ).toBeUndefined();
    },
  );
  it.skipIf(WIN)('finds npm in bin of a unix prefix, through the link npm itself is', () => {
    const set = ['/pre/bin/node', '/pre/lib/node_modules/npm/bin/npm-cli.js'];
    expect(
      findNpm({
        platform: 'linux',
        cwd: '/work',
        prefix: '/pre',
        path: undefined,
        isFile: exists(set),
      }),
    ).toEqual({ node: '/pre/bin/node', cli: '/pre/lib/node_modules/npm/bin/npm-cli.js' });
  });
});

describe('telling why npm did not install', () => {
  it('reads the error code npm prints, in the words of npm 7 and later and of npm 6', () => {
    for (const mark of ['npm error code', 'npm ERR! code']) {
      expect(failureOf(`${mark} ETARGET\nnotarget`)).toBe('unpublished');
      expect(failureOf(`${mark} E404\n404 Not Found`)).toBe('unpublished');
      expect(failureOf(`${mark} EACCES`)).toBe('permission');
      expect(failureOf(`${mark} E401`)).toBe('auth');
      expect(failureOf(`${mark} E403`)).toBe('auth');
      expect(failureOf(`${mark} ENOTFOUND`)).toBe('network');
      expect(failureOf(`${mark} EAI_AGAIN`)).toBe('network');
    }
    expect(failureOf('something else')).toBe('other');
    expect(failureOf('')).toBe('other');
  });
  it('is a file in use, not a missing right, for EBUSY and EPERM', () => {
    expect(failureOf('npm error code EBUSY')).toBe('busy');
    expect(failureOf('npm error code EPERM\nnpm error operation not permitted')).toBe('busy');
    expect(failureOf('npm ERR! code EPERM')).toBe('busy');
  });
});
