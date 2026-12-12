import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getItem, updateItem } from '../app/items.ts';
import { handoffItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { scopeWaitTo } from '../core/board/next.ts';
import { errores } from '../core/board/testing.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

// Field report 2: a handoff, a reply and an answer ended with an unscoped `otea wait --turn agent
// --unclaimed`, so a worker of one board that followed it waited for every board and counted as the
// listener of boards it never worked. They say the wait of the scope the agent's own last next was
// given; a generalist (an unscoped next) is told the unscoped one.
describe('the wait a command ends with', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let creator: Cli;
  let id: string;

  const declare = ['--model', 'm', '--effort', 'high', '--harness', 'claude-code'];

  beforeEach(async () => {
    repo = tempGitRepo();
    creator = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await creator('init', '--local', '--template', 'none');
    const project = openProject(repo.dir);
    try {
      publishAs(project, errores(), 'berr');
    } finally {
      project.db.close();
    }
    id = JSON.parse(
      (
        await creator(
          'create',
          '--collection',
          'Errores',
          '--title',
          'Faro',
          '--field',
          'Pasos=abrir',
          '--json',
        )
      ).out,
    ).id;
    const project2 = openProject(repo.dir);
    try {
      const you = { kind: 'human' as const, name: 'fede' };
      updateItem(project2, { id, fields: { fcat: 'cgame' }, actor: you });
      if (getItem(project2, id).state === 'sfill')
        handoffItem(project2, { id, actor: you, channel: 'ui' });
      handoffItem(project2, { id, actor: you, channel: 'ui' });
    } finally {
      project2.db.close();
    }
  });

  afterEach(() => repo.remove());

  const back = (cli: Cli) => cli('handoff', id, '--way', 'Triar', '--reason', 'no es un bug');

  it('is scoped to the board when the agent’s last next was for that board', async () => {
    const worker = cliAt(repo.dir, { OTEA_AGENT: 'mender' });
    await worker('next', '--collection', 'Errores', ...declare);

    const done = await back(worker);

    expect(done.out).toContain(
      'otea wait --turn agent --unclaimed --collection Errores --as mender',
    );
  });

  it('stays unscoped for a generalist, whose next named no board', async () => {
    const worker = cliAt(repo.dir, { OTEA_AGENT: 'mender' });
    await worker('next', ...declare);

    const done = await back(worker);

    expect(done.out).toContain('otea wait --turn agent --unclaimed --as mender');
    expect(done.out).not.toContain('--collection');
  });

  it('is scoped by the last wait too', async () => {
    const worker = cliAt(repo.dir, { OTEA_AGENT: 'mender' });
    const idle = await worker('next', '--collection', 'Errores', ...declare);
    expect(idle.code).toBe(0);

    await worker('wait', '--turn', 'agent', '--collection', 'Errores', '--timeout', '1');
    const done = await back(worker);

    expect(done.out).toContain('--unclaimed --collection Errores --as mender');
  });
});

describe('a board’s idle words', () => {
  it('name the wait of the board for a worker scoped to it, and keep one already scoped', () => {
    const idle = 'Nothing here. Wait with otea wait --turn agent --unclaimed; do not invent work.';

    expect(scopeWaitTo(idle, 'Errores')).toBe(
      'Nothing here. Wait with otea wait --turn agent --unclaimed --collection Errores; do not invent work.',
    );
    expect(scopeWaitTo(scopeWaitTo(idle, 'Errores'), 'Errores')).toBe(scopeWaitTo(idle, 'Errores'));
    expect(scopeWaitTo(idle, 'Mi tablero')).toContain('--collection "Mi tablero"');
  });
});
