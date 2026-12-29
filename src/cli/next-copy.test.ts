import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem } from '../app/items.ts';
import { openMachine } from '../app/machine.ts';
import { sendBackItem } from '../app/next.ts';
import { paperworkOf, setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { addRule } from '../app/rules.ts';
import { selectEvents } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// `otea next --claim --copy`: where the project has Otea do the paperwork, Otea makes the agent's
// copy, writes the Branch itself (signed otea) and says where it is; anywhere else it makes none and
// says so, and without --copy nothing changes.
describe('otea next --claim --copy', () => {
  let repo: TempRepo;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const request = async (title: string) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      '--json',
    );
    return JSON.parse(created.out).id as string;
  };
  const mode = (to?: 'agent' | 'otea') => {
    const project = openProject(repo.dir);
    try {
      if (to) setPaperwork(project, to, { kind: 'human', name: 'human' });
      return paperworkOf(project);
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    // The install comes after the lockfile it was made from, as a real one does.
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

  it('a project made with otea init has Otea do the paperwork, and makes the copy at the claim', async () => {
    expect(mode()).toBe('otea');
    const id = await request('Make it faster');
    const claimed = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    const tree = join(repo.dir, '.otea', 'worktrees', id);
    expect(existsSync(join(tree, 'shared.txt'))).toBe(true);
    expect(readFileSync(join(tree, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('x');
    expect(claimed.out).toMatch(
      /Your copy: .+ \(branch .+-make-it-faster, from main at [0-9a-f]{7}\)/,
    );
    expect(claimed.out).toContain('Its dependencies are in it.');
    expect(claimed.out).toContain('Commit and push through the handoff command only');
    // Otea wrote the Branch, as itself, and it is the branch the copy is on.
    const project = openProject(repo.dir);
    try {
      const item = getItem(project, id);
      const branch = String(
        Object.values(item.fields).find((value) => String(value).includes('make-it-faster')),
      );
      expect(
        execFileSync('git', ['branch', '--show-current'], { cwd: tree, encoding: 'utf8' }).trim(),
      ).toBe(branch);
      const written = selectEvents(project.db, id).filter(({ type }) => type === 'updated');
      expect(written.some(({ actor }) => actor.kind === 'otea')).toBe(true);
      // The agent wrote nothing on it: the claim and the copy are all there is.
      expect(written.some(({ actor }) => actor.kind === 'agent')).toBe(false);
    } finally {
      project.db.close();
    }
    // The person's folder is as it was.
    expect(git('status', '--porcelain')).toBe('');
    expect(git('branch', '--show-current')).toBe('main');
  }, 60_000);

  // The step's text was written before the copy was: it asked for the Branch Otea had just written,
  // and told the agent to set it and push nothing until then.
  it('says of the branch what is so once the copy has it, never that it is still to set', async () => {
    // Said whole, so it starts on the step that hands the branch in.
    await ok(
      ...['create', '--collection', 'Cambios', '--title', 'Make it faster'],
      ...['--field', 'Qué quiero=otro puerto', '--field', 'Cómo lo valido=npm test'],
      ...['--field', 'Clase de cambio=Otro'],
    );
    const claimed = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(claimed.out).toContain('Hacerlo, round 1');
    expect(claimed.out).not.toMatch(/✗ Rama/);
    expect(claimed.out).not.toContain('push nothing until it is set');
    expect(claimed.out).toMatch(/✓ Rama/);
    expect(claimed.out).toMatch(/\S+make-it-faster: you may push while you do/);
  }, 60_000);

  it('says so too on a brief claim that also gives the rules of the person', async () => {
    await ok(
      ...['create', '--collection', 'Cambios', '--title', 'Make it faster'],
      ...['--field', 'Qué quiero=otro puerto', '--field', 'Cómo lo valido=npm test'],
      ...['--field', 'Clase de cambio=Otro'],
    );
    const project = openProject(repo.dir);
    const machine = openMachine();
    try {
      addRule(project, machine, { list: 'project', text: 'Capturas en claro' });
    } finally {
      machine.close();
      project.db.close();
    }
    const claimed = await ok('next', '--collection', 'Cambios', '--claim', '--copy', '--brief');
    expect(claimed.out).toContain('Capturas en claro');
    expect(claimed.out).toMatch(/\S+make-it-faster: you may push while you do/);
    expect(claimed.out).not.toContain('push nothing until it is set');
  }, 60_000);

  it('tells the agent what Otea will run when it hands in, as the person accepted it, and nothing when nothing is', async () => {
    const quiet = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(quiet.out).not.toContain("Otea runs the project's checks");
    const project = openProject(repo.dir);
    try {
      setChecks(
        project,
        '*',
        {
          checks: [
            { name: 'tests', run: 'npm test' },
            { name: 'screens', run: 'x', when: 'manual' },
          ],
        },
        { kind: 'human', name: 'human' },
        '2026-12-18T10:00:00.000Z',
      );
    } finally {
      project.db.close();
    }
    const id = await request('Another one');
    const claimed = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(claimed.out).toContain(id);
    expect(claimed.out).toContain(
      "Otea runs the project's checks when you hand in (tests: npm test; accepted by the person on 2026-12-18): run only what you need while you work, never to repeat them.",
    );
  }, 60_000);

  it('a project that had its paperwork done by the agent makes no copy and says so', async () => {
    mode('agent');
    const id = await request('Make it faster');
    const claimed = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(claimed.out).toContain('Otea makes no copy in this project');
    expect(existsSync(join(repo.dir, '.otea', 'worktrees', id))).toBe(false);
  });

  it('without --copy nothing is made, in either', async () => {
    const id = await request('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim');
    expect(existsSync(join(repo.dir, '.otea', 'worktrees', id))).toBe(false);
  });

  // The work stood on a branch made by hand (no copy of Otea's): the next worker's copy was made on
  // a new branch from main, written into Rama, and the reviewed commit was left behind.
  it('makes the copy of a sent-back item on the branch it names, with its work', async () => {
    await ok(
      ...['create', '--collection', 'Cambios', '--title', 'Make it faster'],
      ...['--field', 'Qué quiero=otro puerto', '--field', 'Cómo lo valido=npm test'],
      ...['--field', 'Clase de cambio=Otro'],
    );
    const id = 'CAM-1';
    await ok('next', '--collection', 'Cambios', '--claim');
    git('switch', '-q', '-c', 'cambio/by-hand');
    writeFileSync(join(repo.dir, 'work.txt'), 'reviewed');
    git('add', 'work.txt');
    git('commit', '-q', '-m', 'work');
    const tip = git('rev-parse', 'HEAD');
    await ok('update', id, '--field', 'Rama=cambio/by-hand');
    writeFileSync(join(repo.dir, '.otea', 'change.diff'), git('diff', 'main', 'cambio/by-hand'));
    await ok('attach', id, '.otea/change.diff', '--module', 'Diff');
    await ok('attach', id, 'shared.txt', '--module', 'Salida de las pruebas');
    await ok('handoff', id, '--note', 'done');
    git('switch', '-q', 'main');
    const project = openProject(repo.dir);
    try {
      sendBackItem(project, {
        id,
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
        reason: 'once more',
      });
    } finally {
      project.db.close();
    }

    declareProfiles(repo.dir, 'kiln');
    const claimed = await ok(
      'next',
      '--collection',
      'Cambios',
      '--claim',
      '--copy',
      '--as',
      'kiln',
    );

    const tree = join(repo.dir, '.otea', 'worktrees', id);
    expect(readFileSync(join(tree, 'work.txt'), 'utf8')).toBe('reviewed');
    expect(git('rev-parse', 'cambio/by-hand')).toBe(tip);
    expect(claimed.out).toContain('(branch cambio/by-hand,');
    const after = openProject(repo.dir);
    try {
      expect(Object.values(getItem(after, id).fields)).toContain('cambio/by-hand');
    } finally {
      after.db.close();
    }
  }, 120_000);

  it('a second claim of the same item finds its copy and makes none again', async () => {
    const id = await request('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    const tree = join(repo.dir, '.otea', 'worktrees', id);
    writeFileSync(join(tree, 'work.txt'), 'in progress');
    await ok('release', id);
    const again = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(again.out).toContain('Your copy:');
    expect(readFileSync(join(tree, 'work.txt'), 'utf8')).toBe('in progress');
  }, 60_000);
});
