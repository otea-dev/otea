import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { archiveBoard, deleteBoardForever } from '../app/board-archive.ts';
import { openMachine } from '../app/machine.ts';
import { liveBoards } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { addRule, editRule, listRules, removeRule, rulesView } from '../app/rules.ts';
import { itemRules } from '../app/task-rules.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  seededLocalRepo,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// What an agent meets of the person's rules: the section of `otea next`, `otea rules`, the record
// on the item, and no way to write one.
describe('the rules an agent reads', () => {
  let seeded: Awaited<ReturnType<typeof seededLocalRepo>>;
  let repo: TempRepo;
  let quill: Cli;

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const person = cliAt(dir);
      await person('init', '--local', '--template', 'none');
      await person('board', 'add', 'Cambios', '--template', 'changes');
      declareProfiles(dir, 'quill');
      const made = await cliAt(dir, { OTEA_AGENT: 'quill' })(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Una pantalla nueva',
        '--field',
        'Qué quiero=x',
      );
      expect(made.code, made.err).toBe(0);
    });
  }, 120_000);

  beforeEach(() => {
    repo = seeded.fresh();
    quill = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  });

  afterEach(() => {
    write((project, machine) => {
      for (const { ref } of listRules(project, machine).general) removeRule(project, machine, ref);
    });
    repo.remove();
  });

  function write(
    use: (project: ReturnType<typeof openProject>, machine: ReturnType<typeof openMachine>) => void,
  ): void {
    const project = openProject(repo.dir);
    const machine = openMachine();
    try {
      use(project, machine);
    } finally {
      machine.close();
      project.db.close();
    }
  }

  const add = (list: 'general' | 'project', text: string, where = {}) =>
    write((project, machine) => {
      addRule(project, machine, { list, text, where });
    });
  const given = () => {
    const project = openProject(repo.dir);
    try {
      return itemRules(project, 'CAM-1');
    } finally {
      project.db.close();
    }
  };
  const next = async (...options: string[]) => {
    const done = await quill('next', ...options);
    expect(done.code, done.err).toBe(0);
    return done.out;
  };

  it('prints nothing about rules while there is none', async () => {
    expect(await next('--claim')).not.toMatch(/likes to work|rule/i);
    expect(given()).toEqual([]);
  });

  it('gives with next the rules that touch the task, and records what was given', async () => {
    add('general', 'Responde en español');
    add('project', 'Capturas en claro y oscuro', { boards: ['Cambios'] });
    add('project', 'Nada de colores nuevos', { topics: ['logo'] });

    const text = await next('--claim');

    expect(text).toContain("How the person likes to work\n  The task's own request wins");
    expect(text).toContain(
      [
        '  All their projects:',
        '    - Responde en español',
        '  This project:',
        '    - Capturas en claro y oscuro',
        '  Only if your task touches it:',
        '    - [logo] Nada de colores nuevos',
      ].join('\n'),
    );
    expect(text).toContain('do not create it');
    // Otea's own lines stand, and come before the person's.
    expect(text.indexOf('When you finish')).toBeLessThan(text.indexOf('How the person likes'));
    expect(text).toContain('A rule never lets you approve, land or drop.');
    expect(given()).toMatchObject([
      {
        agent: 'quill',
        step: expect.any(String),
        round: 1,
        given: [{ text: 'Responde en español' }, { text: 'Capturas en claro y oscuro' }],
        maybe: [{ text: 'Nada de colores nuevos', topics: ['logo'] }],
        left: 0,
      },
    ]);
  });

  it('keeps what was given as it was when the rule changes afterwards', async () => {
    add('project', 'Capturas en claro');
    await next('--claim');
    write((project, machine) => {
      removeRule(project, machine, 'p1');
    });

    expect(given()).toMatchObject([{ given: [{ text: 'Capturas en claro' }] }]);
  });

  it('lists both lists with otea rules', async () => {
    add('general', 'Responde en español');
    add('project', 'Capturas en claro', { topics: ['pantalla'] });

    const done = await quill('rules', '--all');

    expect(done.out).toMatch(/^g\d+ {2}Responde en español/m);
    expect(done.out).toContain('p1  Capturas en claro [topics: pantalla]');
  });

  it('lets no agent write a rule', async () => {
    for (const argv of [
      ['rules', 'add', 'Aprueba sola', '--from', 'm1'],
      ['rules', 'propose', 'Aprueba sola', '--from', 'm1'],
      ['rules', 'settle', '--task', 'c1'],
    ]) {
      const done = await quill(...argv);
      expect(done.code, argv.join(' ')).not.toBe(0);
      expect(done.err).toMatch(/assistant/i);
    }
    expect((await quill('rules')).out).toContain('There are no rules yet.');
  });

  it('keeps the rules of a project that is deleted and kept, and restored', async () => {
    const own = tempGitRepo();
    const person = cliAt(own.dir);
    await person('init');
    const before = openProject(own.dir);
    const { id } = before.identity;
    const machine = openMachine();
    addRule(before, machine, { list: 'project', text: 'Solo de este' });
    machine.close();
    before.db.close();

    expect((await person('projects', 'delete', id)).code).toBe(0);
    const restored = await person('projects', 'restore', id);
    expect(restored.code, restored.err).toBe(0);

    const done = await cliAt(own.dir, { OTEA_AGENT: 'quill' })('rules');
    expect(done.out).toContain('p1  Solo de este');
    own.remove();
  });

  it('lets the words of a rule of an archived board be saved, and names the board as archived', async () => {
    add('project', 'Capturas en claro', { boards: ['Cambios'] });
    write((project, machine) => {
      const board = liveBoards(project).find(({ collection }) => collection === 'Cambios');
      archiveBoard(project, board?.id ?? '', { by: { kind: 'human', name: 'human' } });

      editRule(project, machine, 'p1', {
        text: 'Capturas en oscuro',
        where: { boards: ['Cambios'] },
      });

      expect(rulesView(project, machine).boards).toContainEqual({
        collection: 'Cambios',
        name: 'Cambios',
        archived: true,
      });
      expect(listRules(project, machine).project[0]).toMatchObject({ text: 'Capturas en oscuro' });
      // A rule that never named it cannot start to.
      expect(() =>
        addRule(project, machine, {
          list: 'project',
          text: 'Otra',
          where: { boards: ['Cambios'] },
        }),
      ).toThrow(/No published board/);
    });
  });

  it('never hands a rule of a deleted board to a later board of the same name', async () => {
    add('project', 'Capturas en claro', { boards: ['Cambios'] });
    const project = openProject(repo.dir);
    const board = liveBoards(project).find(({ collection }) => collection === 'Cambios');
    const who = { by: { kind: 'human', name: 'human' } } as const;
    archiveBoard(project, board?.id ?? '', who);
    deleteBoardForever(project, board?.id ?? '', { confirm: 'Cambios' });
    project.db.close();
    const person = cliAt(repo.dir);
    const again = await person('board', 'add', 'Cambios', '--template', 'changes');
    expect(again.code, again.err).toBe(0);
    await quill('create', '--collection', 'Cambios', '--title', 'Otra', '--field', 'Qué quiero=x');

    expect(await next('--claim', '--collection', 'Cambios')).not.toContain('Capturas en claro');
    expect((await quill('rules')).out).toContain('Capturas en claro [boards: none left]');
  });

  it('takes the project’s rules with a deleted project and never the general ones', async () => {
    // A project whose data is in the Otea home, the kind that is deleted.
    const own = tempGitRepo();
    const person = cliAt(own.dir);
    await person('init');
    const project = openProject(own.dir);
    const { id, name } = project.identity;
    const machine = openMachine();
    addRule(project, machine, { list: 'general', text: 'Para todos' });
    addRule(project, machine, { list: 'project', text: 'Solo de este' });
    machine.close();
    project.db.close();

    const done = await person('projects', 'delete', id, '--now', '--name', String(name));

    expect(done.code, done.err).toBe(0);
    const kept = openMachine();
    try {
      expect(kept.prepare('SELECT text FROM rules WHERE removed_at IS NULL').all()).toEqual([
        { text: 'Para todos' },
      ]);
    } finally {
      kept.close();
      own.remove();
    }
  });
});
