import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { LockEnv } from '../app/repo-lock.ts';
import { cloneOf, type Mcp, type Paths } from './clone.ts';

// A first folder, an account's folder and a program that keeps MCP servers in memory: no real home,
// no login, no process.

export type Servers = Record<string, unknown>;

export type FakeMcp = Mcp & {
  of(folder: string): Servers | undefined;
  set(folder: string, servers: Servers, writtenMs?: number): void;
  calls: { folder: string; args: string[]; input: string | undefined }[];
};

export function fakeMcp(): FakeMcp {
  const records = new Map<string, { servers: Servers; writtenMs: number }>();
  let clock = Date.now();
  const calls: FakeMcp['calls'] = [];
  return {
    calls,
    of: (folder) => records.get(resolve(folder))?.servers,
    set: (folder, servers, writtenMs) =>
      void records.set(resolve(folder), { servers, writtenMs: writtenMs ?? ++clock }),
    async list(folder) {
      const found = records.get(resolve(folder));
      return found && structuredClone(found);
    },
    async run(folder, args, input) {
      calls.push({ folder, args, input });
      const verb = args[1];
      const name = (args.at(-1) === '-' ? args.at(-2) : args.at(-1)) ?? '';
      // The program takes no other names.
      if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error('Invalid name');
      const key = resolve(folder);
      const record = records.get(key) ?? { servers: {}, writtenMs: 0 };
      const servers = { ...record.servers };
      if (verb === 'remove') {
        if (!(name in servers)) throw new Error('No MCP server');
        delete servers[name];
      } else {
        if (name in servers) throw new Error('already exists');
        servers[name] = JSON.parse(input ?? '');
      }
      records.set(key, { servers, writtenMs: ++clock });
    },
  };
}

// A lock that asks the system nothing (the real one starts a program on Windows).
export const lockEnv = (): LockEnv => ({
  pid: process.pid,
  now: Date.now,
  startOf: async () => 1,
  alive: () => true,
  waitMs: 20_000,
  pollMs: 5,
});

export function home(): { root: string; paths: Paths; clone: string; remove(): void } {
  const root = mkdtempSync(join(tmpdir(), 'otea accounts-'));
  const paths = { first: join(root, '.claude'), account: join(root, 'otea', 'accounts', 'work') };
  mkdirSync(paths.first, { recursive: true });
  return {
    root,
    paths,
    clone: cloneOf(paths),
    remove: () => rmSync(root, { recursive: true, force: true, maxRetries: 10 }),
  };
}

export function put(path: string, content: unknown, writtenSecondsAgo?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  if (writtenSecondsAgo !== undefined) {
    const at = new Date(Date.now() - writtenSecondsAgo * 1000);
    utimesSync(path, at, at);
  }
}

export const text = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

export const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

export const backups = (paths: Paths): string[] => {
  const dir = join(paths.account, 'backups');
  return existsSync(dir)
    ? readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8'))
    : [];
};
