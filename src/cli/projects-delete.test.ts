import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  accountChoiceHere,
  directChoiceHere,
  recordAccountChoice,
  recordDirectChoice,
} from '../app/assistant-consent.ts';
import { oteaHome } from '../app/home.ts';
import { withMachine } from '../app/machine.ts';
import { keptProjects, ownFolder, tidyTrash, trashed } from '../app/trash.ts';
import {
  cliAt,
  declareProfiles,
  ended,
  presetCollection,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// Deleting a project: the person's, in two ways (kept 30 days, or for good), taking everything of
// that project and nothing else. The test home is its own (test-setup.ts): none of this runs near
// the owner's ~/.otea.
describe('otea projects delete / restore', () => {
  let repo: TempRepo;
  let other: TempRepo;
  const home = () => oteaHome();

  const person = (dir: string) => cliAt(dir);
  // Reading and setting up as an agent does; only delete and restore are the person's, run unnamed.
  const json = async (dir: string, ...argv: string[]) => {
    const own = argv[1] === 'delete' || argv[1] === 'restore';
    const { code, out, err } = await cliAt(dir, own ? {} : { OTEA_AGENT: 'claude' })(
      ...argv,
      '--json',
    );
    expect(code, err).toBe(0);
    return JSON.parse(out);
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    other = tempGitRepo();
    await json(repo.dir, 'init');
    presetCollection(repo.dir, 'tasks');
    await json(repo.dir, 'create', '--collection', 'tasks', '--title', 'Kept item');
  });

  afterEach(() => {
    repo.remove();
    other.remove();
  });

  // Every file and every cell of the home that holds `text`, outside the trash.
  const tracesOf = (text: string): string[] => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (path.includes(`${join(home(), 'trash')}`)) continue;
        if (entry.isDirectory()) {
          walk(path);
        } else if (path.endsWith('.db')) {
          const db = new DatabaseSync(path, { readOnly: true });
          const tables = db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all() as { name: string }[];
          for (const { name } of tables) {
            const rows = db.prepare(`SELECT * FROM "${name}"`).all();
            if (JSON.stringify(rows).includes(text)) found.push(`${path}:${name}`);
          }
          db.close();
        } else if (readFileSync(path).includes(text)) {
          found.push(path);
        }
        if (entry.name.includes(text)) found.push(path);
      }
    };
    walk(home());
    return found;
  };

  it('keeps a project 30 days by default, lists it apart, and restore brings everything back', async () => {
    const { id, dataDir: path } = await json(repo.dir, 'projects', 'current');

    const deleted = await json(repo.dir, 'projects', 'delete', id);
    const listed = await json(repo.dir, 'projects', 'list');

    expect(deleted).toMatchObject({ id, status: 'kept', facts: { items: 1, open: 1, boards: 2 } });
    expect(existsSync(path)).toBe(false);
    expect(listed.find((each: { id: string }) => each.id === id)).toMatchObject({
      state: 'kept',
      daysLeft: 30,
    });
    const gone = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('list');
    expect(gone.code).toBe(3);
    expect(gone.err).toContain('was deleted');
    expect(gone.err).toContain(`otea projects restore ${id}`);

    const restored = await json(repo.dir, 'projects', 'restore', id);

    expect(restored.paths).toEqual([{ path: repo.dir, result: 'linked' }]);
    expect((await json(repo.dir, 'list')).map((item: { title: string }) => item.title)).toEqual([
      'Kept item',
    ]);
    expect(keptProjects(process.env)).toEqual([]);
  });

  it('restored, asks the person again how its assistant is connected', async () => {
    const { id, name, dataDir } = await json(repo.dir, 'projects', 'current');
    const project = { identity: { id, name }, dataDir };
    const choice = { harness: 'claude', command: null, permission: 'full', on: true };
    withMachine(process.env, (machine) => {
      recordDirectChoice(machine, project, choice);
      recordAccountChoice(machine, project, { account: 'a1', name: 'work' });
    });

    await json(repo.dir, 'projects', 'delete', id);
    await json(repo.dir, 'projects', 'restore', id);

    expect(directChoiceHere(process.env, project)).toBeUndefined();
    expect(accountChoiceHere(process.env, project)).toBeUndefined();
  });

  it('takes the read copies of files with the project: restored, the path holds the file; deleted, none stays', async () => {
    const { id, name, dataDir } = await json(repo.dir, 'projects', 'current');
    const agent = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    declareProfiles(repo.dir, 'claude');
    repo.write('run.log', 'as attached\n');
    await agent('attach', 'TASKS-1', 'run.log');
    const shown = async () => (await json(repo.dir, 'show', 'TASKS-1')).evidence[0].path as string;
    writeFileSync(await shown(), 'edited\n');

    await json(repo.dir, 'projects', 'delete', id);
    expect(existsSync(dataDir)).toBe(false);
    await json(repo.dir, 'projects', 'restore', id);
    expect(readFileSync(await shown(), 'utf8')).toBe('as attached\n');

    await json(repo.dir, 'projects', 'delete', id, '--now', '--name', name);
    expect(existsSync(dataDir) || existsSync(join(home(), 'trash', id))).toBe(false);
  });

  it('delete --now needs the project name, and leaves no trace of the id in the home', async () => {
    const { id, name } = await json(repo.dir, 'projects', 'current');
    expect(tracesOf(id).length).toBeGreaterThan(0);

    const refused = await person(repo.dir)('projects', 'delete', id, '--now', '--name', 'nope');
    const untouched = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('list');
    expect(refused.code).toBe(7);
    expect(untouched.code).toBe(0);

    const done = await json(repo.dir, 'projects', 'delete', id, '--now', '--name', name);

    expect(done.status).toBe('deleted');
    expect(tracesOf(id)).toEqual([]);
    expect(existsSync(join(home(), 'trash', id))).toBe(false);
    expect(existsSync(repo.dir)).toBe(true);
  });

  it('refuses an agent, and deletes nothing', async () => {
    const { id } = await json(repo.dir, 'projects', 'current');

    const refused = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('projects', 'delete', id);

    expect(refused.code).toBe(7);
    expect(refused.err).toContain("it is the person's");
    expect((await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('list')).code).toBe(0);
  });

  it('asks for a second yes when an agent holds work, and says so', async () => {
    declareProfiles(repo.dir, 'claude');
    const { id } = await json(repo.dir, 'projects', 'current');
    await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('claim', 'TASKS-1', '--as', 'claude');

    const refused = await person(repo.dir)('projects', 'delete', id);
    const forced = await json(repo.dir, 'projects', 'delete', id, '--with-agents');

    expect(refused.code).toBe(18);
    expect(refused.err).toContain('claude');
    expect(forced.facts.agents).toEqual([{ name: 'claude', holding: 1 }]);
    const after = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('next', '--as', 'claude');
    expect(after.code).toBe(3);
    expect(after.err).toContain('was deleted');
  });

  it('a process that holds the database open delays the folder, never the delete, and is not reported as deleted', async () => {
    const { id, dataDir: path } = await json(repo.dir, 'projects', 'current');
    const holder = spawn(
      process.execPath,
      [
        '--no-warnings',
        '-e',
        `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('PRAGMA journal_mode=WAL');db.prepare('SELECT count(*) FROM items').get();console.log('open');setInterval(()=>{},1000)`,
        join(path, 'otea.db'),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let ready = false;
    holder.stdout.on('data', () => {
      ready = true;
    });
    try {
      await until(() => ready, 15_000);
      const name = (await json(repo.dir, 'projects', 'current')).name;

      const done = await json(repo.dir, 'projects', 'delete', id, '--now', '--name', name);

      expect(done.status).toBe(process.platform === 'win32' ? 'finishing' : 'deleted');
      // Not a live project any more; listed as finishing, so a folder that never goes is seen.
      const listed = (await json(other.dir, 'projects', 'list')).find(
        (p: { id: string }) => p.id === id,
      );
      if (process.platform === 'win32') expect(listed).toMatchObject({ state: 'finishing' });
      else expect(listed).toBeUndefined();
    } finally {
      holder.kill();
      await ended(holder);
    }

    // Only a look of the person's own finishes a delete: an agent's read counts days and nothing else.
    await cliAt(other.dir)('projects', 'list');
    await until(() => !existsSync(path) && !existsSync(join(home(), 'trash', id)), 5000);
  }, 60_000);

  it('says a kept project is kept, and that its folder moves when the holder lets go', async () => {
    const { id, dataDir } = await json(repo.dir, 'projects', 'current');
    const holder = spawn(
      process.execPath,
      [
        '--no-warnings',
        '-e',
        `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('PRAGMA journal_mode=WAL');db.prepare('SELECT count(*) FROM items').get();console.log('open');setInterval(()=>{},1000)`,
        join(dataDir, 'otea.db'),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let ready = false;
    holder.stdout.on('data', () => {
      ready = true;
    });
    try {
      await until(() => ready, 15_000);

      const done = await cliAt(repo.dir)('projects', 'delete', id);

      expect(done.code, done.err).toBe(0);
      expect(done.out).toContain('Kept ');
      expect(done.out).not.toContain('for good');
      expect(done.out).not.toContain('is out of the list');
      if (process.platform === 'win32')
        expect(done.out).toContain('moves it into the trash as soon as');
    } finally {
      holder.kill();
      await ended(holder);
    }
    await cliAt(repo.dir)('projects', 'list');
    await until(() => existsSync(join(home(), 'trash', id, 'data')), 5000);
  }, 60_000);

  it('restores with the name it had when another project has it now, and says so', async () => {
    const { id, name } = await json(repo.dir, 'projects', 'current');
    await json(repo.dir, 'projects', 'delete', id);
    const folder = join(mkdtempSync(join(tmpdir(), 'otea-same-')), name);
    mkdirSync(folder);
    execFileSync('git', ['init', '--quiet'], { cwd: folder });
    const twin = await json(folder, 'init');

    const back = await cliAt(repo.dir)('projects', 'restore', id);

    expect(twin.name).toBe(name);
    expect(back.code, back.err).toBe(0);
    expect(back.out).toContain(`Restored ${name} (${id})`);
    expect(back.out).toContain(`Another project has the name ${name} too (${twin.id})`);
    rmSync(join(folder, '..'), { recursive: true, force: true, maxRetries: 10 });
  });

  it('counts the days lived, never the date: a clock that jumps counts what the computer lived, and only the person deletes', async () => {
    const { id } = await json(repo.dir, 'projects', 'current');
    await json(repo.dir, 'projects', 'delete', id);
    const manifest = trashed(process.env).find((each) => each.id === id);
    const at = manifest?.lastSeen ?? 0;
    const day = 86_400_000;
    const left = () => keptProjects(process.env).find((k) => k.id === id)?.daysLeft;
    const parked = join(home(), 'trash', id, 'data');
    // The computer's uptime, in seconds, which a clock cannot move: it advances only as time really passes.
    let up = manifest?.lastUptime ?? 0;

    // The clock goes back: no day is lived.
    tidyTrash(process.env, new Date(at - 5 * day), { mayPurge: true, uptime: () => up });
    expect(left()).toBe(30);
    // The clock jumps a year ahead while a minute really passed: a minute is lived, not a day.
    up += 120;
    tidyTrash(process.env, new Date(at + 365 * day), { mayPurge: true, uptime: () => up });
    expect(left()).toBe(29);
    expect(existsSync(parked)).toBe(true);
    // Days really pass; a look an agent can run counts them and never deletes, even when they are over.
    let now = at + 365 * day;
    for (let i = 0; i < 40; i++) {
      now += day;
      up += 86_400;
      tidyTrash(process.env, new Date(now), { mayPurge: false, uptime: () => up });
    }
    expect(left()).toBe(0);
    expect(existsSync(parked)).toBe(true);
    // The person's own look deletes it.
    tidyTrash(process.env, new Date(now + 1000), { mayPurge: true, uptime: () => up + 1 });

    expect(existsSync(join(home(), 'trash', id))).toBe(false);
    expect(tracesOf(id)).toEqual([]);
  });

  it('restore says what happened to a folder that is gone or that another project has now', async () => {
    const { id } = await json(repo.dir, 'projects', 'current');
    const second = tempGitRepo();
    const joined = await json(second.dir, 'init');
    await json(repo.dir, 'projects', 'add', other.dir, '--to', id);
    await json(repo.dir, 'projects', 'delete', id);
    await json(second.dir, 'projects', 'add', repo.dir, '--to', joined.id);
    other.remove();

    const restored = await json(second.dir, 'projects', 'restore', id);

    expect(restored.paths).toHaveLength(2);
    expect(restored.paths).toEqual(
      expect.arrayContaining([
        { path: repo.dir, result: 'taken', takenBy: joined.name },
        { path: other.dir, result: 'gone' },
      ]),
    );
    second.remove();
  });
});

// The code that deletes folders never goes outside its own project's folder in its own home.
describe('what deleting is allowed to touch', () => {
  let outside: string;

  beforeEach(() => {
    outside = mkdtempSync(join(tmpdir(), 'otea-outside-'));
    writeFileSync(join(outside, 'precious.txt'), 'x');
  });

  afterEach(() => rmSync(outside, { recursive: true, force: true, maxRetries: 10 }));

  it.each([
    ['an empty id', ''],
    ['a parent folder', '..'],
    ['a path', '../x'],
    ['another drive', 'D:/other'],
    ['an absolute path', '/etc'],
    ['uppercase and dots', 'A.b'],
  ])('refuses %s as a project id', (_what, id) => {
    expect(() => ownFolder(process.env, 'data', id)).toThrow();
  });

  it('refuses a data folder that is a link, and leaves what it points at', () => {
    const home = oteaHome();
    mkdirSync(join(home, 'data'), { recursive: true });
    // A junction needs no right on Windows, and a symlink none elsewhere: if it cannot be made, the test fails.
    symlinkSync(outside, join(home, 'data', 'linked-abcdef'), 'junction');

    expect(() => ownFolder(process.env, 'data', 'linked-abcdef')).toThrow(/link/);
    expect(statSync(join(outside, 'precious.txt')).size).toBe(1);
    rmSync(join(home, 'data', 'linked-abcdef'), { force: true, recursive: false });
  });
});
