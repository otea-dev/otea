import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { finishFreeing, freeDue, trashFile, useDiskHook } from '../app/disk.ts';
import { evidenceFile } from '../app/evidence.ts';
import { attachFiles } from '../app/intake.ts';
import { createItem } from '../app/items.ts';
import { openProject } from '../app/project.ts';
import { TRASH_DAYS } from '../core/disk.ts';
import { findEvidence, updateItemState } from '../store/queries.ts';
import { cliAt, presetCollection, type TempRepo, tempGitRepo, until } from './testing.ts';

// otea space: the person's, never an agent's; it says what would go and what stays before freeing,
// and what went waits in the trash and can be brought back. Two processes at once, and a process
// killed at any step, leave every file whole and said as it is.

const you = { kind: 'human' as const, name: 'fede' };
const long = () => '2025-01-01T00:00:00.000Z';
const APP = (file: string) =>
  JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'app', file)).href);

// What another process does to the project here: one step of the freeing, printed.
const CHILD = `
const { openProject } = await import(${APP('project.ts')});
const disk = await import(${APP('disk.ts')});
const [root, what] = process.argv.slice(2);
const project = openProject(root);
const done =
  what === 'restore'
    ? disk.restoreFiles(project, process.env, { item: 'TASKS-1' })
    : what === 'free'
      ? disk.freeDue(project, process.env)
      : disk.finishFreeing(project, process.env);
project.db.close();
console.log(JSON.stringify(done));
`;

type Ran = { code: number | null; out: string; err: string };

describe('otea space', () => {
  let repo: TempRepo;
  let work: string;
  let stored: string[];
  let shas: string[];
  let data: string;

  const person = (...argv: string[]) => cliAt(repo.dir)(...argv);

  beforeEach(async () => {
    repo = tempGitRepo();
    work = mkdtempSync(join(tmpdir(), 'otea-space-child-'));
    writeFileSync(join(work, 'child.ts'), CHILD);
    expect((await person('init')).code).toBe(0);
    presetCollection(repo.dir, 'tasks');
    const project = openProject(repo.dir);
    const { id } = createItem(
      project,
      {
        collection: 'tasks',
        title: 'Old',
        fields: { description: 'Now' },
        actor: you,
        channel: 'ui',
      },
      long,
    );
    const files = attachFiles(
      project,
      { id, actor: you, channel: 'ui' },
      [
        { filename: 'shot.png', bytes: Buffer.from('a picture') },
        { filename: 'other.png', bytes: Buffer.from('another picture') },
      ],
      long,
    );
    updateItemState(project.db, id, 'done', long());
    data = project.dataDir;
    shas = files.map(({ sha256 }) => sha256);
    stored = shas.map((sha256) => evidenceFile(data, sha256));
    project.db.close();
  });

  afterEach(() => {
    repo.remove();
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  });

  const child = (what: string, env: Record<string, string> = {}): Promise<Ran> => {
    const running = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', join(work, 'child.ts'), repo.dir, what],
      { env: { ...process.env, ...env }, windowsHide: true },
    );
    let out = '';
    let err = '';
    running.stdout.on('data', (chunk) => {
      out += chunk;
    });
    running.stderr.on('data', (chunk) => {
      err += chunk;
    });
    return new Promise((done) => running.on('close', (code) => done({ code, out, err })));
  };

  const open = <T>(use: (project: ReturnType<typeof openProject>) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const choose = () =>
    open((project) =>
      project.db
        .prepare('INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, 30, ?)')
        .run(long()),
    );
  const look = () => open((project) => finishFreeing(project, process.env));
  const freed = () => open((project) => findEvidence(project.db, 1)?.freedAt !== undefined);
  const inTrash = () => shas.every((sha256) => existsSync(trashFile(data, sha256)));
  const inPlace = () => stored.every((path) => existsSync(path));

  it('says what each time would free, and frees nothing without the confirmation', async () => {
    const shown = await person('space');
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain('never');
    expect(shown.out).toMatch(/30 days: 24 B, 2 files of 1 closed item/);

    const asked = await person('space', 'free-after', '30');
    expect(asked.code).not.toBe(0);
    expect(asked.err).toContain(`deleted ${TRASH_DAYS} days later`);
    expect(inPlace()).toBe(true);
  });

  it('takes the files to the trash with --yes, shows them there and gives them back', async () => {
    const done = await person('space', 'free-after', '30', '--yes');
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain('Moved 24 B in 2 files to the trash');
    expect(inTrash()).toBe(true);
    const item = await person('show', 'TASKS-1');
    expect(item.out).toMatch(/shot\.png.*in the trash for 7 more days of use/);
    const shown = await person('space');
    expect(shown.out).toMatch(/TASKS-1 Old: 2 files, 24 B, deleted after 7 more days of use/);

    const back = await person('space', 'restore', 'TASKS-1');
    expect(back.code, back.err).toBe(0);
    expect(back.out).toContain('Brought back 24 B in 2 files');
    expect(inPlace()).toBe(true);
    expect((await person('space', 'restore', 'TASKS-1')).code).not.toBe(0);
  });

  it('says that another program holds the files, and that they come back on their own', async () => {
    expect((await person('space', 'free-after', '30', '--yes')).code).toBe(0);
    useDiskHook((step) => {
      if (step === 'restoring') throw new Error('held');
    });
    const held = await person('space', 'restore', 'TASKS-1');
    useDiskHook(undefined);
    expect(held.out + held.err).toContain('2 files: another program has them open');
    expect(held.out + held.err).toContain('come back on their own once it lets go');
    look();
    expect(inPlace()).toBe(true);
  });

  it('refuses an agent', async () => {
    for (const argv of [
      ['space'],
      ['space', 'free-after', '30', '--yes'],
      ['space', 'restore', 'TASKS-1'],
    ]) {
      const refused = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })(...argv);
      expect(refused.code).toBe(7);
    }
    expect(inPlace()).toBe(true);
  });

  it('two processes at once move each file once', async () => {
    choose();
    const listed = join(work, 'listed');
    const go = join(work, 'go');
    // Recorded, then left for the two processes to move.
    const recorded = await child('free', { OTEA_TRASH_CRASH: 'freeing-recorded' });
    expect(recorded.code, recorded.err).toBe(97);
    const first = child('finish', {
      OTEA_TRASH_PAUSE: 'freeing-listed',
      OTEA_TRASH_PAUSE_FILE: listed,
      OTEA_TRASH_PAUSE_GO: go,
    });
    await until(() => existsSync(listed), 60_000);
    const second = await child('finish');
    writeFileSync(go, 'go');
    const [a, b] = [await first, second];
    expect([a.code, b.code], a.err + b.err).toEqual([0, 0]);
    expect(JSON.parse(a.out).trashed.files).toBe(0);
    expect(JSON.parse(b.out).trashed.files).toBe(2);
    expect(inTrash()).toBe(true);
  });

  it.each(['freeing-recorded', 'freeing-moved'])(
    'finishes what a process killed at %s left',
    async (step) => {
      choose();
      expect((await child('free', { OTEA_TRASH_CRASH: step })).code).toBe(97);
      expect(freed()).toBe(false);
      look();
      expect(inTrash()).toBe(true);
      expect(freed()).toBe(true);
    },
  );

  it('keeps a file whose restore was killed half way', async () => {
    choose();
    open((project) => freeDue(project, process.env));
    expect((await child('restore', { OTEA_TRASH_CRASH: 'freeing-restored' })).code).toBe(97);
    look();
    expect(freed()).toBe(false);
    open((project) => freeDue(project, process.env));
    expect(inPlace()).toBe(true);
  });

  it('finishes a delete killed before it was written down', async () => {
    choose();
    open((project) => {
      freeDue(project, process.env);
      project.db.prepare('UPDATE freed_files SET lived = ?').run(TRASH_DAYS * 86_400_000);
    });
    expect((await child('finish', { OTEA_TRASH_CRASH: 'freeing-deleted' })).code).toBe(97);
    look();
    expect(shas.some((sha256) => existsSync(trashFile(data, sha256)))).toBe(false);
    const rows = open((project) =>
      project.db.prepare('SELECT count(*) AS n FROM freed_files WHERE purged_at IS NULL').get(),
    );
    expect(rows?.n).toBe(0);
  });
});
