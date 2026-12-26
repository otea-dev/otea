import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// `next` prints the one command (--commit, --push) only to an agent that started the new
// way: its first `next --claim` declared the profile in the same call (--model, --effort, --harness),
// a fact Otea notes at that start. An agent with the old worker text declared its profile with
// `otea profile` first and runs what `next` prints: it must get what it always got (a plain handoff,
// then the line that waits), or it blocks in the foreground and commits what nobody asked it to.
describe('next: the one command only for an agent that started the new way', () => {
  let repo: TempRepo;
  let otea: Cli;
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const profile = [
    '--model',
    'claude-sonnet-5-5',
    '--effort',
    'medium',
    '--harness',
    'claude-code',
  ];
  // An item of Cambios in Hacerlo, with its branch named, free to be taken.
  const item = async (title: string) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      '--field',
      `Rama=cambio/${title}`,
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
    return id;
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'maker' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'maker');
  }, 60_000);

  afterEach(() => repo.remove());

  it('an agent that declared its profile with `otea profile` first gets the plain handoff', async () => {
    const id = await item('old');
    await ok('profile', ...profile, '--as', 'oldie');

    const done = await ok('next', '--collection', 'Cambios', '--claim', '--as', 'oldie');

    expect(done.out).toContain(id);
    expect(done.out).toMatch(new RegExp(`otea handoff ${id} --note "[^"]*"\\n`));
    expect(done.out).not.toContain('--commit');
    expect(done.out).not.toContain('--wait');
    // The line that waits comes with the handoff's answer, when it is due.
    expect(done.out).not.toContain('otea wait --turn agent --unclaimed');
  }, 60_000);

  it('an agent whose first next --claim declared the profile gets the one command, and keeps it', async () => {
    const id = await item('fresh');

    const first = await ok(
      'next',
      '--collection',
      'Cambios',
      '--claim',
      ...profile,
      '--as',
      'newbie',
    );

    expect(first.out).toContain(`otea handoff ${id} --note`);
    expect(first.out).toContain('--commit');
    // With the estimates still empty, the one command takes them too.
    expect(first.out).toContain('--commit --push --field "Esfuerzo=<…>" --field "Impacto=<…>"\n');
    expect(first.out).not.toContain('otea wait --turn agent --unclaimed');
    // Read again later, with no options: the fact was noted at its start, not guessed from this call.
    const later = await ok('next', '--brief', '--as', 'newbie');
    expect(later.out).toContain('--commit');
    expect(later.out).toContain('--commit --push --field "Esfuerzo=<…>" --field "Impacto=<…>"\n');
  }, 60_000);

  // Told to hand in and wait in one background command, an agent said «handed in» and ended before the
  // refusal of its first seconds (a bench day: two items claimed for half an hour). The hand-in ends at
  // once, its refusal is the agent's to read, and its answer gives the wait for that one item.
  it('a hand-in and a question end at once, and their answer gives the wait for the item', async () => {
    const id = await item('apart');
    await ok('next', '--collection', 'Cambios', '--claim', ...profile, '--as', 'apart');

    const asked = await ok(
      'ask',
      id,
      'Blue or red?',
      '--option',
      'a',
      '--option',
      'b',
      '--as',
      'apart',
    );

    expect(asked.out).toContain(`Asked the person on ${id}`);
    expect(asked.out).toContain(`otea wait ${id} --as apart`);
    expect(asked.out).not.toContain('--unclaimed');
  }, 60_000);

  it('declaring the profile with `otea profile` again is the old start again', async () => {
    await item('again');
    await ok('next', '--collection', 'Cambios', '--claim', ...profile, '--as', 'switcher');
    await ok('profile', ...profile, '--as', 'switcher');

    const later = await ok('next', '--brief', '--as', 'switcher');

    expect(later.out).not.toContain('--commit');
    expect(later.out).not.toContain('--wait');
  }, 60_000);
});
