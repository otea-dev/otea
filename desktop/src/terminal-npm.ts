// The terminal's `otea`, when it is the global npm package @otea/cli: how it is proved from files,
// what is to be done about it, and the one command npm is run with. Nothing here runs anything;
// terminal-sync.ts decides when, and terminal-install.ts runs it.
//
// The proof is from files, never from a name or the PATH's order: a command is the npm package
// only when the package folder stands beside it, is a real folder of its own (not a link made with
// `npm link`, not a checkout), and its package.json says @otea/cli and a plain x.y.z. Anything else
// (pnpm, yarn, volta, a checkout, a link, the app's own command, a program we do not know) is left
// as it is: the window shows the command to copy, as it always did.
import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { findInPath } from './terminal.ts';
import { olderThan, VERSION } from './whats-new.ts';

const PACKAGE = '@otea/cli';
export const REGISTRY = 'https://registry.npmjs.org/';

export type Found =
  | { kind: 'none' }
  // The shim of an npm install is there and names our package, but the package's own files are not
  // (an install cut half way): where it is is proved, what it was is not.
  | { kind: 'broken'; prefix: string }
  | { kind: 'app' | 'link' | 'checkout' | 'pnpm' | 'yarn' | 'volta' | 'other' }
  // The global npm package: where it lives (the prefix `npm -g` installs into) and whether this
  // person's account can write there.
  | { kind: 'npm'; version: string; prefix: string; writable: boolean };

const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};
const same = (a: string, b: string): boolean => real(a).toLowerCase() === real(b).toLowerCase();

const readJson = (
  file: string,
): { name?: unknown; version?: unknown; repository?: unknown } | undefined => {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return raw !== null && typeof raw === 'object' ? raw : undefined;
  } catch {
    return undefined;
  }
};

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

const canWrite = (dir: string): boolean => {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

// Where an npm global install puts the package, from the command the PATH found: on Windows the
// command is a shim in the prefix itself, elsewhere a link in prefix/bin to the package's own file.
function packageOf(
  file: string,
  platform: NodeJS.Platform,
): { pkg: string; prefix: string } | undefined {
  if (platform === 'win32') {
    if (basename(file).toLowerCase() !== 'otea.cmd') return undefined;
    const prefix = dirname(file);
    // npm's own shim names the package it runs.
    let shim = '';
    try {
      shim = readFileSync(file, 'utf8');
    } catch {
      return undefined;
    }
    if (!/node_modules[\\/]@otea[\\/]cli[\\/]/i.test(shim)) return undefined;
    return { pkg: join(prefix, 'node_modules', '@otea', 'cli'), prefix };
  }
  const target = real(file);
  const mark = `${sep}lib${sep}node_modules${sep}@otea${sep}cli${sep}`;
  const at = target.lastIndexOf(mark);
  if (at < 0) return undefined;
  const prefix = target.slice(0, at);
  // The command sits in the same prefix's bin folder (a link from anywhere else is not this one).
  if (!same(dirname(file), join(prefix, 'bin'))) return undefined;
  return { pkg: join(prefix, 'lib', 'node_modules', '@otea', 'cli'), prefix };
}

// The package is ours, not a private fork of the same name: its repository is Otea's.
export function isOurs(repository: unknown): boolean {
  const url =
    typeof repository === 'string'
      ? repository
      : repository !== null && typeof repository === 'object'
        ? (repository as { url?: unknown }).url
        : undefined;
  return typeof url === 'string' && /github\.com[/:]otea-dev\/otea(\.git)?$/i.test(url.trim());
}

export function inspectOtea(
  file: string,
  o: { platform: NodeJS.Platform; appBin: string[] },
): Found {
  const dir = dirname(file);
  // The app's own command, also through a link to it (macOS: /usr/local/bin/otea -> the app's bin/otea).
  const homes = [dir, dirname(real(file))];
  if (o.appBin.some((bin) => homes.some((home) => same(bin, home)))) return { kind: 'app' };
  const where = real(file).toLowerCase();
  if (/[\\/]\.?volta[\\/]/.test(where)) return { kind: 'volta' };
  if (/[\\/]pnpm[\\/]/.test(where)) return { kind: 'pnpm' };
  if (/[\\/]\.?yarn[\\/]/.test(where)) return { kind: 'yarn' };

  const at = packageOf(file, o.platform);
  if (at && !isLink(at.pkg)) {
    const json = readJson(join(at.pkg, 'package.json'));
    if (json === undefined) return { kind: 'broken', prefix: at.prefix };
    if (
      json.name === PACKAGE &&
      isOurs(json.repository) &&
      typeof json.version === 'string' &&
      VERSION.test(json.version)
    ) {
      const bin = o.platform === 'win32' ? at.prefix : join(at.prefix, 'bin');
      return {
        kind: 'npm',
        version: json.version,
        prefix: at.prefix,
        writable: canWrite(dirname(at.pkg)) && canWrite(bin),
      };
    }
    return { kind: 'other' };
  }
  if (at && isLink(at.pkg)) return { kind: 'link' };
  if (o.platform !== 'win32') {
    // A link made with `npm link`: the command still leads into node_modules/@otea/cli, which is a link.
    try {
      const raw = resolve(dir, readlinkSync(file));
      const mark = `${sep}node_modules${sep}@otea${sep}cli`;
      const cut = raw.indexOf(mark);
      if (cut >= 0 && isLink(raw.slice(0, cut + mark.length))) return { kind: 'link' };
    } catch {
      // Not a link: fall through.
    }
  }
  // A checkout: a package.json of ours at the command's folder or the one above it.
  for (const up of [real(dir), dirname(real(dir))]) {
    if (readJson(join(up, 'package.json'))?.name === PACKAGE) return { kind: 'checkout' };
  }
  return { kind: 'other' };
}

export type Verdict =
  | { act: 'install'; version: string }
  | { act: 'leave'; why: 'off' | 'not-npm' | 'equal' | 'newer' }
  // Not done by Otea: the person is shown the command (a folder it may not write, no npm found).
  | { act: 'manual'; why: 'permission' | 'no-npm' };

// What to do about what was found. Only a global npm package older than the app is installed over,
// and only to exactly the app's version: never a newer one (no downgrade), never an equal one, never
// whatever `latest` is.
export function decide(i: {
  found: Found;
  app: string;
  enabled: boolean;
  npmFound: boolean;
}): Verdict {
  const { found, app } = i;
  if (!i.enabled) return { act: 'leave', why: 'off' };
  if (found.kind !== 'npm' || !VERSION.test(app)) return { act: 'leave', why: 'not-npm' };
  if (found.version === app) return { act: 'leave', why: 'equal' };
  if (!olderThan(found.version, app)) return { act: 'leave', why: 'newer' };
  if (!found.writable) return { act: 'manual', why: 'permission' };
  if (!i.npmFound) return { act: 'manual', why: 'no-npm' };
  return { act: 'install', version: app };
}

// The command npm is run with: node on npm's own script, a fixed list, no shell. The version is a
// plain x.y.z and the prefix an absolute path, so nothing in it can be read as another option or
// another command.
export function installArgs(cli: string, prefix: string, version: string): string[] {
  if (!VERSION.test(version)) throw new Error('not a plain version');
  if (!isAbsolute(prefix) || prefix.includes('\0')) throw new Error('not an absolute prefix');
  return [
    cli,
    'install',
    '--global',
    '--prefix',
    prefix,
    `${PACKAGE}@${version}`,
    // The public registry, named for the scope too: a person's `registry` or `@otea:registry` must
    // not send the install elsewhere. Their proxy and certificate settings in .npmrc still count.
    `--registry=${REGISTRY}`,
    `--@otea:registry=${REGISTRY}`,
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--loglevel=error',
  ];
}

export type Npm = { node: string; cli: string };

// The node and the npm of the installation the otea lives in: first the prefix's own (nvm, nvm-windows
// and a node that is its own prefix keep them there), else the node the PATH leads to, which is the
// one the command's shim runs. Absolute files only, never from the working folder. npm is run as node
// on npm-cli.js, so no .cmd and no cmd.exe is in the way.
export function findNpm(o: {
  prefix: string;
  path: string | undefined;
  platform: NodeJS.Platform;
  cwd: string;
  isFile?: (path: string) => boolean;
}): Npm | undefined {
  const win = o.platform === 'win32';
  const exists = o.isFile ?? ((file: string) => tryFile(file));
  const nodeName = win ? 'node.exe' : 'node';
  const cliIn = (dir: string): string =>
    win
      ? join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const at = (dir: string): Npm | undefined => {
    const node = join(dir, nodeName);
    const cli = resolve(cliIn(dir));
    return exists(node) && exists(cli) ? { node, cli } : undefined;
  };
  const own = at(win ? o.prefix : join(o.prefix, 'bin'));
  if (own) return own;
  const node = findInPath([nodeName], { ...o, platform: o.platform });
  return node ? at(dirname(node)) : undefined;
}

const tryFile = (file: string): boolean => {
  try {
    return lstatSync(file).isFile() || (isLink(file) && real(file) !== file);
  } catch {
    return false;
  }
};

export type Failure = 'unpublished' | 'permission' | 'busy' | 'network' | 'auth' | 'other';

// Why npm did not install, from the error code it prints (npm 7 and later: `npm error code`; npm 6:
// `npm ERR! code`). `unpublished` is only what npm says: the caller asks the registry itself before
// telling a person so. EBUSY and EPERM on Windows are a file in use (a scanner, an agent's command),
// not a right the person lacks; EACCES is the folder's rights.
export function failureOf(stderr: string): Failure {
  const code = /npm (?:error|ERR!) code (\w+)/.exec(stderr)?.[1];
  if (code === 'ETARGET' || code === 'E404') return 'unpublished';
  if (code === 'EACCES') return 'permission';
  if (code === 'EBUSY' || code === 'EPERM') return 'busy';
  if (code === 'E401' || code === 'E403') return 'auth';
  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'E503'
  )
    return 'network';
  return 'other';
}
