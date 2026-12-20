import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openRegistry, oteaHome } from '../app/home.ts';
import { deletedMessage, keptProjects, purgeKept, tidyTrash, trashed } from '../app/trash.ts';
import { insertRegisteredProject } from '../store/registry.ts';
import {
  cliAt,
  presetCollection,
  spawnPerson,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// The faults of the second review of the deletion engine, each made to happen for real: two processes
// at the registry's lock, a gap between two of a look's locks, a migrate over a kept project, a clock
// that swings, a trash folder with no manifest. The rule: the registry decides, and a live project's
// data (or a kept one's) is never moved or removed on the strength of what a look read before it
// took the lock.
const TRASH = fileURLToPath(new URL('../app/trash.ts', import.meta.url));
const DAY = 86_400_000;
const agent = { OTEA_AGENT: 'claude' };

describe('the deletion engine under concurrent processes', () => {
  let repo: TempRepo;
  let work: string;
  let id: string;
  let name: string;
  let data: string;
  const home = () => oteaHome();
  const trashDir = () => join(home(), 'trash', id);
  const marker = (dir: string) => join(dir, 'evidence-marker.txt');
  const manifestPath = () => join(trashDir(), 'manifest.json');
  const manifest = () => JSON.parse(readFileSync(manifestPath(), 'utf8'));
  const setManifest = (change: object) =>
    writeFileSync(manifestPath(), JSON.stringify({ ...manifest(), ...change }));

  const json = async (...argv: string[]) => {
    const { code, out, err } = await cliAt(repo.dir, agent)(...argv, '--json');
    expect(code, err).toBe(0);
    return JSON.parse(out);
  };
  const killedAt = async (step: string, ...argv: string[]) => {
    process.env.OTEA_TRASH_CRASH = step;
    try {
      return await spawnPerson(repo.dir, ...argv, '--json');
    } finally {
      delete process.env.OTEA_TRASH_CRASH;
    }
  };
  const person = (...argv: string[]) => cliAt(repo.dir)(...argv);
  const registeredRows = () => {
    const db = openRegistry(process.env);
    try {
      return (
        db.prepare('SELECT COUNT(*) AS n FROM projects WHERE id = ?').get(id) as { n: number }
      ).n;
    } finally {
      db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    work = mkdtempSync(join(tmpdir(), 'otea-peers-'));
    await json('init');
    ({ id, name, dataDir: data } = await json('projects', 'current'));
    presetCollection(repo.dir, 'tasks');
    await json('create', '--collection', 'tasks', '--title', 'Precious');
    writeFileSync(marker(data), 'mine');
  });

  afterEach(() => {
    repo.remove();
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  });

  // The two processes of a race. A takes the registry's lock (`hold`: before the look starts; else when
  // the look pauses at `pause`), waits for the look to be at the gap, does `action` and commits. B is the
  // look: tidyTrash in a process of its own, with the lock's patience of a delete.
  type Race = {
    hold: boolean;
    pause?: string;
    action: 'register' | 'purging' | 'fresh-kept' | 'fresh-kept-with-parked';
    purge: boolean;
  };
  async function race({ hold, pause, action, purge }: Race): Promise<void> {
    const trigger = join(work, 'trigger');
    const locked = join(work, 'a-locked');
    const peerA = join(work, 'a.mjs');
    writeFileSync(
      peerA,
      `import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const spec = JSON.parse(process.env.SPEC);
const db = new DatabaseSync(spec.registry);
db.exec('PRAGMA busy_timeout = 20000');
const wait = async (file) => { for (let i = 0; i < 1000 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 20)); };
if (spec.hold) { db.exec('BEGIN IMMEDIATE'); writeFileSync(spec.locked, 'x'); }
await wait(spec.trigger);
await new Promise((r) => setTimeout(r, spec.hold ? 300 : 100));
if (!spec.hold) db.exec('BEGIN IMMEDIATE');
const manifest = () => JSON.parse(readFileSync(spec.manifest, 'utf8'));
if (spec.action === 'register') {
  db.prepare("INSERT INTO projects (id, name, storage, data_dir) VALUES (?, ?, 'common', ?)").run(spec.id, spec.name, 'data/' + spec.id);
} else if (spec.action === 'purging') {
  writeFileSync(spec.manifest, JSON.stringify({ ...manifest(), state: 'purging' }));
} else {
  writeFileSync(spec.manifest, JSON.stringify({ ...manifest(), state: 'kept', lived: 0, lastSeen: Date.now() }));
  if (spec.action === 'fresh-kept-with-parked') { mkdirSync(spec.parked, { recursive: true }); writeFileSync(spec.parked + '/new.txt', 'new'); }
}
db.exec('COMMIT');
db.close();
`,
    );
    const spec = {
      registry: join(home(), 'registry.db'),
      hold,
      trigger,
      locked,
      action,
      id,
      name,
      manifest: manifestPath(),
      parked: join(trashDir(), 'data'),
    };
    const a = spawn(process.execPath, ['--no-warnings', peerA], {
      env: { ...process.env, SPEC: JSON.stringify(spec) },
      stdio: 'inherit',
    });
    const exited = (child: typeof a) =>
      new Promise<number | null>((resolve) => child.once('exit', resolve));
    const aDone = exited(a);
    if (hold) await until(() => existsSync(locked), 15_000);
    const look = `import { writeFileSync } from 'node:fs';
import { tidyTrash } from ${JSON.stringify(pathToFileURL(TRASH).href)};
if (process.env.HOLD === '1') writeFileSync(${JSON.stringify(trigger)}, 'x');
tidyTrash(process.env, new Date(Number(process.env.NOW)), { mayPurge: process.env.PURGE === '1', uptime: () => Number(process.env.UP) });`;
    const b = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', look], {
      env: {
        ...process.env,
        HOLD: hold ? '1' : '0',
        PURGE: purge ? '1' : '0',
        NOW: String(Date.now()),
        UP: String(process.uptime() + 1e6),
        OTEA_LOOK_PATIENCE_MS: '15000',
        ...(pause ? { OTEA_TRASH_PAUSE: pause, OTEA_TRASH_PAUSE_FILE: trigger } : {}),
      },
      stdio: 'inherit',
    });
    expect(await exited(b)).toBe(0);
    expect(await aDone).toBe(0);
  }

  // A kept project whose delete did not move the folder (killed after the registry's delete), or one
  // that is parked, or one whose days are over, or one the person chose to delete for good.
  const unparked = async () =>
    expect((await killedAt('delete:registry', 'projects', 'delete', id)).code).toBe(97);
  const parked = async () =>
    expect((await person('projects', 'delete', id, '--json')).code).toBe(0);
  const expired = async () => {
    await parked();
    setManifest({ lived: 32 * DAY });
  };
  const chosenUnmoved = async () =>
    expect(
      (await killedAt('purge:marked', 'projects', 'delete', id, '--now', '--name', name)).code,
    ).toBe(97);
  const somewhere = () => existsSync(marker(data)) || existsSync(marker(join(trashDir(), 'data')));

  it('a look waiting for the lock does not park the data of a project another process registers meanwhile', async () => {
    await unparked();

    await race({ hold: true, action: 'register', purge: false });

    expect(registeredRows()).toBe(1);
    expect(existsSync(marker(data))).toBe(true);
    // The manifest of a project that is live is a leftover: the look that saw it registered takes it away.
    expect(existsSync(manifestPath())).toBe(false);
  }, 60_000);

  it('a look waiting for the lock does not purge a project another process registers meanwhile', async () => {
    await expired();

    await race({ hold: true, action: 'register', purge: true });

    expect(registeredRows()).toBe(1);
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  }, 60_000);

  it('a registration in the gap between a look’s decision and its park keeps the data where it is', async () => {
    await unparked();

    await race({ hold: false, pause: 'look:before-park', action: 'register', purge: false });

    expect(registeredRows()).toBe(1);
    expect(existsSync(marker(data))).toBe(true);
  }, 60_000);

  it('a registration in the gap between a look’s decision and its purge keeps the data where it is', async () => {
    await chosenUnmoved();

    await race({ hold: false, pause: 'look:before-purge', action: 'register', purge: true });

    expect(registeredRows()).toBe(1);
    expect(existsSync(marker(data))).toBe(true);
  }, 60_000);

  it('a count that waits for the lock never turns a purging project back into a kept one', async () => {
    await parked();

    await race({ hold: true, action: 'purging', purge: false });

    expect(manifest().state).toBe('purging');
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  }, 60_000);

  it('an expiry decided before a restore and a new delete does not purge the 30 days that began after', async () => {
    await expired();

    await race({ hold: true, action: 'fresh-kept', purge: true });

    expect(manifest().state).toBe('kept');
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  }, 60_000);

  it('a purge acts only on a manifest still marked purging: a project kept again in the gap is not purged', async () => {
    await expired();

    await race({ hold: false, pause: 'look:before-purge', action: 'fresh-kept', purge: true });

    expect(manifest().state).toBe('kept');
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  }, 60_000);

  it('the last step of a purge checks again: data parked by a new delete in the gap stays', async () => {
    await chosenUnmoved();

    await race({
      hold: false,
      pause: 'purge:before-final',
      action: 'fresh-kept-with-parked',
      purge: true,
    });

    expect(existsSync(join(trashDir(), 'data', 'new.txt'))).toBe(true);
    expect(manifest().state).toBe('kept');
  }, 60_000);

  // How long this machine, now, takes to give up a wait of `ms` for the registry's held lock.
  const waitOf = (ms: number): number => {
    const db = new DatabaseSync(join(home(), 'registry.db'));
    try {
      db.exec(`PRAGMA busy_timeout = ${ms}`);
      const started = Date.now();
      expect(() => db.exec('BEGIN IMMEDIATE')).toThrow();
      return Date.now() - started;
    } finally {
      db.close();
    }
  };

  describe('a look and the registry’s lock', () => {
    it('does not wait for a lock another process holds for long: a busy registry is looked at next time', async () => {
      await parked();
      setManifest({ lastSeen: Date.now() - 10 * 60_000 });
      const locked = join(work, 'a-locked');
      const peer = join(work, 'hold.mjs');
      writeFileSync(
        peer,
        `import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(home(), 'registry.db'))});
db.exec('BEGIN IMMEDIATE'); writeFileSync(${JSON.stringify(locked)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
      );
      const holder = spawn(process.execPath, ['--no-warnings', peer], { stdio: 'inherit' });
      try {
        await until(() => existsSync(locked), 15_000);
        process.env.OTEA_LOOK_PATIENCE_MS = '150';
        const one = waitOf(150);
        const started = Date.now();

        expect(() => tidyTrash(process.env, new Date(), { mayPurge: true })).not.toThrow();

        // The look's own short wait, not the 5 s a delete waits (some 33 of these).
        expect(Date.now() - started).toBeLessThan(10 * Math.max(one, waitOf(150)));
      } finally {
        delete process.env.OTEA_LOOK_PATIENCE_MS;
        holder.kill();
        await new Promise((resolve) => holder.once('exit', resolve));
      }
    }, 60_000);

    it('takes no lock at all for a kept project that is parked, not expired and counted a moment ago', async () => {
      await parked();
      // The home is shared by the tests of this file: only this project is looked at.
      for (const other of readdirSync(join(home(), 'trash'))) {
        if (other !== id)
          rmSync(join(home(), 'trash', other), { recursive: true, force: true, maxRetries: 10 });
      }
      const trigger = join(work, 'a-locked');
      const peer = join(work, 'hold.mjs');
      writeFileSync(
        peer,
        `import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(home(), 'registry.db'))});
db.exec('BEGIN IMMEDIATE'); writeFileSync(${JSON.stringify(trigger)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
      );
      const holder = spawn(process.execPath, ['--no-warnings', peer], { stdio: 'inherit' });
      try {
        await until(() => existsSync(trigger), 15_000);
        process.env.OTEA_LOOK_PATIENCE_MS = '4000';
        const started = Date.now();

        tidyTrash(process.env, new Date(), { mayPurge: true });

        // With the lock held by another process, a look that took the lock would wait 4 s for it.
        expect(Date.now() - started).toBeLessThan(2000);
      } finally {
        delete process.env.OTEA_LOOK_PATIENCE_MS;
        holder.kill();
        await new Promise((resolve) => holder.once('exit', resolve));
      }
    }, 60_000);
  });

  describe('migrating over a kept project', () => {
    it.each(['held', 'parked'] as const)(
      'refuses, and the only copy of a project kept %s stays',
      async (how) => {
        const local = tempGitRepo();
        try {
          const own = cliAt(local.dir, agent);
          await own('init', '--local');
          expect((await own('migrate', '--to', 'common')).code).toBe(0);
          const current = JSON.parse((await own('projects', 'current', '--json')).out);
          writeFileSync(join(current.dataDir, 'only-copy.txt'), 'only copy');
          if (how === 'held') {
            process.env.OTEA_TRASH_CRASH = 'delete:registry';
            try {
              await spawnPerson(local.dir, 'projects', 'delete', current.id, '--json');
            } finally {
              delete process.env.OTEA_TRASH_CRASH;
            }
          } else {
            expect((await cliAt(local.dir)('projects', 'delete', current.id, '--json')).code).toBe(
              0,
            );
          }
          // The backup put back as the project's own folder, as a person undoing the migration does.
          const backup = readdirSync(local.dir).find((entry) =>
            entry.startsWith('.otea.migrated-'),
          );
          expect(backup).toBeDefined();
          renameSync(join(local.dir, backup as string), join(local.dir, '.otea'));

          const again = await own('migrate', '--to', 'common');

          expect(again.code).not.toBe(0);
          expect(again.err).toContain('kept');
          const copies = [
            join(oteaHome(), 'data', current.id),
            join(oteaHome(), 'trash', current.id, 'data'),
          ];
          expect(copies.some((dir) => existsSync(join(dir, 'only-copy.txt')))).toBe(true);
        } finally {
          local.remove();
        }
      },
      120_000,
    );
  });

  it('a registered project with a parked copy of older data keeps both, and says so', async () => {
    await parked();
    const registry = openRegistry(process.env);
    try {
      insertRegisteredProject(registry, { id, name, storage: 'common', dataDir: data });
    } finally {
      registry.close();
    }
    setManifest({ lastSeen: Date.now() - 10 * 60_000 });

    tidyTrash(process.env, new Date(), { mayPurge: true });

    expect(existsSync(manifestPath())).toBe(true);
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
    expect(keptProjects(process.env).find((each) => each.id === id)).toMatchObject({
      alsoLive: true,
    });
    // and a later purge does not touch what the manifest guards
    setManifest({ state: 'purging' });
    tidyTrash(process.env, new Date(), { mayPurge: true });
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  });

  it('restore never purges the project it brings back, even when its days are over', async () => {
    await expired();

    const back = await person('projects', 'restore', id, '--json');

    expect(back.code, back.err).toBe(0);
    expect(existsSync(marker(data))).toBe(true);
    expect(registeredRows()).toBe(1);
  }, 60_000);

  it('says «less than a day» at 29.99 days, and restores', async () => {
    await parked();
    setManifest({ lived: 29.99 * DAY });

    const listed = await person('projects', 'list');
    const kept = keptProjects(process.env).find((each) => each.id === id);

    expect(kept?.daysLeft).toBe(0);
    expect(listed.out).toContain('less than a day left');
    expect(listed.out).not.toContain('at least 1 day');
    expect((await person('projects', 'restore', id, '--json')).code).toBe(0);
  }, 60_000);

  it('a clock that swings 40 times counts what the computer lived, and a corrected clock counts on', async () => {
    await parked();
    const start = manifest().lastSeen as number;
    let up = manifest().lastUptime as number;
    let wall = start;
    for (let swing = 0; swing < 40; swing++) {
      wall += swing % 2 === 0 ? 365 * DAY : -365 * DAY;
      up += 60;
      tidyTrash(process.env, new Date(wall), { mayPurge: true, uptime: () => up });
    }
    expect(manifest().lived).toBeLessThan(2 * 3600 * 1000);
    // The clock is corrected, and real days go by: they count, one at a time.
    for (let d = 1; d <= 3; d++) {
      wall += DAY;
      up += 86_400;
      tidyTrash(process.env, new Date(wall), { mayPurge: true, uptime: () => up });
    }
    expect(manifest().lived).toBeGreaterThan(2.9 * DAY);
    expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);
  }, 60_000);

  it('lists a trash folder that holds data and no manifest it can read, and touches nothing', async () => {
    const stray = join(home(), 'trash', 'stray-abcdef');
    mkdirSync(join(stray, 'data'), { recursive: true });
    writeFileSync(join(stray, 'data', 'x.txt'), 'x');
    writeFileSync(join(stray, 'manifest.json'), '{ half a manifest');

    tidyTrash(process.env, new Date(), { mayPurge: true });
    const listed = await person('projects', 'list');

    expect(keptProjects(process.env).find((each) => each.id === 'stray-abcdef')).toMatchObject({
      unreadable: true,
    });
    expect(listed.out).toContain('stray-abcdef');
    expect(existsSync(join(stray, 'data', 'x.txt'))).toBe(true);
    expect(trashed(process.env).find((each) => each.id === 'stray-abcdef')).toBeUndefined();
  });

  describe('what is said when there is nothing to bring back', () => {
    it('does not say it is kept when its data folder was missing', async () => {
      rmSync(data, { recursive: true, force: true, maxRetries: 10 });

      const done = await person('projects', 'delete', id);

      expect(done.code, done.err).toBe(0);
      expect(done.out).toContain('nothing was kept');
      expect(done.out).not.toContain('Kept ');
      expect(keptProjects(process.env).find((each) => each.id === id)).toBeUndefined();
    }, 60_000);

    it('says that two folders hold the data when the trash already had one, and moves neither', async () => {
      mkdirSync(join(trashDir(), 'data'), { recursive: true });
      writeFileSync(join(trashDir(), 'data', 'older.txt'), 'older');

      const done = await person('projects', 'delete', id);

      expect(done.code, done.err).toBe(0);
      expect(done.out).toContain('two folders hold its data');
      expect(existsSync(marker(data))).toBe(true);
      expect(existsSync(join(trashDir(), 'data', 'older.txt'))).toBe(true);
    }, 60_000);

    it('restores although the data folder’s parent is gone, and says what is true when a move fails', async () => {
      await parked();
      rmSync(join(home(), 'data'), { recursive: true, force: true, maxRetries: 10 });

      const back = await person('projects', 'restore', id, '--json');

      expect(back.code, back.err).toBe(0);
      expect(existsSync(marker(data))).toBe(true);
    }, 60_000);

    it('a restore with no data anywhere says nothing is left, not that another program holds it', async () => {
      await parked();
      rmSync(join(trashDir(), 'data'), { recursive: true, force: true, maxRetries: 10 });

      const back = await person('projects', 'restore', id);

      expect(back.code).not.toBe(0);
      expect(back.err).toContain('Nothing of');
      expect(back.err).not.toContain('Another program');
    }, 60_000);
  });

  describe('the second review’s cheap points', () => {
    it('3: deleting a live project for good refuses while an older kept copy is parked, naming both folders', async () => {
      mkdirSync(join(trashDir(), 'data'), { recursive: true });
      writeFileSync(join(trashDir(), 'data', 'older.txt'), 'older');

      const refused = await person('projects', 'delete', id, '--now', '--name', name);

      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(data);
      expect(refused.err).toContain(join(trashDir(), 'data'));
      expect(existsSync(marker(data))).toBe(true);
      expect(existsSync(join(trashDir(), 'data', 'older.txt'))).toBe(true);
      expect(registeredRows()).toBe(1);
    }, 60_000);

    it('4: at the end of the days, two folders holding the data are not purged: both stay', async () => {
      await unparked();
      mkdirSync(join(trashDir(), 'data'), { recursive: true });
      writeFileSync(join(trashDir(), 'data', 'older.txt'), 'older');
      setManifest({ lived: 40 * DAY });

      tidyTrash(process.env, new Date(), { mayPurge: true });

      expect(existsSync(marker(data))).toBe(true);
      expect(existsSync(join(trashDir(), 'data', 'older.txt'))).toBe(true);
      expect(manifest().state).toBe('kept');
    }, 60_000);

    it('5: a look that finds the lock busy stops there instead of waiting for every project', async () => {
      for (const n of ['aaaaaa', 'bbbbbb', 'cccccc', 'dddddd', 'eeeeee']) {
        const dir = join(home(), 'trash', `fake-${n}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, 'manifest.json'),
          JSON.stringify({
            version: 2,
            id: `fake-${n}`,
            name: n,
            storage: 'common',
            paths: [],
            agentHomes: [],
            facts: {},
            deletedAt: '2026-01-01T00:00:00.000Z',
            lived: 0,
            lastSeen: 0,
            lastUptime: 0,
            state: 'kept',
          }),
        );
      }
      const locked = join(work, 'a-locked');
      const peer = join(work, 'hold.mjs');
      writeFileSync(
        peer,
        `import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(home(), 'registry.db'))});
db.exec('BEGIN IMMEDIATE'); writeFileSync(${JSON.stringify(locked)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
      );
      const holder = spawn(process.execPath, ['--no-warnings', peer], { stdio: 'inherit' });
      try {
        await until(() => existsSync(locked), 15_000);
        process.env.OTEA_LOOK_PATIENCE_MS = '300';
        const one = waitOf(300);
        const started = Date.now();

        tidyTrash(process.env, new Date(), { mayPurge: true });

        // One wait, not one per project (five of them): told in waits as long as this machine makes
        // them, for a busy one stretches 300 ms to more than a second.
        expect(Date.now() - started).toBeLessThan(3 * Math.max(one, waitOf(300)));
      } finally {
        delete process.env.OTEA_LOOK_PATIENCE_MS;
        holder.kill();
        await new Promise((resolve) => holder.once('exit', resolve));
      }
    }, 60_000);

    it('6: one project whose folder is a link is listed as unreadable, and the rest of the list stands', async () => {
      await parked();
      const outside = mkdtempSync(join(tmpdir(), 'otea-link-'));
      const bad = 'linked-abcdef';
      mkdirSync(join(home(), 'trash', bad), { recursive: true });
      writeFileSync(
        join(home(), 'trash', bad, 'manifest.json'),
        JSON.stringify({
          version: 2,
          id: bad,
          name: 'linked',
          storage: 'common',
          paths: [],
          agentHomes: [],
          facts: {},
          deletedAt: '2026-01-01T00:00:00.000Z',
          lived: 0,
          lastSeen: Date.now(),
          lastUptime: 0,
          state: 'kept',
        }),
      );
      mkdirSync(join(home(), 'data'), { recursive: true });
      symlinkSync(outside, join(home(), 'data', bad), 'junction');
      try {
        const listed = keptProjects(process.env);

        expect(listed.find((each) => each.id === id)).toBeDefined();
        expect(listed.find((each) => each.id === bad)).toMatchObject({ unreadable: true });
        expect(readdirSync(outside)).toEqual([]);
      } finally {
        rmSync(join(home(), 'data', bad), { force: true, recursive: false });
        rmSync(outside, { recursive: true, force: true, maxRetries: 10 });
      }
    }, 60_000);

    it('7: otea projects delete <id> --now deletes a kept project for good, with its name; without --now it says so', async () => {
      await parked();

      const soft = await person('projects', 'delete', id);
      expect(soft.code).not.toBe(0);
      expect(soft.err).toContain('--now');
      const wrong = await person('projects', 'delete', id, '--now', '--name', 'nope');
      expect(wrong.code).toBe(7);
      expect(existsSync(marker(join(trashDir(), 'data')))).toBe(true);

      const done = await person('projects', 'delete', id, '--now', '--name', name, '--json');

      expect(done.code, done.err).toBe(0);
      expect(JSON.parse(done.out).status).toBe('deleted');
      expect(existsSync(trashDir())).toBe(false);
    }, 60_000);
  });

  it('1: a project deleted for good whose folder is still held is listed as finishing', async () => {
    await chosenUnmoved();

    const listed = keptProjects(process.env).find((each) => each.id === id);

    expect(listed).toMatchObject({ finishing: true, folderHeld: true });
  }, 60_000);

  it('C: no days run while two folders stand: removing the stray one after the days are over leaves the data, with at least a week left', async () => {
    await unparked();
    mkdirSync(join(trashDir(), 'data'), { recursive: true });
    writeFileSync(join(trashDir(), 'data', 'older.txt'), 'older');
    setManifest({ lived: 40 * DAY });

    // A look with both folders there: nothing is purged, and no more days are counted.
    tidyTrash(process.env, new Date(Date.now() + 2 * DAY), { mayPurge: true, uptime: () => 1e9 });
    // The person removes the stray folder, as Otea advised; the next look must not purge the real data.
    rmSync(join(trashDir(), 'data'), { recursive: true, force: true, maxRetries: 10 });
    tidyTrash(process.env, new Date(Date.now() + 2 * DAY + 5 * 60_000), {
      mayPurge: true,
      uptime: () => 1e9 + 300,
    });

    expect(existsSync(marker(data)) || existsSync(marker(join(trashDir(), 'data')))).toBe(true);
    expect(
      keptProjects(process.env).find((each) => each.id === id)?.daysLeft,
    ).toBeGreaterThanOrEqual(7);
    const back = await person('projects', 'restore', id, '--json');
    expect(back.code, back.err).toBe(0);
    expect(existsSync(marker(data))).toBe(true);
  }, 60_000);

  it('D: a purge from the kept list whose second lock stays busy answers finishing, never «nothing deleted»', async () => {
    await parked();
    const trigger = join(work, 'pause');
    const peer = join(work, 'late.mjs');
    const locked = join(work, 'locked');
    const lost = join(work, 'lost');
    // The peer takes the lock when the purge says it is at the gap, and keeps it until this test ends
    // it: the 5 s a delete waits last longer on a busy machine. It says when it has not, in files the
    // test reads: it never takes the lock unasked (no trigger: it ends, `lost` says so), and it keeps
    // its connection in use, for a connection nobody holds is collected and closed with the lock it
    // took (CI, macOS: the purge found the registry free and said «deleted»).
    writeFileSync(
      peer,
      `import { DatabaseSync } from 'node:sqlite';
import { existsSync, writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(home(), 'registry.db'))});
db.exec('PRAGMA busy_timeout = 20000');
for (let i = 0; i < 1000 && !existsSync(${JSON.stringify(trigger)}); i++) await new Promise((r) => setTimeout(r, 20));
if (!existsSync(${JSON.stringify(trigger)})) { writeFileSync(${JSON.stringify(lost)}, 'no trigger'); process.exit(2); }
db.exec('BEGIN IMMEDIATE'); writeFileSync(${JSON.stringify(locked)}, 'x');
const keep = setInterval(() => { if (!db.isTransaction) { writeFileSync(${JSON.stringify(lost)}, 'no transaction'); process.exit(3); } }, 100);
setTimeout(() => clearInterval(keep), 50_000);`,
    );
    const holder = spawn(process.execPath, ['--no-warnings', peer], { stdio: 'inherit' });
    process.env.OTEA_TRASH_PAUSE = 'purge-kept:marked';
    process.env.OTEA_TRASH_PAUSE_FILE = trigger;
    process.env.OTEA_TRASH_PAUSE_GO = locked;
    try {
      const removal = purgeKept(process.env, id);

      // Without the peer's lock the purge has nothing to be refused by, and proves nothing.
      expect(existsSync(locked), 'the peer never took the registry lock').toBe(true);
      expect(
        existsSync(lost) ? readFileSync(lost, 'utf8') : undefined,
        'the peer let the registry lock go before the purge tried',
      ).toBeUndefined();
      expect(removal.status).toBe('finishing');
      expect(manifest().state).toBe('purging');
    } finally {
      delete process.env.OTEA_TRASH_PAUSE;
      delete process.env.OTEA_TRASH_PAUSE_FILE;
      delete process.env.OTEA_TRASH_PAUSE_GO;
      holder.kill();
      await new Promise((resolve) => holder.once('exit', resolve));
    }
  }, 60_000);

  it('E: a name shared by a kept and a live project is refused with both ids, never taken for the live one', async () => {
    await parked();
    const folder = join(mkdtempSync(join(tmpdir(), 'otea-same-')), name);
    mkdirSync(folder);
    execFileSync('git', ['init', '--quiet'], { cwd: folder });
    const twin = JSON.parse((await cliAt(folder, agent)('init', '--json')).out);

    const refused = await person('projects', 'delete', name, '--now', '--name', name);

    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(id);
    expect(refused.err).toContain(twin.id);
    expect(refused.err).toContain('id');
    rmSync(join(folder, '..'), { recursive: true, force: true, maxRetries: 10 });
  }, 60_000);

  it('what an agent in the folder of a deleted project is told is true of every state', async () => {
    await parked();
    const say = () =>
      deletedMessage(process.env, trashed(process.env).find((each) => each.id === id) as never);
    expect(say()).toContain('kept for at least');
    expect(say()).toContain(`otea projects restore ${id}`);
    setManifest({ lived: 29.9 * DAY });
    expect(say()).toContain('less than a day more');
    // Two folders: kept, but it cannot be brought back by itself, and no days are promised.
    mkdirSync(data, { recursive: true });
    expect(say()).toContain('cannot be brought back by itself');
    expect(say()).not.toContain('at least');
    rmSync(data, { recursive: true, force: true, maxRetries: 10 });
    // Nothing left of it.
    rmSync(join(trashDir(), 'data'), { recursive: true, force: true, maxRetries: 10 });
    expect(say()).toContain('Nothing of it is kept');
    expect(say()).not.toContain('restore');
    // Deleted for good, its folder still to go.
    setManifest({ state: 'purging' });
    expect(say()).toContain('deleted for good');
    expect(say()).not.toContain('restore');
  }, 60_000);

  describe('the days after a reboot', () => {
    const start = async () => {
      await parked();
      return { base: manifest().lastSeen as number };
    };
    const kept = () => existsSync(marker(join(trashDir(), 'data')));

    it('thirty reboots, each with the clock 3 h ahead and then corrected, do not purge before 30 real days', async () => {
      const { base } = await start();
      for (let d = 1; d <= 30; d++) {
        const real = base + d * DAY;
        // A boot with the clock 3 h ahead, then the clock is corrected an hour later.
        tidyTrash(process.env, new Date(real + 3 * 3600_000), { mayPurge: true, uptime: () => 60 });
        tidyTrash(process.env, new Date(real + 3600_000), { mayPurge: true, uptime: () => 3660 });
        if (d < 30) expect(kept(), 'day ' + d).toBe(true);
      }
      expect(manifest().lived).toBeLessThan(31 * DAY);
      // and it is purged, later than a clock that is right would (the skew is taken off): by about day 35
      let purgedOn = 0;
      for (let d = 31; d <= 40 && purgedOn === 0; d++) {
        const real = base + d * DAY;
        tidyTrash(process.env, new Date(real + 3 * 3600_000), { mayPurge: true, uptime: () => 60 });
        tidyTrash(process.env, new Date(real + 3600_000), { mayPurge: true, uptime: () => 3660 });
        if (!existsSync(trashDir())) purgedOn = d;
      }
      expect(purgedOn).toBeGreaterThan(0);
      expect(purgedOn).toBeLessThanOrEqual(36);
    }, 120_000);

    it('a computer that is off every night purges by about day 31, not months later', async () => {
      const { base } = await start();
      let purgedOn = 0;
      for (let d = 1; d <= 40 && purgedOn === 0; d++) {
        for (let hour = 0; hour < 10; hour++) {
          const now = base + d * DAY + (8 + hour) * 3600_000;
          tidyTrash(process.env, new Date(now), { mayPurge: true, uptime: () => 60 + hour * 3600 });
        }
        if (!existsSync(trashDir())) purgedOn = d;
        else if (d < 30) expect(kept(), 'day ' + d).toBe(true);
      }
      expect(purgedOn).toBeGreaterThanOrEqual(30);
      expect(purgedOn).toBeLessThanOrEqual(33);
    }, 120_000);

    it('purges at 31 counted days while every surface says 30', async () => {
      await parked();
      setManifest({ lived: 30.5 * DAY });
      expect(keptProjects(process.env).find((each) => each.id === id)?.daysLeft).toBe(0);
      tidyTrash(process.env, new Date(), { mayPurge: true });
      expect(kept()).toBe(true);

      setManifest({ lived: 31 * DAY });
      tidyTrash(process.env, new Date(), { mayPurge: true });

      expect(existsSync(trashDir())).toBe(false);
    }, 60_000);
  });
});
