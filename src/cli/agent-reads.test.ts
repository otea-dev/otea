import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// What an agent that started the new way reads from its claim to its hand-in, where the project has
// Otea prepare the folders, run the checks and land: the claim gives the copy with no option, the text it
// started from says so, the checks are said to be Otea's, and the hand-in commits.
describe('what an agent reads from the claim to the hand-in', () => {
  let repo: TempRepo;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const person = { kind: 'human' as const, name: 'human' };
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const create = async () => {
    const made = await otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it faster',
      '--field',
      'Qué quiero=otro puerto',
      '--json',
    );
    return JSON.parse(made.out).id as string;
  };
  // The first claim of an agent that starts the new way: it declares its profile with the claim.
  const claim = (...more: string[]) =>
    otea(
      'next',
      '--collection',
      'Cambios',
      '--claim',
      '--model',
      'm',
      '--effort',
      'low',
      '--harness',
      'h',
      ...more,
    );

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    git('config', 'core.autocrlf', 'false');
    writeFileSync(join(repo.dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    mkdirSync(join(repo.dir, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(repo.dir, 'node_modules', 'pkg', 'index.js'), 'x');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
  }, 120_000);

  afterEach(() => repo.remove());

  it('is given the copy by the claim itself, with no option, and told Otea runs the checks', async () => {
    project(
      (p) =>
        void setChecks(
          p,
          '*',
          {
            checks: [
              { name: 'tests', run: 'node -e 0' },
              { name: 'types', run: 'node -e 0' },
            ],
          },
          person,
        ),
    );
    await create();
    const claimed = await claim();
    expect(claimed.code, claimed.err).toBe(0);
    expect(claimed.out).toMatch(/Your copy: .+ \(branch /);
    expect(claimed.out).toContain('Otea runs the project');
    expect(claimed.out).toContain('tests');
    // The line that says to make the branch and work in it is not said where Otea made them.
    expect(claimed.out).not.toMatch(/Make \S+ from main and work only there/);
  }, 120_000);

  it('makes no copy for an agent of the old text, and none where the agent does the paperwork', async () => {
    await create();
    // The old text declares its profile with `otea profile`, never with the claim.
    const declared = await otea('profile', '--model', 'm', '--effort', 'low', '--harness', 'h');
    expect(declared.code, declared.err).toBe(0);
    const old = await otea('next', '--collection', 'Cambios', '--claim');
    expect(old.out).not.toContain('Your copy:');
    // The setting off: the new way gets no copy either, and is told nothing of one.
    await otea('release', 'CAM-1').catch(() => undefined);
    project((p) => void setPaperwork(p, 'agent', person));
    const again = await claim();
    expect(again.out).not.toContain('Your copy:');
    // A text made while it was on said the claim gives the copy: the answer says it no longer does.
    expect(again.out).toContain('Otea makes no copy for you in this project now');
  }, 120_000);

  it('is told by the worker text that the claim gives the copy, only where the setting is on', async () => {
    const on = await cliAt(repo.dir)(
      'prompt',
      '--role',
      'worker',
      '--board',
      'Cambios',
      '--as',
      'quill',
      '--lang',
      'en',
    );
    expect(on.out).toContain('claim gives you your copy');
    expect(on.out).not.toContain('git worktree add');
    project((p) => void setPaperwork(p, 'agent', person));
    const off = await cliAt(repo.dir)(
      'prompt',
      '--role',
      'worker',
      '--board',
      'Cambios',
      '--as',
      'quill',
      '--lang',
      'en',
    );
    expect(off.out).toContain('git worktree add');
    expect(off.out).not.toContain('claim gives you your copy');
  }, 120_000);

  it('hands in without a commit of its own: the hand-in commits, and says it once', async () => {
    await create();
    const claimed = await claim();
    const tree = /Your copy: (.+?) \(branch/.exec(claimed.out)?.[1] ?? '';
    expect(tree).not.toBe('');
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    // (it committed for itself: the hand-in has nothing new to commit, and says so once)
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'mine'], {
      cwd: tree,
    });
    const handed = await cliAt(tree, { OTEA_AGENT: 'quill' })(
      'handoff',
      'CAM-1',
      '--commit',
      '--note',
      'hecho; probado; nada más',
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    const out = `${handed.out}${handed.err}`;
    expect(out.match(/Nothing new to commit/g)?.length ?? 0).toBe(1);
  }, 180_000);
});
