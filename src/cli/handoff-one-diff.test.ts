import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPY_MARK, markOf } from '../app/copy.ts';
import { evidenceFile } from '../app/evidence.ts';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { diffFilesOff } from '../server/diff-files.ts';
import { selectEvents } from '../store/queries.ts';
import { handoffOneWorld } from './testing-handoff-one.ts';

// Otea's own diff of a hand-in is kept once: the one `handoff --commit` attaches and the one the
// review reads are the same bytes, and the file that stands says Otea computed it.
describe('the diff of a hand-in is kept once', () => {
  const world = handoffOneWorld();
  const { git, here, write, ok, item, evidenceOf, one } = world;

  const diffsOf = (id: string) => evidenceOf(id).filter(({ kind }) => kind === 'diff');
  const eventsOf = (id: string) => {
    const project = openProject(world.repo.dir);
    try {
      return selectEvents(project.db, id);
    } finally {
      project.db.close();
    }
  };

  it('handoff --commit leaves one diff in the round, as Otea computed it, and again in round 2', async () => {
    const id = await item('once');
    write('shared.txt', 'two\n');
    // A name git quotes unless told not to: both diffs have to write it the same way.
    write('año.txt', 'uno\n');

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(diffsOf(id).map(({ filename }) => filename)).toEqual(['changes.diff']);
    expect(diffsOf(id)[0]?.computed?.branch).toBe('cambio/once');

    const project = openProject(world.repo.dir);
    try {
      sendBackItem(project, {
        id,
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
        reason: 'again',
      });
    } finally {
      project.db.close();
    }
    await ok('claim', id);
    write('shared.txt', 'three\n');

    const second = await one(id);

    expect(second.code, `${second.out}${second.err}`).toBe(0);
    expect(diffsOf(id).map(({ filename }) => filename)).toEqual(['changes.diff', 'changes.diff']);
    expect(diffsOf(id).every(({ computed }) => computed !== undefined)).toBe(true);
    // Said once for each file, in Otea's own name.
    const told = eventsOf(id).filter(({ type }) => type === 'evidence_computed');
    expect(told.map(({ data }) => data.evidenceId)).toEqual(diffsOf(id).map(({ id: at }) => at));
    expect(told.every(({ actor }) => actor.kind === 'otea')).toBe(true);
  }, 180_000);

  // The copy noted as one Otea made is, with the commit it began at.
  const noteCopy = (id: string, branch: string) =>
    writeFileSync(
      markOf(here(), COPY_MARK) as string,
      `${JSON.stringify({ id, branch, base: 'main', baseCommit: git('rev-parse', 'HEAD') })}\n`,
    );
  // The person's own checkout, on main.
  const main = (...args: string[]) =>
    execFileSync('git', args, { cwd: world.repo.dir, stdio: 'pipe', windowsHide: true });
  const commit = (file: string) => {
    write(file, `${file}\n`);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  // What `--commit` attached holds every file, and the page warns that it is not what Otea found.
  const holdsAllAndWarns = async (id: string, ...files: string[]) => {
    const [mine, theirs] = diffsOf(id);
    expect(diffsOf(id)).toHaveLength(2);
    expect([mine?.filename, theirs?.actor.kind]).toEqual(['changes.diff', 'otea']);
    const project = openProject(world.repo.dir);
    try {
      const text = readFileSync(evidenceFile(project.dataDir, mine?.sha256 ?? ''), 'utf8');
      for (const file of files) expect(text).toContain(`+++ b/${file}`);
      expect(await diffFilesOff(project, id)).not.toBeNull();
    } finally {
      project.db.close();
    }
  };

  it('holds the whole branch when the person’s local base holds part of it, and it warns', async () => {
    const id = await item('tried');
    noteCopy(id, 'cambio/tried');
    commit('first.txt');
    // Merged into their main to try it, and not pushed.
    main('merge', '-q', '--ff-only', 'cambio/tried');
    write('second.txt', 'second\n');

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    await holdsAllAndWarns(id, 'first.txt', 'second.txt');
  }, 180_000);

  it('holds it too when that merge of the person’s was then merged back into the branch', async () => {
    const id = await item('back');
    noteCopy(id, 'cambio/back');
    commit('first.txt');
    main('merge', '-q', '--no-ff', '--no-edit', 'cambio/back');
    commit('second.txt');
    git('merge', '-q', '--no-edit', 'main');
    write('third.txt', 'third\n');

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    await holdsAllAndWarns(id, 'first.txt', 'second.txt', 'third.txt');
  }, 180_000);

  it('leaves one diff too after the base was merged into the branch', async () => {
    const id = await item('merged');
    noteCopy(id, 'cambio/merged');
    commit('mine.txt');
    // Somebody else's work lands on main, and the branch takes it in.
    writeFileSync(join(world.repo.dir, 'theirs.txt'), 'theirs\n');
    main('add', 'theirs.txt');
    main('commit', '-q', '-m', 'theirs');
    main('push', '-q', 'origin', 'main');
    git('merge', '-q', '--no-edit', 'main');
    write('shared.txt', 'two\n');

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(diffsOf(id).map(({ filename }) => filename)).toEqual(['changes.diff']);
    expect(diffsOf(id)[0]?.computed?.branch).toBe('cambio/merged');
  }, 180_000);

  it('leaves one diff of a file that is not UTF-8, its bytes as they are', async () => {
    const id = await item('latin');
    const latin = Buffer.from([0x61, 0xf1, 0x6f, 0x0a]);
    writeFileSync(join(here(), 'latin.txt'), latin);

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(diffsOf(id).map(({ filename }) => filename)).toEqual(['changes.diff']);
    expect(diffsOf(id)[0]?.computed?.branch).toBe('cambio/latin');
  }, 180_000);

  it('a diff the agent attached by hand that is equal to Otea’s stays theirs, and says Otea computed the same', async () => {
    const id = await item('byhand');
    write('shared.txt', 'two\n');
    git('commit', '-q', '-am', 'two');
    git('push', '-q', 'origin', 'cambio/byhand');
    write(
      `.otea/tmp/${id}/mine.diff`,
      execFileSync('git', ['diff', '--no-color', 'main...cambio/byhand'], {
        cwd: here(),
        encoding: 'utf8',
        windowsHide: true,
      }),
    );
    await ok('attach', id, `.otea/tmp/${id}/mine.diff`, '--caption', 'what I changed');

    await ok('handoff', id, '--note', 'two');

    expect(diffsOf(id)).toMatchObject([
      {
        filename: 'mine.diff',
        caption: 'what I changed',
        actor: { kind: 'agent', name: 'quill' },
        computed: { branch: 'cambio/byhand' },
      },
    ]);
  }, 120_000);

  it('a diff that is not the branch’s keeps Otea’s own beside it', async () => {
    const id = await item('differs');
    write('shared.txt', 'two\n');
    git('commit', '-q', '-am', 'two');
    git('push', '-q', 'origin', 'cambio/differs');
    write(
      `.otea/tmp/${id}/mine.diff`,
      '--- a/shared.txt\n+++ b/shared.txt\n@@ -1 +1 @@\n-one\n+2\n',
    );
    await ok('attach', id, `.otea/tmp/${id}/mine.diff`);

    await ok('handoff', id, '--note', 'two');

    expect(diffsOf(id).map(({ actor, computed }) => [actor.kind, computed])).toEqual([
      ['agent', undefined],
      ['otea', undefined],
    ]);
  }, 120_000);
});
