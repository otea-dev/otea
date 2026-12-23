import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { evidenceFile } from '../app/evidence.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { selectEvents, selectEvidence, updateItemState } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  seededLocalRepo,
  type TempRepo,
  until,
} from './testing.ts';

// What no way round may skip, on real processes and real git: a plain handoff, written the old way,
// goes through the checks the person accepted; a handoff the harness killed leaves nothing running,
// loses nothing that passed and is run again where it was; two handoffs of one item run one set of
// checks; one that would outlast the limit of whatever runs it ends in time and says where it is; and
// the diff it shows is the agent's work, never other people's commits.
const person = { kind: 'human' as const, name: 'human' };
const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

describe('otea handoff where Otea runs the checks', () => {
  let repo: TempRepo;
  let remote: string | undefined;
  let agent: Cli;
  let id: string;
  let tree: string;
  let scratch: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const ok = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inCopy = () => cliAt(tree, { OTEA_AGENT: 'quill' });
  const NOTE = ['--note', 'cambié lo que pedían; probé; nada más'];
  const FIELDS = ['--field', 'Esfuerzo=pequeño', '--field', 'Impacto=media'];
  const hand = (...more: string[]) =>
    inCopy()('handoff', id, '--commit', ...NOTE, ...FIELDS, ...more);
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const accept = (checks: object[]) => project((p) => void setChecks(p, '*', { checks }, person));
  const inReview = () => project((p) => getItem(p, id).state).includes('__review');

  // The command of a real agent's process, as its harness would start it.
  const start = (...argv: string[]) => {
    const child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', MAIN, ...argv],
      {
        cwd: tree,
        env: { ...process.env, OTEA_AGENT: 'quill' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
    const done = new Promise<number>((resolve) => child.on('close', (code) => resolve(code ?? -1)));
    return { child, output: () => `${out}${err}`, done };
  };
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // The project and the first commit every test starts from, made once: each test has its own copy.
  let seeded: Awaited<ReturnType<typeof seededLocalRepo>>;
  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      await cliAt(dir)('init', '--local', '--template', 'none');
      await cliAt(dir)('board', 'add', 'Cambios', '--template', 'changes');
      declareProfiles(dir, 'quill');
      git(dir, 'config', 'core.autocrlf', 'false');
      // What Otea commits in a copy is signed with the repository's identity (a CI runner has none).
      git(dir, 'config', 'user.name', 't');
      git(dir, 'config', 'user.email', 't@t');
      writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
      writeFileSync(join(dir, '.gitignore'), 'node_modules\n.otea/\n');
      writeFileSync(join(dir, 'shared.txt'), 'one\n');
      writeFileSync(
        join(dir, 'check.mjs'),
        "import { readFileSync } from 'node:fs';\nif (readFileSync('shared.txt', 'utf8') !== 'two\\n') { console.error('FAIL shared.txt is not two'); process.exit(1); }\nconsole.log('shared.txt is two');\n",
      );
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'first');
      git(dir, 'branch', '-M', 'main');
    });
  }, 120_000);
  afterAll(() => seeded.remove());

  beforeEach(() => {
    repo = seeded.fresh();
    scratch = join(repo.dir, '..', `${repo.dir.split(/[\\/]/).pop()}-scratch`);
    mkdirSync(scratch, { recursive: true });
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  });

  afterEach(() => repo.remove());

  // The item at the step where an agent works, and the agent's copy made by Otea at the claim.
  let claimedText = '';
  const begin = async (install = true) => {
    const created = await ok(
      agent,
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=que diga dos',
      '--json',
    );
    id = JSON.parse(created.out).id as string;
    project((p) => {
      const found = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        p.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    });
    const claimed = await ok(agent, 'next', '--collection', 'Cambios', '--claim', '--copy');
    tree = /Your copy: (.+?) \(branch/.exec(claimed.out)?.[1] ?? '';
    expect(tree).not.toBe('');
    claimedText = claimed.out;
    if (install) mkdirSync(join(tree, 'node_modules'), { recursive: true });
  };

  // The way an agent that never learned the one command hands in: its own commit, its own diff and
  // fields, then the plain handoff.
  const handPlain = async () => {
    git(tree, 'add', '-A');
    git(tree, 'commit', '-q', '-m', 'the change');
    const diff = join(scratch, 'changes.diff');
    writeFileSync(diff, git(tree, 'diff', '--no-color', 'main...HEAD'));
    await ok(inCopy(), 'attach', id, diff);
    await ok(inCopy(), 'update', id, ...FIELDS);
    return inCopy()('handoff', id, ...NOTE);
  };

  describe('the copy at the claim', () => {
    it('is given its dependencies by the set-up the person accepted, and nothing of Otea is in its tree', async () => {
      project(
        (p) =>
          void setChecks(
            p,
            '*',
            {
              checks: [{ name: 'tests', run: 'node check.mjs' }],
              setup: `node -e "require('node:fs').mkdirSync('node_modules/dep',{recursive:true})"`,
            },
            person,
          ),
      );
      await begin(false);
      expect(existsSync(join(tree, 'node_modules', 'dep'))).toBe(true);
      expect(claimedText).not.toContain('Your copy lacks its dependencies');
      // Set up at the claim: the handoff does not run it again, and git sees nothing of Otea's.
      expect(git(tree, 'status', '--porcelain', '--untracked-files=all')).toBe('');
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const done = await hand();
      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(git(tree, 'show', '--stat', '--format=', 'HEAD')).toContain('shared.txt');
      expect(git(tree, 'show', '--stat', '--format=', 'HEAD')).not.toMatch(/otea-|\.otea/);
    }, 240_000);

    it('says in one line what it lacks when no set-up is accepted, with the command for it', async () => {
      await begin(false);
      expect(claimedText).toContain('Your copy lacks its dependencies');
      expect(claimedText).toContain('run `npm ci` in your copy');
    }, 120_000);
  });

  describe('what the commit never takes', () => {
    it('is one list with what is hidden from the output: sk- keys, Stripe, Google and JWT as well', async () => {
      await begin();
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      for (const secret of [
        'sk-abcdefghijklmnopqrstuvwxyz0123456789',
        'sk_live_abcdefghijklmnop0123',
        `AIza${'a1B2c3D4e5'.repeat(3)}12345`,
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk_lmnop',
      ]) {
        writeFileSync(join(tree, 'notes.txt'), `the key is ${secret}\n`);
        const refused = await hand();
        expect(refused.code, secret).not.toBe(0);
        expect(refused.err, secret).toContain('notes.txt holds what looks like a secret');
        expect(refused.err).not.toContain(secret);
      }
    }, 240_000);
  });

  describe('a handoff written the old way', () => {
    it('is checked like any other: a check that fails stops it, however it is written', async () => {
      await begin();
      accept([{ name: 'tests', run: 'node check.mjs' }]);
      writeFileSync(join(tree, 'shared.txt'), 'three\n');
      const refused = await handPlain();
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('Not handed in: tests (node check.mjs) failed');
      expect(inReview()).toBe(false);
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const again = await handPlain();
      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(inReview()).toBe(true);
      project((p) => {
        const ran = selectEvents(p.db, id).filter(({ type }) => type === 'checks_run');
        expect(ran.at(-1)?.data).toMatchObject({ ok: true });
      });
    }, 180_000);

    it('refuses work nobody committed, because only a commit is checked', async () => {
      await begin();
      accept([{ name: 'tests', run: 'node check.mjs' }]);
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const refused = await inCopy()('handoff', id, ...NOTE);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('is not committed');
      expect(refused.err).toContain('Nothing was handed in');
      expect(inReview()).toBe(false);
    }, 120_000);

    it('says on the review that Otea ran no check when none are accepted, and why, in show and pending', async () => {
      await begin();
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const done = await handPlain();
      expect(done.code, `${done.out}${done.err}`).toBe(0);
      const shown = await ok(agent, 'show', id);
      expect(shown.out).toContain('Otea ran no check on the commit');
      expect(shown.out).toContain('No checks are set for this project: Otea ran nothing.');
      const pending = await ok(cliAt(repo.dir), 'pending');
      expect(pending.out).toContain('No checks are set for this project: Otea ran nothing.');
      // The same from the item as the desk reads it.
      project((p) =>
        expect(selectEvents(p.db, id).some(({ type }) => type === 'checks_run')).toBe(false),
      );
    }, 180_000);
  });

  describe('a config whose checks all need a screen', () => {
    it('is no pass: Otea ran nothing, says so, and attaches no empty proof', async () => {
      await begin();
      accept([{ name: 'looks', run: 'node nope.mjs', when: 'manual' }]);
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const done = await hand();
      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(done.out).toContain('needs a screen or a service Otea cannot start (looks)');
      expect(done.out).not.toContain('Otea ran the project');
      project((p) => {
        expect(
          selectEvidence(p.db, id).some(({ filename }) => filename === 'checks-by-otea.txt'),
        ).toBe(false);
        expect(selectEvents(p.db, id).some(({ type }) => type === 'checks_run')).toBe(false);
      });
    }, 180_000);
  });

  describe('a check that failed once on a commit', () => {
    it('is still said not to be reliable when the next run took every result from the records', async () => {
      await begin();
      writeFileSync(
        join(tree, 'flip.mjs'),
        "import { existsSync, writeFileSync } from 'node:fs'; if (!existsSync('../seen-once')) { writeFileSync('../seen-once', '1'); console.error('FAIL flaky'); process.exit(1); }\n",
      );
      accept([{ name: 'tests', run: 'node flip.mjs' }]);
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      expect((await hand()).code).not.toBe(0); // failed
      expect((await hand()).code).toBe(0); // passed: the warning is born
      // Sent back to be done again on the same commit, the run is all from the records.
      project((p) =>
        updateItemState(
          p.db,
          id,
          stateOf({ step: stepOfDoing(p), phase: 'doing' }),
          '2026-11-19T11:00:00Z',
        ),
      );
      const third = await hand();
      expect(third.code, `${third.out}${third.err}`).toBe(0);
      expect(third.out).toContain('as on this commit before');
      const shown = await ok(agent, 'show', id);
      expect(shown.out).toContain('tests failed on this same commit before and passed now');
    }, 240_000);
  });

  const stepOfDoing = (p: ReturnType<typeof openProject>) => {
    const found = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
    if (!found) throw new Error('no Hacerlo');
    return found.id;
  };

  describe('a handoff killed by whatever runs it', () => {
    // Two checks: the first quick, the second runs for a long time the first time it is run.
    const slow = () => {
      writeFileSync(
        join(tree, 'first.mjs'),
        "import { appendFileSync } from 'node:fs'; appendFileSync('../first-ran', 'x');\n",
      );
      writeFileSync(
        join(tree, 'second.mjs'),
        [
          "import { existsSync, writeFileSync } from 'node:fs';",
          "writeFileSync('../second-pid', String(process.pid));",
          "if (!existsSync('../second-was-slow')) { writeFileSync('../second-was-slow', '1'); setTimeout(() => {}, 120000); }",
        ].join('\n'),
      );
      // The files sit beside the tree: the tree's own are Otea's copy, and the pid is read by the test.
      accept([
        { name: 'first', run: 'node first.mjs' },
        { name: 'second', run: 'node second.mjs' },
      ]);
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
    };
    const beside = (name: string) => join(tree, '..', name);

    it('ends what it started, keeps what passed, and goes on where it was: nothing runs twice', async () => {
      await begin();
      slow();
      const first = start('handoff', id, '--commit', ...NOTE, ...FIELDS, '--budget', '5m');
      await until(
        () => existsSync(beside('second-pid')) || first.output().includes('rror'),
        60_000,
      );
      expect(first.output()).not.toContain('rror');
      const pid = Number(readFileSync(beside('second-pid'), 'utf8'));
      expect(alive(pid)).toBe(true);
      // Another handoff of the same item, while the first runs: it waits for it, never runs the checks too.
      const second = await hand('--budget', '4s');
      expect(second.code).not.toBe(0);
      expect(second.err).toContain('another handoff of');
      expect(readFileSync(beside('first-ran'), 'utf8')).toBe('x');
      // The harness kills it with no chance to end anything.
      first.child.kill('SIGKILL');
      await first.done;
      // Nothing it started survives it.
      await until(() => !alive(pid), 15_000);
      project((p) => {
        const rows = p.db
          .prepare('SELECT results, ok FROM checks_run WHERE item_id = ?')
          .all(id) as {
          results: string;
          ok: number;
        }[];
        // The first check was recorded the moment it ended; the one that was cut has no verdict.
        expect(rows.some(({ results }) => results.includes('"name":"first"'))).toBe(true);
        expect(rows.every(({ ok }) => ok === 0)).toBe(true);
      });
      // Run again: the first is taken from the records, the second (quick this time) is run once.
      const again = await hand('--budget', '5m');
      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(again.out).toContain('first passed (as on this commit before)');
      expect(readFileSync(beside('first-ran'), 'utf8')).toBe('x');
      expect(inReview()).toBe(true);
    }, 240_000);

    it('ends in time when the limit of what runs it is shorter than the checks: no failure, and the same command goes on', async () => {
      await begin();
      slow();
      const paused = await hand('--budget', '9s');
      expect(paused.code).toBe(13);
      expect(paused.err).toContain('Not handed in yet');
      expect(paused.err).toContain('it is no failure');
      expect(paused.err).toContain('Passed on');
      expect(paused.err).toContain('kept: first');
      // The exact foreground command goes on; no text tells the agent to hand in in the background.
      expect(paused.err).toContain('longer --budget');
      expect(paused.err).not.toContain('--wait');
      expect(inReview()).toBe(false);
      // Whatever it was running is gone too.
      const pid = Number(readFileSync(beside('second-pid'), 'utf8'));
      await until(() => !alive(pid), 15_000);
      const again = await hand('--budget', '60s');
      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(readFileSync(beside('first-ran'), 'utf8')).toBe('x');
      expect(inReview()).toBe(true);
    }, 240_000);
  });

  describe('the diff of a copy begun from a remote that moved', () => {
    it("is the agent's work alone, never the commits others pushed since the person last pulled", async () => {
      remote = join(repo.dir, '..', `${repo.dir.split(/[\\/]/).pop()}-remote.git`);
      git(tmpdir(), 'init', '--quiet', '--bare', '-b', 'main', remote);
      git(repo.dir, 'remote', 'add', 'origin', remote);
      git(repo.dir, 'push', '-q', '-u', 'origin', 'main');
      // Someone else pushes while the person's own main stays where it was.
      const other = join(repo.dir, '..', `${repo.dir.split(/[\\/]/).pop()}-other`);
      git(tmpdir(), 'clone', '-q', remote, other);
      writeFileSync(join(other, 'theirs.txt'), 'other people work\n');
      git(other, 'add', '-A');
      git(other, 'commit', '-q', '-m', 'theirs');
      git(other, 'push', '-q', 'origin', 'main');
      await begin();
      writeFileSync(join(tree, 'shared.txt'), 'two\n');
      const done = await hand('--push');
      expect(done.code, `${done.out}${done.err}`).toBe(0);
      project((p) => {
        const diffs = selectEvidence(p.db, id).filter(
          ({ filename }) => filename === 'changes.diff',
        );
        expect(diffs.length).toBeGreaterThan(0);
        const text = readFileSync(evidenceFile(p.dataDir, diffs.at(-1)?.sha256 ?? ''), 'utf8');
        expect(text).toContain('shared.txt');
        expect(text).not.toContain('theirs.txt');
      });
    }, 240_000);
  });
});
