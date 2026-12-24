import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { approveItem, sendBackItem } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { cliAt, declareProfiles, type TempRepo } from './testing.ts';
import { handoffOneWorld } from './testing-handoff-one.ts';

// What `otea handoff --commit` refuses before it commits, and the same command run again (the rest of
// the command: handoff-one.test.ts).
describe('otea handoff --commit: one command', () => {
  const world = handoffOneWorld();
  const { otea, git, gitIn, here, write, ok, item, stateOfItem, evidenceOf } = world;
  const { last, count, one } = world;
  let repo: TempRepo;
  let origin: string;
  beforeEach(() => {
    ({ repo, origin } = world);
  });

  describe('the cheap refusals come before the paperwork', () => {
    it('a handoff whose wait was killed and is run again goes on to the wait, never says nothing was handed in', async () => {
      const id = await item('killed');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code, `${first.out}${first.err}`).toBe(13);
      expect(stateOfItem(id)).toContain('__review');
      const before = count();

      const again = await one(id, '--wait', '--timeout', '1');

      expect(again.code, `${again.out}${again.err}`).toBe(13);
      expect(`${again.out}${again.err}`).not.toContain('Nothing was handed in');
      expect(again.out).toContain(`${id} is already handed in`);
      expect(again.out).toContain(`Still waiting for the person on ${id}`);
      expect(count()).toBe(before);
    }, 90_000);

    // The wait of a handoff was killed, the person answered meanwhile, and the agent runs the same
    // command again: what it hands in is the round the person already answered, so nothing is
    // committed, attached or handed in again; it gets the answer the wait would have given.
    describe.each([
      ['sent back', 'make it blue', 'was sent back by the person'],
      ['approved', undefined, 'was approved by the person'],
    ] as const)('the person answered (%s) before the command was run again', (how, why, said) => {
      it('writes nothing, hands nothing in again and returns their answer', async () => {
        const id = await item(`answered-${how.replace(' ', '')}`);
        write('shared.txt', 'two\n');
        const first = await one(id, '--wait', '--timeout', '1');
        expect(first.code, `${first.out}${first.err}`).toBe(13);
        const project = openProject(repo.dir);
        try {
          const you = { kind: 'human' as const, name: 'fede' };
          if (why) sendBackItem(project, { id, actor: you, channel: 'ui', reason: why });
          else {
            // Where the agent does the paperwork its wait ends with the approval; where Otea lands what is
            // approved, the wait goes on until it has (a server lands it: src/cli/whole-way.test.ts).
            setPaperwork(project, 'agent', you);
            approveItem(project, { id, actor: you, channel: 'ui' });
          }
        } finally {
          project.db.close();
        }
        // New work lying in the copy, which a second hand-in would commit and push.
        write('shared.txt', 'three\n');
        write('new.txt', 'work of the next round\n');
        const before = count();
        const handed = evidenceOf(id).length;

        const again = await one(id, '--wait', '--timeout', '1');

        expect(again.code, `${again.out}${again.err}`).toBe(0);
        expect(again.out).toContain(said);
        if (why) expect(again.out).toContain(why);
        expect(again.out).not.toContain('Committed');
        expect(count()).toBe(before);
        expect(git('status', '--porcelain')).toContain('new.txt');
        expect(evidenceOf(id)).toHaveLength(handed);
        expect(stateOfItem(id)).not.toContain('__review');
      }, 120_000);
    });

    it('run again without --wait after the person answered: nothing is written and the command that gives their answer is said', async () => {
      const id = await item('nowait');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code).toBe(13);
      const project = openProject(repo.dir);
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
      write('new.txt', 'work of the next round\n');
      const before = count();

      const again = await one(id);

      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(again.out).toContain(`otea wait ${id}`);
      expect(count()).toBe(before);
      expect(git('status', '--porcelain')).toContain('new.txt');
    }, 120_000);

    it('the agent that took the item again after the answer hands in its new round as always', async () => {
      const id = await item('nextround');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code).toBe(13);
      const project = openProject(repo.dir);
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
      const before = count();

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(count()).toBe(before + 1);
      expect(stateOfItem(id)).toContain('__review');
    }, 120_000);

    it('an item that another agent holds is refused before anything is committed or pushed', async () => {
      const id = await item('held');
      await ok('release', id);
      declareProfiles(repo.dir, 'bea');
      const claimed = await cliAt(repo.dir, { OTEA_AGENT: 'bea' })('claim', id);
      expect(claimed.code, claimed.err).toBe(0);
      write('shared.txt', 'two\n');
      const before = count();
      const remote = gitIn(repo.dir, 'ls-remote', '--heads', origin);

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toMatch(/bea/);
      expect(count()).toBe(before);
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(remote);
      expect(git('status', '--porcelain')).toContain('shared.txt');
    }, 90_000);

    it('a handoff without its note is refused before anything is committed', async () => {
      const id = await item('nonote');
      write('shared.txt', 'two\n');
      const before = count();

      const done = await otea('handoff', id, '--commit', '--push');

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('note');
      expect(count()).toBe(before);
      expect(git('status', '--porcelain')).toContain('shared.txt');
    }, 90_000);
  });

  describe('what can be refused is refused before the commit', () => {
    // One of each: a field the board has not, a reply to a note that is not there, a part that takes
    // no such file. Each leaves the copy, the remote and the record as they were.
    it.each([
      ['a field the board has not', ['--field', 'Nada de esto=1']],
      ['a reply to a note that is not there', ['--reply', '9=nobody asked']],
      ['a part the board has not', ['--attach', 'Una parte que no existe=.otea/tmp/X/out.txt']],
    ])(
      '%s: nothing committed, pushed or attached',
      async (_, more) => {
        const id = await item('early');
        write('shared.txt', 'two\n');
        write(`.otea/tmp/${id}/out.txt`, 'output\n');
        const before = count();
        const remote = gitIn(repo.dir, 'ls-remote', '--heads', origin);

        const done = await one(
          id,
          ...more.map((word) => word.replace('.otea/tmp/X/', `.otea/tmp/${id}/`)),
        );

        expect(done.code).not.toBe(0);
        expect(done.err).toContain('Nothing was handed in');
        expect(count()).toBe(before);
        expect(git('status', '--porcelain')).toContain('shared.txt');
        expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(remote);
        expect(evidenceOf(id).filter(({ filename }) => filename.endsWith('.diff'))).toHaveLength(0);
        expect(done.err).not.toContain('Already done');
      },
      120_000,
    );

    it('a refusal after the commit says what was committed and what was pushed', async () => {
      const id = await item('late');
      write('shared.txt', 'two\n');
      // Pushed by the command, then refused by the push hook of a second try: here, a hook that
      // refuses the push says what the commit did.
      const hook = join(repo.dir, '.git', 'hooks', 'pre-push');
      writeFileSync(hook, '#!/bin/sh\necho "no pushes today" >&2\nexit 1\n', { mode: 0o755 });

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('The push of cambio/late was refused');
      expect(done.err).toContain('Already done, and kept: Committed 1 file as');
      expect(last()).toBe('late');
    }, 120_000);
  });

  describe('run again', () => {
    // Without --push the work is committed and its diff attached, and the handoff itself refuses the
    // branch the remote has not got: refused after the commit and the diff.
    const unpushed = (id: string) =>
      otea('handoff', id, '--commit', '--note', 'cambié el puerto; probé con curl; nada más');

    it('keeps one diff, the last, and says what was already done', async () => {
      const id = await item('again');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code, `${first.out}${first.err}`).not.toBe(0);
      expect(first.err).toContain('Already done, and kept: Committed 1 file as');
      const done = count();
      expect(last()).toBe('again');
      expect(evidenceOf(id).filter(({ filename }) => filename === 'changes.diff')).toHaveLength(1);

      // More work, and the same command.
      write('more.txt', 'more\n');
      const second = await one(id);

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(count()).toBe(done + 1);
      // Only what is handed in stands: one diff.
      const diffs = evidenceOf(id).filter(({ filename }) => filename === 'changes.diff');
      expect(diffs).toHaveLength(1);
      expect(diffs[0]?.caption).toContain('as Otea computed it');
      expect(second.out).toContain('Attached the diff');
    }, 120_000);

    it('a run killed between the new diff and the taking out of the old one leaves one diff after the next run', async () => {
      const id = await item('killed-between');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code).not.toBe(0);
      // The state such a run leaves: the diff of the work now committed, beside the old one, which was
      // not taken out. (What the next run computes is the same bytes as the second.)
      write('more.txt', 'more\n');
      git('add', 'more.txt');
      git('commit', '-q', '-m', 'more');
      const bytes = execFileSync('git', ['diff', '--no-color', 'main...cambio/killed-between'], {
        cwd: here(),
        encoding: 'utf8',
      });
      write(`.otea/tmp/${id}/changes.diff`, bytes);
      // Under the words the command itself wrote: with others it would not be the same file again.
      const written = evidenceOf(id).find(({ filename }) => filename === 'changes.diff')?.caption;
      expect(written).toBe('git diff origin/main...cambio/killed-between, as Otea computed it');
      await ok('attach', id, `.otea/tmp/${id}/changes.diff`, '--caption', written as string);
      expect(evidenceOf(id).filter(({ filename }) => filename === 'changes.diff')).toHaveLength(2);

      const again = await one(id);

      expect(again.code, `${again.out}${again.err}`).toBe(0);
      // One diff, whoever would have kept the other.
      expect(evidenceOf(id).filter(({ kind }) => kind === 'diff')).toHaveLength(1);
    }, 120_000);

    it('says a clean copy was already committed, never that it committed again', async () => {
      const id = await item('twice');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code).not.toBe(0);

      const second = await one(id);

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(second.out).not.toContain('Committed ');
      expect(second.out).toMatch(/Nothing new to commit: .* already holds the work/);
      expect(second.out).toContain('Pushed cambio/twice');
    }, 120_000);

    it('does not say an answer was given that already was', async () => {
      const id = await item('replied');
      write('shared.txt', 'two\n');
      const project = openProject(repo.dir);
      try {
        leaveNote(project, {
          id,
          text: 'use 4400',
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
        });
        leaveNote(project, {
          id,
          text: 'and say why',
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
        });
      } finally {
        project.db.close();
      }
      // The first note answered, the second one's reply refused: the command stops half way.
      const first = await one(id, '--reply', '1=done', '--reply', '7=nobody');
      expect(first.code).not.toBe(0);

      const second = await one(id, '--reply', '1=done', '--reply', '2=because');

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(second.out).toContain('Note 1 was already answered.');
      expect(second.out).toContain('Answered note 2.');
      expect(second.out).not.toContain('Answered notes 1, 2');
    }, 120_000);
  });
});
