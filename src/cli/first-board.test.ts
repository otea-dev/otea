import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createBoard,
  getBoardRecord,
  listBoardSummaries,
  publishBoard,
  saveDraft,
} from '../app/boards.ts';
import { createItem } from '../app/items.ts';
import { openProject, type Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { type Cli, cliAt, declareProfiles, tempGitRepo } from './testing.ts';

// A person who had just installed Otea asked for a task. The only board was the built-in Requests,
// so the agent filed it there and handed it back with its doubts written as the work done: nobody
// agreed how to work, and the questions were in no place they could be answered.
describe('a project with no board of the person’s own', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  const person = { kind: 'human', name: 'human' } as const;

  const read = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const create = (board: string, title = 'Agregar login') =>
    otea(
      'create',
      '--collection',
      board,
      '--title',
      title,
      '--field',
      'Qué necesitas=x',
      '--as',
      'sol',
    );
  // The person's own item, as the desk makes it.
  const own = () =>
    read((project) =>
      createItem(project, {
        collection: 'Pedidos',
        title: 'Mío',
        fields: { 'Qué necesitas': 'x' },
        actor: person,
        channel: 'ui',
      }),
    );
  // The person's Publish, as the desk does it.
  const publish = (name: string) =>
    read((project) => {
      const board = listBoardSummaries(project).find((each) => each.name === name);
      if (!board) throw new Error(`no board ${name}`);
      publishBoard(project, board.id, { moves: {}, by: person, closeRequest: true });
      return getBoardRecord(project, board.id);
    });

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    await otea('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'sol', 'luna');
  });
  afterEach(() => repo.remove());

  it('refuses an agent’s item on Requests, saying how to begin, and takes the person’s', async () => {
    const refused = await create('Pedidos');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('First agree with them how they want to work here');
    expect(refused.err).toContain('otea board draft --new');
    expect(own().state).toBeDefined();
  });

  it('lets a part be made under what the person asked there, and sends a note back to be asked on', async () => {
    const { id } = own();
    const part = await otea(
      ...['create', '--collection', 'Pedidos', '--title', 'Parte', '--parent', id],
      ...['--field', 'Qué necesitas=x', '--as', 'luna'],
    );
    expect(part.err).not.toContain('First agree with them');
    const noted = await otea(
      ...['create', '--collection', 'Pedidos', '--title', 'Nota', '--from-note', 'B-1'],
      ...['--field', 'Qué necesitas=x', '--as', 'luna'],
    );
    expect(noted.err).toContain('otea ask B-1');
  });

  it('lets the first board be drafted, handed in and published, and its first item made there', async () => {
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    const made = await otea(
      ...['board', 'draft', '--new', 'Cambios', '--why', 'Agregar login', '--template', 'todos'],
      ...['--as', 'sol', '--json'],
    );
    expect(made.code, made.err).toBe(0);
    const { item } = JSON.parse(made.out);

    // While it waits for the person, the request is kept, not filed in Requests.
    const early = await create('Pedidos');
    expect(early.err).toContain(`"Cambios" (${item}) waits for them to publish`);
    expect(early.err).toContain('tell them');
    // The assistant's text no longer says where a draft waits: the command does, when it is asked.
    // Not handed in yet it is still the agent's: no place of the person's is named.
    const drafting = await otea('board', '--as', 'sol');
    expect(drafting.out).toContain(`"Cambios" (${item}) is drafted and not published yet`);
    expect(drafting.out).not.toContain('Your turn');
    const definition = JSON.parse((await otea('board', 'draft', item, '--as', 'sol')).out);
    const handed = await otea(
      ...['board', 'draft', item, '--definition', JSON.stringify(definition), '--as', 'sol'],
    );
    expect(handed.code, handed.err).toBe(0);
    // Handed in, the Pedido is in Your turn (the rule that counts it), and the command says so.
    const index = await otea('board', '--as', 'sol');
    expect(index.out).toContain(
      `"Cambios" (${item}) waits for the person to publish it, in Your turn`,
    );
    expect(index.out).toContain('do not draft it again');

    publish('Cambios');
    // The assistant hears it at once, with the request it was drafted on.
    const woke = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1', '--json');
    expect(woke.out, woke.err).toContain('landed');
    expect(woke.out).toContain(item);
    // The text no longer carries it: what the wait returns for a first board says to make the
    // request that started it there now, and to tell the person.
    expect(woke.out).toContain('published their first board');
    expect(woke.out).toContain(`${item}: \\"Cambios\\"`);
    expect(woke.out).toContain('and tell them');

    // A change to that only board is no first board: nobody makes an item again for it.
    const change = await otea(
      ...['board', 'draft', '--change', 'Cambios', '--why', 'Un campo', '--as', 'sol', '--json'],
    );
    expect(change.code, change.err).toBe(0);
    const { item: changed } = JSON.parse(change.out);
    expect(changed).not.toBe(item);
    publish('Cambios');
    const quiet = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1', '--json');
    expect(quiet.out).not.toContain(changed);

    const first = await otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Agregar login',
      '--as',
      'sol',
    );
    expect(first.err).not.toContain('Not created: this project has no board');
    // With a board of their own, Requests is there for what fits in none.
    const loose = await create('Pedidos', 'Ordenar');
    expect(loose.code, loose.err).toBe(0);
  }, 60_000);

  // A draft the person began in Studio has no Pedido, so it waits in no list of theirs: the command
  // never says «Your turn» of it, and still says it is there, so nobody drafts the same twice.
  it('does not say a Studio draft waits in Your turn, which has no request item', async () => {
    read((project) => {
      const { id } = createBoard(project, { name: 'Mío', lang: 'es' });
      saveDraft(project, id, {
        definition: creatures(),
        baseVersion: null,
        byPerson: true,
      });
    });

    const index = await otea('board', '--as', 'sol');

    expect(index.out).toContain('is drafted and not published yet');
    expect(index.out).not.toContain('Your turn');
  });

  // The boards of a set go out in one act, its mates first: the main one was then «not the first»,
  // and nobody told the assistant.
  it('wakes the assistant when the first boards are a set, published together', async () => {
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    const made = await otea(
      ...['board', 'draft', '--new', 'Juego', '--why', 'Un juego', '--template', 'ideas'],
      ...['--as', 'sol', '--json'],
    );
    expect(made.code, made.err).toBe(0);
    const { item } = JSON.parse(made.out);
    read((project) => {
      const drafts = listBoardSummaries(project).filter((each) => !each.builtin);
      const main = drafts.find((each) => each.name === 'Juego');
      expect(drafts).toHaveLength(2);
      publishBoard(project, main?.id ?? '', {
        moves: {},
        by: person,
        closeRequest: true,
        alongside: drafts.filter((each) => each !== main).map(({ id }) => id),
      });
    });
    const woke = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1', '--json');
    expect(woke.out, woke.err).toContain('landed');
    expect(woke.out).toContain(item);
  }, 60_000);

  it('hands nothing off with a question in it, and takes the same work said as a statement', async () => {
    const { id } = own();
    expect((await otea('claim', id, '--as', 'luna')).code).toBe(0);
    const did = (text: string) => otea('update', id, '--field', `Qué hice=${text}`, '--as', 'luna');
    await did('Falta saber: ¿qué proveedor uso? ¿dónde va el botón?');
    const asked = await otea('handoff', id, '--as', 'luna');
    expect(asked.code).not.toBe(0);
    expect(asked.err).toContain(`otea ask ${id}`);

    await did('Quedó con Google, arriba a la derecha. ¿Y el resto? Quedó igual.');
    const noted = await otea('handoff', id, '--note', '¿Lo dejo así?', '--as', 'luna');
    expect(noted.err).toContain('the note ends with a question');
    const handed = await otea('handoff', id, '--as', 'luna');
    expect(handed.code, handed.err).toBe(0);
    // Nor put in the note once it is in review; a question it quotes, or an address, is none.
    const amended = await otea('handoff', id, '--note', '¿Lo dejo así?', '--as', 'luna');
    expect(amended.err).toContain('the note ends with a question');
    for (const note of ['Cambié el título «¿Seguro?»', 'Está en http://localhost:3000/?']) {
      const said = await otea('handoff', id, '--note', note, '--as', 'luna');
      expect(said.code, said.err).toBe(0);
    }
  }, 60_000);
});
