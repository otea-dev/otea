import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../store/database.ts';
import { databasePath, openRegistered } from './project.ts';
import { takeOutOldLinks } from './stored-file.ts';

// An earlier version gave a hard link of a stored file to read, and editing one still changes what
// was handed in: they are taken out the first time the project is opened, not only the one asked for.

let base: string;
let dataDir: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'otea-links-'));
  dataDir = join(base, 'data');
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 10 });
});

const write = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
};
const stored = (name: string) => write(join(dataDir, 'evidence', name), `stored ${name}`);
const linked = (folder: string, name: string) => {
  const path = join(dataDir, 'files', folder, 'art.log');
  mkdirSync(dirname(path), { recursive: true });
  linkSync(stored(name), path);
  return path;
};

describe('the links an older version left', () => {
  it('go when the project is opened, and nothing else does', async () => {
    const env = { OTEA_HOME: join(base, 'home') };
    const project = { id: 'pond-1', name: 'Pond', storage: 'common' as const, dataDir };
    mkdirSync(dataDir, { recursive: true });
    openDatabase(databasePath(dataDir)).close();

    const links = [linked('1', 'a'), linked('m2', 'b'), linked('b3', 'c')];
    const copy = write(join(dataDir, 'files', '4', 'art.log'), 'a copy');
    // A folder that leads out of Otea's own: what it holds stays, its links too.
    const outside = write(join(base, 'outside', 'kept.log'), 'of the person');
    linkSync(outside, join(base, 'outside', 'kept-too.log'));
    symlinkSync(join(base, 'outside'), join(dataDir, 'files', '5'), 'junction');

    openRegistered(project, base, env).db.close();

    await vi.waitFor(() => expect(links.filter((path) => existsSync(path))).toEqual([]));
    expect(readFileSync(join(dataDir, 'evidence', 'a'), 'utf8')).toBe('stored a');
    expect(readFileSync(copy, 'utf8')).toBe('a copy');
    expect(existsSync(outside)).toBe(true);
    expect(existsSync(join(base, 'outside', 'kept-too.log'))).toBe(true);
  });

  it('one held open stays, the rest go, and it is tried again', async () => {
    const [held, free] = [linked('1', 'a'), linked('2', 'b')];
    const busy = (path: string) => {
      if (path === held) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      unlinkSync(path);
    };

    expect(await takeOutOldLinks(dataDir, busy)).toBe(false);
    expect([existsSync(held), existsSync(free)]).toEqual([true, false]);

    expect(await takeOutOldLinks(dataDir)).toBe(true);
    expect(existsSync(held)).toBe(false);
  });

  it('gone already by another process, is no failure, and a pass done is remembered', async () => {
    linked('1', 'a');
    const beaten = (path: string) => {
      unlinkSync(path);
      unlinkSync(path);
    };
    expect(await takeOutOldLinks(dataDir, beaten)).toBe(true);

    // Done once: the project is not walked again.
    const later = linked('2', 'b');
    expect(await takeOutOldLinks(dataDir)).toBe(true);
    expect(existsSync(later)).toBe(true);
  });
});
