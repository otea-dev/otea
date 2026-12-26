import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard } from '../app/boards.ts';
import { openProject } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The person asks for a diagram on a board with no diagram part: the agent is told it is one of
// Otea's, and a picture that says it is a diagram is told so too, never refused.

const DIAGRAM = JSON.stringify({
  format: 1,
  nodes: [
    { id: 'a', label: 'Uno' },
    { id: 'b', label: 'Dos' },
  ],
  edges: [{ id: 'e', from: 'a', to: 'b' }],
});

describe('a diagram asked for on a tasks board', () => {
  let repo: TempRepo;
  let otea: Cli;

  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };
  const create = async (title: string, request = 'lo de siempre') =>
    JSON.parse(
      await ok(
        'create',
        '--collection',
        'Pendientes',
        '--title',
        title,
        '--field',
        `Qué hace falta=${request}`,
        '--json',
      ),
    ).id as string;

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const done = await cliAt(repo.dir)('init', '--template', 'none');
    expect(done.code, done.err).toBe(0);
    const project = openProject(repo.dir);
    try {
      const board = createBoard(project, { name: 'Pendientes', lang: 'es', template: 'todos' });
      publishBoard(project, board.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    } finally {
      project.db.close();
    }
    declareProfiles(repo.dir, 'quill');
    repo.write('diagrama.png', 'png');
    repo.write('secciones.diagram.json', DIAGRAM);
  });

  afterEach(() => repo.remove());

  it('says so on claim and show, only for an item whose words ask', async () => {
    const asked = await create('Secciones', 'un diagrama con las 13 secciones');
    const claimed = await ok('next', '--claim');
    expect(claimed).toContain('El ítem pide un diagrama');
    expect(claimed).toContain('.diagram.json');
    expect(await ok('show', asked)).toContain('El ítem pide un diagrama');
    const other = await create('Ordenar las fotos', 'por fecha');
    expect(await ok('show', other)).not.toContain('diagram');
  });

  it('stops asking once the item has one', async () => {
    const id = await create('Secciones', 'un diagrama con las 13 secciones');
    await ok('claim', id);
    await ok('attach', id, 'secciones.diagram.json');
    expect(await ok('show', id)).not.toContain('pide un diagrama');
  });

  it('tells an agent that attaches a picture of one, and stops once there is a diagram', async () => {
    const id = await create('Secciones', 'por secciones');
    await ok('claim', id);
    const picture = await ok('attach', id, 'diagrama.png');
    expect(picture).toContain('diagrama.png parece la imagen de un diagrama');
    expect(picture).toContain(`otea attach ${id} <archivo>.diagram.json`);
    await ok('attach', id, 'secciones.diagram.json');
    expect(await ok('attach', id, 'diagrama.png')).not.toContain('parece la imagen');
  });

  it('says it over MCP too', async () => {
    const id = await create('Secciones');
    await ok('claim', id);
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'quill', warn: () => {} });
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const said = await client.callTool({
      name: 'attach',
      arguments: { id, file: 'diagrama.png' },
    });
    expect(JSON.stringify(said.content)).toContain('parece la imagen de un diagrama');
    await client.close();
  });

  it('says it in the answer of the one-command handoff, which still hands in', async () => {
    const id = await create('Secciones');
    await ok('claim', id);
    const handed = await ok(
      'handoff',
      id,
      '--attach',
      'diagrama.png',
      '--field',
      'Lo que hice=Hecho',
      '--note',
      'Hecho',
    );
    expect(handed).toContain('parece la imagen de un diagrama');
    expect(handed).toContain('La persona verá la imagen');
  });
});
