import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openRegistry, oteaHome } from '../app/home.ts';
import { keptProjects, tidyTrash, trashed } from '../app/trash.ts';
import { cliAt, presetCollection, spawnPerson, type TempRepo, tempGitRepo } from './testing.ts';

// The process is killed for real, at each named step of a delete, a purge and a restore, in a child
// process; then the projects are looked at again, and what is on disk is checked. The registry decides:
// a registered project is live and its data is never moved or removed, whatever a manifest says.
describe('what a crash leaves, and what the next look makes of it', () => {
  let repo: TempRepo;
  let id: string;
  let name: string;
  let data: string;
  const home = () => oteaHome();
  const trash = () => join(home(), 'trash', id);
  const agent = { OTEA_AGENT: 'claude' };

  const json = async (...argv: string[]) => {
    const { code, out, err } = await cliAt(repo.dir, agent)(...argv, '--json');
    expect(code, err).toBe(0);
    return JSON.parse(out);
  };
  const registered = () => {
    const db = openRegistry(process.env);
    try {
      return (
        db.prepare('SELECT COUNT(*) AS n FROM projects WHERE id = ?').get(id) as { n: number }
      ).n;
    } finally {
      db.close();
    }
  };
  // Runs the person's command in a child that ends at `step`.
  const killedAt = async (step: string, ...argv: string[]) => {
    process.env.OTEA_TRASH_CRASH = step;
    try {
      return await spawnPerson(repo.dir, ...argv, '--json');
    } finally {
      delete process.env.OTEA_TRASH_CRASH;
    }
  };
  const look = () => tidyTrash(process.env, new Date(), { mayPurge: true });

  beforeEach(async () => {
    repo = tempGitRepo();
    ({ id, name, dataDir: data } = await json('init').then(() => json('projects', 'current')));
    presetCollection(repo.dir, 'tasks');
    await json('create', '--collection', 'tasks', '--title', 'Precious');
    writeFileSync(join(data, 'evidence-marker.txt'), 'mine');
  });

  afterEach(() => repo.remove());

  it.each([['delete:manifest', 'before the registry lost the project']])(
    '%s (%s): the project is still live, its data is never touched, and the manifest goes',
    async (step) => {
      const killed = await killedAt(step, 'projects', 'delete', id);
      expect(killed.code).toBe(97);

      look();

      expect(registered()).toBe(1);
      expect(existsSync(join(data, 'evidence-marker.txt'))).toBe(true);
      expect(trashed(process.env).find((each) => each.id === id)).toBeUndefined();
      expect((await cliAt(repo.dir, agent)('list')).code).toBe(0);
    },
  );

  it.each(['delete:registry', 'delete:park'])(
    '%s: it is kept, finished by the next look, and restore brings back everything',
    async (step) => {
      expect((await killedAt(step, 'projects', 'delete', id)).code).toBe(97);

      look();

      expect(registered()).toBe(0);
      expect(existsSync(data)).toBe(false);
      expect(keptProjects(process.env).find((k) => k.id === id)).toMatchObject({
        daysLeft: 30,
        folderHeld: false,
      });
      const back = await cliAt(repo.dir)('projects', 'restore', id, '--json');
      expect(back.code, back.err).toBe(0);
      expect(existsSync(join(data, 'evidence-marker.txt'))).toBe(true);
      expect(registered()).toBe(1);
    },
  );

  it.each(['purge:marked', 'purge:doomed', 'purge:gone'])(
    '%s: deleting for good is finished by the next look, and nothing of it is left',
    async (step) => {
      expect((await killedAt(step, 'projects', 'delete', id, '--now', '--name', name)).code).toBe(
        97,
      );

      look();
      look();

      expect(registered()).toBe(0);
      expect(existsSync(data)).toBe(false);
      expect(existsSync(trash())).toBe(false);
    },
  );

  it.each([
    ['restore:moved', false],
    ['restore:registered', true],
  ] as const)(
    '%s: the data is safe, and live is %s: only that outcome, and a restore can be repeated',
    async (step, live) => {
      const gone = await cliAt(repo.dir)('projects', 'delete', id, '--json');
      expect(gone.code, gone.err).toBe(0);
      expect((await killedAt(step, 'projects', 'restore', id)).code).toBe(97);

      look();

      expect(registered()).toBe(live ? 1 : 0);
      if (live) {
        expect(existsSync(join(data, 'evidence-marker.txt'))).toBe(true);
        expect(trashed(process.env).find((each) => each.id === id)).toBeUndefined();
      } else {
        // Registered nowhere, kept, its data safe where the look left it: and restoring goes on from there.
        expect(trashed(process.env).find((each) => each.id === id)?.state).toBe('kept');
        expect(
          existsSync(join(data, 'evidence-marker.txt')) ||
            existsSync(join(trash(), 'data', 'evidence-marker.txt')),
        ).toBe(true);
        const again = await cliAt(repo.dir)('projects', 'restore', id, '--json');
        expect(again.code, again.err).toBe(0);
        expect(registered()).toBe(1);
        expect(existsSync(join(data, 'evidence-marker.txt'))).toBe(true);
      }
    },
  );

  it('a manifest for a live project is taken away by a look, and its data is never moved or purged', async () => {
    const gone = await cliAt(repo.dir)('projects', 'delete', id, '--json');
    expect(gone.code, gone.err).toBe(0);
    const back = await cliAt(repo.dir)('projects', 'restore', id, '--json');
    expect(back.code, back.err).toBe(0);
    // A manifest that outlived its project (a restore that did not clean up), already expired and purging.
    mkdirSync(trash(), { recursive: true });
    writeFileSync(
      join(trash(), 'manifest.json'),
      JSON.stringify({
        version: 2,
        id,
        name,
        storage: 'common',
        paths: [],
        agentHomes: [],
        facts: {},
        deletedAt: '2020-01-01T00:00:00.000Z',
        lived: 1e12,
        lastSeen: 0,
        state: 'purging',
      }),
    );

    look();

    expect(registered()).toBe(1);
    expect(existsSync(join(data, 'evidence-marker.txt'))).toBe(true);
    expect(existsSync(join(trash(), 'manifest.json'))).toBe(false);
  });

  it('a restore finding two folders keeps both and says where', async () => {
    const gone = await cliAt(repo.dir)('projects', 'delete', id, '--json');
    expect(gone.code, gone.err).toBe(0);
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'stranger.txt'), 'not the project');

    const refused = await cliAt(repo.dir)('projects', 'restore', id);

    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(data);
    expect(existsSync(join(data, 'stranger.txt'))).toBe(true);
    expect(existsSync(join(trash(), 'data', 'evidence-marker.txt'))).toBe(true);
    // and a look touches neither
    look();
    expect(existsSync(join(data, 'stranger.txt'))).toBe(true);
    expect(existsSync(join(trash(), 'data', 'evidence-marker.txt'))).toBe(true);
  });

  it('two processes that delete the same project at once: one does it, the other leaves', async () => {
    const [a, b] = await Promise.all([
      spawnPerson(repo.dir, 'projects', 'delete', id, '--json'),
      spawnPerson(repo.dir, 'projects', 'delete', id, '--json'),
    ]);

    expect([a.code, b.code].filter((code) => code === 0)).toHaveLength(1);
    expect(registered()).toBe(0);
    // Windows moves no folder whose database is open (the one that leaves may still have it): then the
    // winner says the folder is held, and the next look moves it. The one that leaves looks too as it
    // starts, so the move may be done by now. What is promised is the data whole, in one of the two.
    const winner = JSON.parse((a.code === 0 ? a : b).out) as { status: string; held: boolean };
    expect(winner.status).toBe('kept');
    const where = {
      held: winner.held,
      home: existsSync(join(data, 'evidence-marker.txt')),
      trash: existsSync(join(trash(), 'data', 'evidence-marker.txt')),
    };
    expect([
      { held: false, home: false, trash: true },
      { held: true, home: true, trash: false },
      { held: true, home: false, trash: true },
    ]).toContainEqual(where);
    await cliAt(repo.dir)('projects', 'list', '--json');
    expect(existsSync(join(trash(), 'data', 'evidence-marker.txt'))).toBe(true);
    expect(existsSync(data)).toBe(false);
  }, 60_000);

  it('a second delete that starts once the first said the folder is held finishes its move, and says there is no such project', async () => {
    const ready = join(repo.dir, 'open');
    const peer = spawn(
      process.execPath,
      [
        '--no-warnings',
        '--input-type=module',
        '-e',
        `import { DatabaseSync } from 'node:sqlite'; import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(data, 'otea.db'))}, { timeout: 10_000 }); db.prepare('SELECT 1 FROM sqlite_master').get();
writeFileSync(${JSON.stringify(ready)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
      ],
      { stdio: 'inherit' },
    );
    const ended = new Promise((resolve) => peer.once('exit', resolve));
    for (let i = 0; i < 750 && !existsSync(ready); i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    const first = await spawnPerson(repo.dir, 'projects', 'delete', id, '--json');
    expect(JSON.parse(first.out).held).toBe(process.platform === 'win32');
    peer.kill();
    await ended;

    const second = await spawnPerson(repo.dir, 'projects', 'delete', id, '--json');

    expect(second.code).not.toBe(0);
    expect(existsSync(join(trash(), 'data', 'evidence-marker.txt'))).toBe(true);
    expect(existsSync(data)).toBe(false);
  }, 60_000);

  it('a delete while another process has the database open keeps the data whole, and the next look moves it', async () => {
    const ready = join(repo.dir, 'open');
    const peer = spawn(
      process.execPath,
      [
        '--no-warnings',
        '--input-type=module',
        '-e',
        `import { DatabaseSync } from 'node:sqlite'; import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(data, 'otea.db'))}, { timeout: 10_000 }); db.prepare('SELECT 1 FROM sqlite_master').get();
writeFileSync(${JSON.stringify(ready)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
      ],
      { stdio: 'inherit' },
    );
    const ended = new Promise((resolve) => peer.once('exit', resolve));
    let held: boolean;
    try {
      for (let i = 0; i < 750 && !existsSync(ready); i++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      const done = await spawnPerson(repo.dir, 'projects', 'delete', id, '--json');
      expect(done.code, done.err).toBe(0);
      held = JSON.parse(done.out).held;
      expect(held).toBe(process.platform === 'win32');
      expect(existsSync(join(held ? data : join(trash(), 'data'), 'evidence-marker.txt'))).toBe(
        true,
      );
    } finally {
      peer.kill();
      await ended;
    }
    await cliAt(repo.dir)('projects', 'list', '--json');
    expect(existsSync(join(trash(), 'data', 'evidence-marker.txt'))).toBe(true);
    expect(existsSync(data)).toBe(false);
  }, 60_000);
});

// A link inside a project's own folder is a link: a purge or a move never follows it.
describe('a link inside the data folder', () => {
  let outside: string;
  let repo: TempRepo;

  beforeEach(() => {
    outside = mkdtempSync(join(tmpdir(), 'otea-outside-'));
    writeFileSync(join(outside, 'precious.txt'), 'x');
    repo = tempGitRepo();
  });
  afterEach(() => {
    rmSync(outside, { recursive: true, force: true, maxRetries: 10 });
    repo.remove();
  });

  const setup = async () => {
    const agent = { OTEA_AGENT: 'claude' };
    await cliAt(repo.dir, agent)('init');
    const current = JSON.parse((await cliAt(repo.dir, agent)('projects', 'current', '--json')).out);
    // A junction needs no right on Windows: if it cannot be made, the test fails.
    symlinkSync(outside, join(current.dataDir, 'linked'), 'junction');
    return current as { id: string; name: string };
  };

  it('moves with the folder as a link, and what it points at stays', async () => {
    const { id } = await setup();

    const moved = await cliAt(repo.dir)('projects', 'delete', id, '--json');

    expect(moved.code, moved.err).toBe(0);
    expect(readdirSync(outside)).toEqual(['precious.txt']);
  });

  it('is removed as a link by a purge, and what it points at stays', async () => {
    const { id, name } = await setup();

    const done = await cliAt(repo.dir)('projects', 'delete', id, '--now', '--name', name, '--json');

    expect(done.code, done.err).toBe(0);
    expect(JSON.parse(done.out).status).toBe('deleted');
    expect(readdirSync(outside)).toEqual(['precious.txt']);
    expect(existsSync(join(oteaHome(), 'data', id))).toBe(false);
  });
});
