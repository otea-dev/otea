import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { listConversation } from '../app/conversation.ts';
import { setDiagramStyle } from '../app/diagram-style.ts';
import { withMachine } from '../app/machine.ts';
import { approveItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// What the agents are told about the person's diagram style: the assistant asks once, whatever
// harness it runs in (the command that makes the item says so), `next` tells the preference and the
// names a file may write, and a name Otea does not have is said at attach.

describe('the diagram style, from the command line', () => {
  let repo: TempRepo;
  let sol: Cli;
  let quill: Cli;

  const ok = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };

  const board = (name: string, req: 'always' | 'no') => {
    const project = openProject(repo.dir);
    try {
      const record = createBoard(project, { name, lang: 'en' });
      const definition = creatures();
      definition.name = name;
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [{ ref: 'emap', req, fresh: true }];
      first.instructions = { take: 'Draw it.', before: '', review: '' };
      definition.steps = [first];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    } finally {
      project.db.close();
    }
  };

  const make = (collection: string, agent: Cli = sol) =>
    ok(
      agent,
      'create',
      '--collection',
      collection,
      '--title',
      'Orders',
      '--field',
      'Descripción=x',
    );

  beforeEach(async () => {
    withMachine(process.env, (machine) => {
      machine.exec("DELETE FROM preferences WHERE key LIKE 'diagram_style%'");
    });
    repo = tempGitRepo();
    await ok(cliAt(repo.dir), 'init', '--template', 'none');
    board('Mapas', 'always');
    board('Notas', 'no');
    declareProfiles(repo.dir, 'sol', 'quill');
    sol = cliAt(repo.dir, { OTEA_AGENT: 'sol' });
    quill = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await ok(sol, 'profile', '--role', 'assistant');
  });

  afterEach(() => repo.remove());

  const questions = () => {
    const project = openProject(repo.dir);
    try {
      return listConversation(project).messages.filter(({ asks }) => asks === 'diagram_style');
    } finally {
      project.db.close();
    }
  };

  it('tells the assistant to ask when it makes work that draws, and asks only once', async () => {
    expect(await make('Notas')).not.toContain('--diagram-style');
    expect(await make('Mapas', quill)).not.toContain('--diagram-style');
    expect(await make('Mapas')).toContain('--diagram-style');

    await ok(sol, 'say', 'How do you like your diagrams?', '--diagram-style');

    expect(questions()).toHaveLength(1);
    expect(questions()[0]?.options).toHaveLength(2);
    expect(await make('Mapas')).not.toContain('--diagram-style');
    const again = await sol('say', 'And now?', '--diagram-style');
    expect(again.code).not.toBe(0);
    expect(again.err).toContain('already asked');
    expect(questions()).toHaveLength(1);
  });

  it('asks nothing of a person who already chose', async () => {
    withMachine(process.env, (machine) => setDiagramStyle(machine, 'agent'));

    expect(await make('Mapas')).not.toContain('--diagram-style');
    const asked = await sol('say', 'How do you like them?', '--diagram-style');
    expect(asked.code).not.toBe(0);
    expect(asked.err).toContain('already chose');
    expect(questions()).toHaveLength(0);
  });

  it('refuses answers of the assistant’s own on that question', async () => {
    const said = await sol('say', 'How?', '--diagram-style', '--option', 'a', '--option', 'b');

    expect(said.code).not.toBe(0);
    expect(questions()).toHaveLength(0);
    // Nothing was asked, so it can still be.
    await ok(sol, 'say', 'How do you like your diagrams?', '--diagram-style');
  });

  it('tells the drawing agent what the person likes and the names it may write', async () => {
    await make('Mapas');
    // This board speaks Spanish, so its step does.
    const first = await ok(quill, 'next', '--claim', '--collection', 'Mapas');
    // Nobody said it: the agent chooses, and nothing is put in the person's mouth.
    expect(first).not.toContain('a la persona le gusta');
    expect(first).toContain('la persona no dijo cómo le gustan');
    expect(first).toContain('shape: rect');
    expect(first).toContain('color: amber');
    // The two colours that are not the agent's beside a previous version, said where they are offered.
    expect(first).toContain('green red (solo sin versión anterior)');
    expect(first).toContain('icon: box');

    withMachine(process.env, (machine) => setDiagramStyle(machine, 'sober'));
    const sober = await ok(quill, 'next', '--collection', 'Mapas');
    // A place to start, never a rule: every name stays on offer.
    expect(sober).toContain('partir sobrio (no es regla)');
    expect(sober).toContain('color: amber');
    expect(sober).toContain('icon: box');
  });

  it('keeps a diagram with a name Otea does not have, and says which', async () => {
    const id = JSON.parse(
      await ok(
        sol,
        ...['create', '--collection', 'Mapas', '--title', 'Orders', '--field', 'Descripción=x'],
        '--json',
      ),
    ).id as string;
    await ok(quill, 'claim', id);
    writeFileSync(
      join(repo.dir, 'orders.diagram.json'),
      JSON.stringify({
        format: 1,
        nodes: [{ id: 'api', label: 'API', color: 'blue', icon: 'rocket' }],
      }),
    );

    const said = await ok(quill, 'attach', id, 'orders.diagram.json');

    expect(said).toContain('blue');
    expect(said).toContain('rocket');
    expect(said).toContain('amber');
  });
});

describe('the style, for a note given with an approval', () => {
  let repo: TempRepo;
  afterEach(() => repo.remove());

  it('is told where the note asks for a diagram', async () => {
    repo = tempGitRepo();
    const quill = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const ok = async (...argv: string[]) => {
      const done = await quill(...argv);
      expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
      return done.out;
    };
    expect((await cliAt(repo.dir)('init', '--template', 'none')).code).toBe(0);
    withMachine(process.env, (machine) => setDiagramStyle(machine, 'sober'));
    const project = openProject(repo.dir);
    try {
      const board = createBoard(project, { name: 'Notas', lang: 'en' });
      const definition = creatures();
      definition.name = 'Notas';
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [];
      first.reviewer = 'you';
      const second = { ...first, id: 'ssecond', name: 'Second' };
      definition.steps = [first, second];
      saveDraft(project, board.id, { definition, baseVersion: null });
      publishBoard(project, board.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    } finally {
      project.db.close();
    }
    declareProfiles(repo.dir, 'quill');
    const made = await ok(
      'create',
      '--collection',
      'Notas',
      '--title',
      'Orders',
      '--field',
      'Descripción=x',
      '--json',
    );
    const id = JSON.parse(made).id as string;
    await ok('claim', id);
    await ok('handoff', id, '--note', 'Done');
    const again = openProject(repo.dir);
    try {
      approveItem(again, {
        id,
        note: 'Draw a diagram of it.',
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
      });
    } finally {
      again.db.close();
    }

    const shown = await ok('show', id);
    expect(shown).toContain('pide un diagrama');
    expect(shown).toContain('a la persona le gusta partir sobrio');
  });
});
