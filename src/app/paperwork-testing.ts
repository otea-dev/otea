import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Real git for the paperwork's tests: a repository with a commit on `main`, optionally a bare remote
// it pushes to, and a `node_modules` that is ignored, as a node project's is.

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Tess',
      '-c',
      'user.email=tess@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    },
  ).trim();

export type World = {
  // The person's folder (a checkout of `main`).
  repo: string;
  // The bare remote, when there is one.
  remote?: string;
  // The folder that holds both, removed at the end.
  dir: string;
  write: (path: string, text: string) => void;
  commit: (message: string, files?: Record<string, string>) => string;
  remove: () => void;
};

export function world(options: { remote?: boolean; files?: Record<string, string> } = {}): World {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-paper-')));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const files = {
    'package.json': '{"name":"fixture","private":true}\n',
    'package-lock.json': '{"lockfileVersion":3}\n',
    '.gitignore': 'node_modules\n*.log\n',
    'src/f.txt': 'one\n',
    ...options.files,
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  let remote: string | undefined;
  if (options.remote) {
    remote = join(dir, 'remote.git');
    git(dir, 'init', '--quiet', '--bare', '-b', 'main', remote);
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  }
  return {
    repo,
    ...(remote === undefined ? {} : { remote }),
    dir,
    write,
    commit: (message, more = {}) => {
      for (const [path, text] of Object.entries(more)) write(path, text);
      git(repo, 'add', '-A');
      git(repo, 'commit', '-q', '-m', message);
      return git(repo, 'rev-parse', 'HEAD');
    },
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }),
  };
}

// A `node_modules` of a few packages, with one link inside it that stays inside (`.bin`-like).
export function installModules(repo: string): void {
  const modules = join(repo, 'node_modules');
  for (const name of ['a', 'b']) {
    mkdirSync(join(modules, name), { recursive: true });
    writeFileSync(join(modules, name, 'index.js'), `module.exports = '${name}';\n`);
  }
}
