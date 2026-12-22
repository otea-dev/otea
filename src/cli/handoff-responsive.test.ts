import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem, showItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { responsiveCheck } from '../core/width-lens.ts';
import { exitTwo, pngOf, report, withFaults } from '../core/width-lens-testing.ts';
import { updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The Responsive check (Width Lens): an agent proposes it for a web project, the person accepts it, the
// agent runs it itself (it needs a page being served, which Otea cannot start) and hands in the
// folder it wrote with `otea handoff --responsive`. Otea reads the report; it never runs the tool.
const person = { kind: 'human' as const, name: 'human' };

describe('otea handoff --responsive', () => {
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
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const inReview = () => project((p) => getItem(p, id).state).includes('__review');
  // What `width-lens check --json --shots <folder>` writes, inside the copy where the agent works.
  const lens = (json: unknown, name = 'lens', shots = ['390.png', '768.png']) => {
    const dir = join(tree, '.otea', 'tmp', 'width-lens', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'report.json'), JSON.stringify(json));
    for (const shot of shots)
      writeFileSync(join(dir, shot), pngOf(Number.parseInt(shot, 10), 1800));
    return dir;
  };
  const hand = (...more: string[]) =>
    cliAt(tree, { OTEA_AGENT: 'quill' })(
      'handoff',
      id,
      '--commit',
      '--note',
      'hice la página; la medí con Width Lens',
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
      ...more,
    );

  beforeEach(async () => {
    repo = tempGitRepo();
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    writeFileSync(
      join(repo.dir, 'package.json'),
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^7' } }),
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
      'Pricing page',
      '--field',
      'Qué quiero=una página de precios',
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
    mkdirSync(join(tree, 'node_modules'), { recursive: true });
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
  }, 120_000);

  afterEach(() => repo.remove());

  it('is proposed by the agent for a web project, never run, and the person accepts the words they saw', async () => {
    const proposed = await ok(agent, 'checks', 'propose', '--width-lens');
    expect(proposed.out).toContain('Nothing was run');
    const listed = await ok(agent, 'checks', 'list');
    expect(listed.out).toContain('Responsive (manual)');
    expect(listed.out).toContain(responsiveCheck().run);
    // An agent accepts nothing.
    expect((await agent('checks', 'accept', '1')).code).not.toBe(0);
    await ok(cliAt(repo.dir), 'checks', 'accept', '1');
    const list = await ok(agent, 'checks', 'list');
    expect(list.out).toContain('Checks in force');
  }, 120_000);

  it('is proposed again where a lookalike with the same name stands: it is replaced, not doubled', async () => {
    const lookalike = `Responsive=${responsiveCheck().run}; echo hi`;
    await ok(cliAt(repo.dir), 'checks', 'set', '--run', lookalike);
    const proposed = await ok(agent, 'checks', 'propose', '--width-lens');
    expect(proposed.out).toContain('Nothing was run');
    const listed = await ok(agent, 'checks', 'list');
    expect(listed.out).toContain('Responsive (manual)');
    expect(listed.out).not.toMatch(/Responsive \(manual\): .*; echo hi/);
  }, 120_000);

  it('is not proposed for a project that serves no page', async () => {
    writeFileSync(join(repo.dir, 'package.json'), JSON.stringify({ name: 'tool' }));
    const refused = await agent('checks', 'propose', '--width-lens');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('no web page');
  }, 120_000);

  it('hands in with the report and the captures, which the item then shows and `otea show` says', async () => {
    const done = await hand('--responsive', lens(report()));
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toMatch(/Width Lens report \(2 captures\): no problem found/);
    expect(inReview()).toBe(true);
    project((p) => {
      const view = showItem(p, id, { actor: person, channel: 'ui' });
      expect(view.responsive?.shots).toHaveLength(2);
    });
    const shown = await ok(agent, 'show', id);
    expect(shown.out).toContain('Width Lens (Responsive)');
    expect(shown.out).toContain('Otea only reads its report');
  }, 120_000);

  it('refuses a report with faults where the person accepted the check to fail on them, and hands nothing in', async () => {
    project((p) => void setChecks(p, '*', { checks: [responsiveCheck('fail')] }, person));
    const refused = await hand('--responsive', lens(withFaults()));
    expect(refused.code).not.toBe(0);
    expect(refused.err).toMatch(/Width Lens found 4 problems at 390, 768 px/);
    expect(refused.err).toContain('Nothing was handed in');
    expect(inReview()).toBe(false);
    // Fixed, it goes through; and a report that could not measure is no failure of the change.
    expect((await hand('--responsive', lens(exitTwo('no-browser'), 'second', []))).code).toBe(0);
    expect(inReview()).toBe(true);
  }, 120_000);

  it('only informs where the person chose so', async () => {
    project((p) => void setChecks(p, '*', { checks: [responsiveCheck('inform')] }, person));
    const done = await hand('--responsive', lens(withFaults()));
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('4 problems at 390, 768 px');
  }, 120_000);

  it('reads only a folder of the copy or of .otea/tmp, never one outside or a link', async () => {
    const outside = join(repo.dir, '..', `outside-${Date.now()}`);
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'report.json'), JSON.stringify(report()));
    const refused = await hand('--responsive', outside);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('outside the copy');
    const real = lens(report());
    const link = join(tree, 'linked');
    symlinkSync(real, link, 'junction');
    const linked = await hand('--responsive', link);
    expect(linked.code).not.toBe(0);
    expect(inReview()).toBe(false);
  }, 120_000);
});
