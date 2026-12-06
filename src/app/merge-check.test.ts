import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import {
  checkMergeRound,
  mergeCheckSetting,
  patchId,
  setMergeCheck as setCheck,
} from './merge-check.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

// What the desk does when the person saves the check.
const setMergeCheck = (db: Parameters<typeof setCheck>[0], check: Parameters<typeof setCheck>[1]) =>
  setCheck(db, check, { kind: 'human', name: 'fede' });

const SLOW = { timeout: 120_000 };

// The first half of an approval that carries over a merge of main (docs/specs/2026-12-06-approval-
// carries-over-merge.md): Otea checks the combined result itself, with real git, and says carried only
// when the item's own change is the one the person approved AND the project's check command passes
// on the merged tree, run in a worktree of its own. Anything else is said with its cause and evidence.
describe('checking a merge round before an approval carries over it', () => {
  let repo: TempRepo;
  let origin: string;
  let project: Project;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const lines = (n: number, edits: Record<number, string> = {}) =>
    `${Array.from({ length: n }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join('\n')}\n`;
  // Each commit says who made it: two commits of the same text and parent in the same second would
  // be one commit.
  const commit = (file: string, text: string, who = 'dos') => {
    writeFileSync(join(repo.dir, file), text);
    git('add', file);
    git(
      'commit',
      '-q',
      '-m',
      `${who}: ${text.split('\n').find((l) => l.includes('changed')) ?? file}`,
    );
  };
  const passes = 'node -e "process.exit(0)"';

  // The item `dos` changes line 9 and is approved at the commit this returns; then another item
  // changes `other` on main and lands.
  const approvedThenMainMoves = (main: Record<number, string>) => {
    git('switch', '-q', '-c', 'cambio/dos', 'main');
    commit('shared.txt', lines(10, { 9: 'dos changed line 9' }));
    git('push', '-q', 'origin', 'cambio/dos');
    const approved = git('rev-parse', 'HEAD');
    git('switch', '-q', 'main');
    commit('shared.txt', lines(10, main), 'main');
    git('push', '-q', 'origin', 'main');
    git('switch', '-q', 'cambio/dos');
    return approved;
  };
  // The agent's return: main merged into the branch (what it does), and pushed.
  const mergeMain = () => {
    git('merge', '-q', '--no-edit', 'origin/main');
    git('push', '-q', 'origin', 'cambio/dos');
    return git('rev-parse', 'HEAD');
  };
  const round = (since: string, tip: string) =>
    checkMergeRound(project, { id: 'CAM-2', since, tip, base: 'main' });

  beforeEach(() => {
    repo = tempGitRepo();
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    git('config', 'core.autocrlf', 'false');
    commit('shared.txt', lines(10));
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
    project = projectOf(repo.dir, memoryContext());
    insertProjectIdentity(project.db, project.identity);
  }, 120_000);

  afterEach(() => {
    project.db.close();
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  it(
    'carries an empty merge when the check passes on the merged tree, away from the checkout',
    SLOW,
    async () => {
      setMergeCheck(project.db, {
        command: 'node -e "console.log(process.cwd())"',
        timeoutMs: 60_000,
      });
      const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
      const tip = mergeMain();

      const done = await round(approved, tip);

      expect(done.carried).toBe(true);
      expect(done.evidence).toMatchObject({
        since: approved,
        tip,
        command: expect.any(String),
        exit: 0,
      });
      expect(done.evidence.ms).toBeGreaterThanOrEqual(0);
      // Run in a worktree of its own, outside the project, and removed after.
      const ranIn = String(done.evidence.tail).trim();
      expect(relative(repo.dir, ranIn).startsWith('..')).toBe(true);
      expect(existsSync(ranIn)).toBe(false);
    },
  );

  // Isolation of the run (judge findings 4 and 6): the command meets nothing of the person's.
  describe('the run is isolated', () => {
    it(
      'resolves nothing from the person’s node_modules, and runs no hook of the repo',
      SLOW,
      async () => {
        // A package the person installed in the project, and a post-checkout hook of the repository.
        mkdirSync(join(repo.dir, 'node_modules', 'marker'), { recursive: true });
        writeFileSync(
          join(repo.dir, 'node_modules', 'marker', 'index.js'),
          'module.exports = 1;\n',
        );
        const hooks = join(repo.dir, '.git', 'hooks');
        const ran = join(repo.dir, 'hook-ran.txt');
        writeFileSync(
          join(hooks, 'post-checkout'),
          `#!/bin/sh\necho ran > "${ran.replaceAll('\\', '/')}"\n`,
          { mode: 0o755 },
        );
        setMergeCheck(project.db, {
          command:
            "node -e \"try{require.resolve('marker');console.error('resolved');process.exit(1)}catch{process.exit(0)}\"",
          timeoutMs: 60_000,
        });
        const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
        const tip = mergeMain();
        rmSync(ran, { force: true });

        const done = await round(approved, tip);

        expect(done.carried, JSON.stringify(done.evidence.tail)).toBe(true);
        expect(existsSync(ran)).toBe(false);
      },
    );

    it('gives the command a clean environment: no token, no node options', SLOW, async () => {
      const secrets = {
        GH_TOKEN: 'gh-secret',
        GITHUB_TOKEN: 'gh-secret',
        NPM_TOKEN: 'npm-secret',
        NODE_AUTH_TOKEN: 'npm-secret',
        ANTHROPIC_API_KEY: 'api-secret',
        OPENAI_API_KEY: 'api-secret',
        NODE_OPTIONS: '--max-old-space-size=256',
        OTEA_AGENT: 'quill',
      };
      Object.assign(process.env, secrets);
      try {
        setMergeCheck(project.db, {
          command: `node -e "const bad=Object.keys(${JSON.stringify(secrets).replaceAll('"', '\\"')}).filter(n=>process.env[n]!==undefined);if(bad.length){console.error('leaked '+bad);process.exit(1)}"`,
          timeoutMs: 60_000,
        });
        const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
        const tip = mergeMain();

        const done = await round(approved, tip);

        expect(done.carried, String(done.evidence.tail)).toBe(true);
      } finally {
        for (const name of Object.keys(secrets)) delete process.env[name];
      }
    });

    it(
      'lets two checks of the same item run at once without removing each other’s copy',
      SLOW,
      async () => {
        setMergeCheck(project.db, {
          command: 'node -e "setTimeout(() => process.exit(0), 3000)"',
          timeoutMs: 60_000,
        });
        const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
        const tip = mergeMain();

        const both = await Promise.all([round(approved, tip), round(approved, tip)]);

        expect(both.map((done) => done.carried)).toEqual([true, true]);
        expect(git('worktree', 'list').split('\n')).toHaveLength(1);
      },
    );
  });

  it('tells two different changes to a binary file apart', SLOW, () => {
    writeFileSync(join(repo.dir, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
    git('add', 'blob.bin');
    git('commit', '-q', '-m', 'blob');
    const base = git('rev-parse', 'HEAD');
    const changed = (bytes: number[]) => {
      writeFileSync(join(repo.dir, 'blob.bin'), Buffer.from(bytes));
      git('commit', '-q', '-am', 'blob changed');
      const made = git('rev-parse', 'HEAD');
      git('reset', '-q', '--hard', base);
      return made;
    };
    const one = changed([0, 9, 9, 9]);
    const other = changed([0, 7, 7, 7]);

    expect(patchId(repo.dir, base, one)).not.toBe(patchId(repo.dir, base, other));
  });

  it('warns when the merge is empty but the check fails on the combined result', SLOW, async () => {
    // Each change is fine alone, the pair is not: the check reads both lines.
    setMergeCheck(project.db, {
      command:
        "node -e \"const t=require('fs').readFileSync('shared.txt','utf8');" +
        "if(t.includes('main changed')&&t.includes('dos changed')){console.error('both are here');process.exit(3)}\"",
      timeoutMs: 60_000,
    });
    const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
    const tip = mergeMain();

    const done = await round(approved, tip);

    expect(done.carried).toBe(false);
    if (done.carried) return;
    expect(done.cause).toBe('failed');
    expect(done.evidence).toMatchObject({ exit: 3 });
    expect(done.evidence.tail).toContain('both are here');
    // What came in from main since the approval is named: the commit and its subject.
    expect(done.evidence.others?.[0]?.subject).toContain('main changed line 2');
  });

  it(
    'warns when the merge changed the item’s own change, though it merged cleanly',
    SLOW,
    async () => {
      setMergeCheck(project.db, { command: passes, timeoutMs: 60_000 });
      // Main made the very same edit the item makes: the merge is clean, and the item's change over
      // main is no longer the one the person approved (it is gone).
      const approved = approvedThenMainMoves({ 9: 'dos changed line 9' });
      const tip = mergeMain();

      const done = await round(approved, tip);

      expect(done.carried).toBe(false);
      if (done.carried) return;
      expect(done.cause).toBe('variation');
      expect(done.evidence.files).toEqual(['shared.txt']);
    },
  );

  it('warns when a conflict was resolved by hand, whatever the check says', SLOW, async () => {
    setMergeCheck(project.db, { command: passes, timeoutMs: 60_000 });
    const approved = approvedThenMainMoves({ 9: 'main changed line 9' });
    // The agent meets the clash and resolves it by keeping both lines.
    try {
      git('merge', '-q', '--no-edit', 'origin/main');
    } catch {
      // The conflict is the point.
    }
    commit('shared.txt', lines(10, { 9: 'main changed line 9\ndos changed line 9' }));
    git('push', '-q', 'origin', 'cambio/dos');
    const tip = git('rev-parse', 'HEAD');

    const done = await round(approved, tip);

    expect(done.carried).toBe(false);
    if (done.carried) return;
    expect(done.cause).toBe('changed');
    expect(done.evidence.files).toEqual(['shared.txt']);
    expect(done.evidence.others?.[0]?.subject).toContain('main changed line 9');
  });

  it(
    'warns when no check command is configured: nothing it could run says it still works',
    SLOW,
    async () => {
      const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
      const tip = mergeMain();

      const done = await round(approved, tip);

      expect(mergeCheckSetting(project.db)).toBeUndefined();
      expect(done.carried).toBe(false);
      if (done.carried) return;
      expect(done.cause).toBe('unconfigured');
    },
  );

  it(
    'warns when the check runs out of time, and leaves nothing running or behind',
    SLOW,
    async () => {
      setMergeCheck(project.db, {
        command: 'node -e "setTimeout(() => {}, 60000)"',
        timeoutMs: 1500,
      });
      const approved = approvedThenMainMoves({ 2: 'main changed line 2' });
      const tip = mergeMain();
      const began = Date.now();

      const done = await round(approved, tip);

      expect(done.carried).toBe(false);
      if (done.carried) return;
      expect(done.cause).toBe('timeout');
      expect(done.evidence.timeoutMs).toBe(1500);
      expect(Date.now() - began).toBeLessThan(30_000);
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    },
  );
});
