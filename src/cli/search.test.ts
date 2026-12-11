import { describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { postPersonMessage, sayAsAssistant } from '../app/conversation.ts';
import { openProject } from '../app/project.ts';
import { type Cli, cliAt, seedOnce, tempGitRepo } from './testing.ts';

const createChange = (otea: Cli, title: string, wanted: string) =>
  otea('create', '--collection', 'Cambios', '--title', title, '--field', `Qué quiero=${wanted}`);

// otea search: what an agent runs before it asks the person about something said or decided before.
describe('otea search', () => {
  const { fresh } = seedOnce(async (otea, dir) => {
    const board = await cliAt(dir)('board', 'add', 'Cambios', '--template', 'changes');
    const made = await createChange(otea, 'Paginar el listado', 'Que no salte filas');
    if (board.code !== 0 || made.code !== 0) throw new Error(board.err + made.err);
  });

  it('finds an item by what its title or fields say, and says how to open it', async () => {
    const { otea } = fresh();

    const found = await otea('search', 'paginar');

    expect(found.code).toBe(0);
    expect(found.out).toContain('Items (otea show <id>):');
    expect(found.out).toContain('CAM-1  Paginar el listado');
    const json = JSON.parse((await otea('search', 'filas', '--json')).out) as {
      items: { id: string }[];
      turns: unknown[];
    };
    expect(json.items.map(({ id }) => id)).toEqual(['CAM-1']);
    expect(json.turns).toEqual([]);
  });

  it('finds a message of the conversation with the assistant', async () => {
    const { repo, otea } = fresh();
    const project = openProject(repo.dir);
    try {
      declareAssistant(project.db, 'sol');
      const asked = postPersonMessage(project, { text: '¿Por qué el lease dura 15 minutos?' });
      sayAsAssistant(project, {
        agent: 'sol',
        text: 'Cubre un build largo.',
        replyTo: asked.message.id,
        kind: 'consultation',
      });
    } finally {
      project.db.close();
    }

    const found = await otea('search', 'build largo');

    expect(found.code).toBe(0);
    expect(found.out).toContain('Conversation with the assistant');
    expect(found.out).toContain('Cubre un build largo.');
  });

  it('says nothing was found, and refuses an empty search', async () => {
    const { otea } = fresh();

    expect((await otea('search', 'zzzzzz')).out.trim()).toBe('Nothing found for "zzzzzz".');
    const empty = await otea('search', '   ');
    expect(empty.code).not.toBe(0);
    expect(empty.err).toContain('words');
  });

  // Asked in ventas-etl about geo-api, then looked for from geo-api: «no hay nada».
  it('looks in every project of this computer with --all-projects, this one first', async () => {
    const geo = tempGitRepo();
    const ventas = tempGitRepo();
    try {
      // Two projects, two agents: the name `claude` is at work in the suite's other projects.
      const inGeo = cliAt(geo.dir, { OTEA_AGENT: 'geo-claude' });
      const inVentas = cliAt(ventas.dir, { OTEA_AGENT: 'ventas-claude' });
      await inGeo('init');
      await inVentas('init');
      await cliAt(ventas.dir)('board', 'add', 'Cambios', '--template', 'changes');
      const made = await createChange(
        inVentas,
        'Paginación de geo-api con cursor',
        'Cursor desde v2',
      );
      expect(made.err).toBe('');

      expect((await inGeo('search', 'cursor')).out.trim()).toBe('Nothing found for "cursor".');
      const everywhere = await inGeo('search', 'cursor', '--all-projects');

      expect(everywhere.code).toBe(0);
      expect(everywhere.out).toContain('Paginación de geo-api con cursor');
      const { name } = JSON.parse((await inVentas('projects', 'current', '--json')).out) as {
        name: string;
      };
      expect(everywhere.out).toContain(name);
    } finally {
      geo.remove();
      ventas.remove();
    }
  }, 60_000);
});
