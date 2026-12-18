import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { postPersonMessage, sayAsAssistant } from '../app/conversation.ts';
import { databasePath, openProject } from '../app/project.ts';
import { type Cli, cliAt, seedOnce, tempGitRepo } from './testing.ts';

const createChange = (otea: Cli, title: string, wanted: string) =>
  otea('create', '--collection', 'Cambios', '--title', title, '--field', `Qué quiero=${wanted}`);

const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

// otea search: what an agent runs before it asks the person about something said or decided before.
// The conversation is the person's with the project's assistant: only the assistant reads it.
describe('otea search', () => {
  const { fresh } = seedOnce(async (otea, dir) => {
    const board = await cliAt(dir)('board', 'add', 'Cambios', '--template', 'changes');
    const made = await createChange(otea, 'Paginar el listado', 'Que no salte filas');
    if (board.code !== 0 || made.code !== 0) throw new Error(board.err + made.err);
  });

  const talk = (dir: string) => {
    const project = openProject(dir);
    try {
      declareAssistant(project.db, 'sol');
      const asked = postPersonMessage(project, { text: '¿Por qué el lease dura 15 minutos?' });
      sayAsAssistant(project, {
        agent: 'sol',
        text: 'Cubre un build largo.',
        replyTo: asked.message.id,
        kind: 'consultation',
      });
      return asked.message.id;
    } finally {
      project.db.close();
    }
  };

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

  it('reads the conversation for the assistant, folding accents, and names how to read the turn', async () => {
    const { repo } = fresh();
    const turn = talk(repo.dir);
    const assistant = cliAt(repo.dir, { OTEA_AGENT: 'sol' });

    const found = await assistant('search', 'build largo');
    const folded = await assistant('search', 'por que el lease');

    expect(found.code).toBe(0);
    expect(found.out).toContain('Conversation with the assistant');
    expect(found.out).toContain('Cubre un build largo.');
    expect(found.out).toContain(`otea conversation --since ${turn - 1}`);
    expect(found.out).not.toContain('was not searched');
    expect(folded.out).toContain('¿Por qué el lease dura 15 minutos?');
  });

  // The conversation is the person's: `otea conversation` refuses any agent but the assistant, and
  // search must not be the way round it.
  it('never gives the conversation to an agent that is not the assistant, nor to no name at all', async () => {
    const { repo, otea } = fresh();
    talk(repo.dir);

    for (const asker of [otea, cliAt(repo.dir)]) {
      const found = await asker('search', 'build largo');
      expect(found.code).toBe(0);
      expect(found.out).not.toContain('Cubre un build largo.');
      expect(found.out).toContain('The conversation with the assistant was not searched');
    }
    const json = JSON.parse((await otea('search', 'build largo', '--json')).out) as {
      turns: unknown[];
      conversation: boolean;
    };
    expect(json).toMatchObject({ turns: [], conversation: false });
    // The same agent is refused the conversation itself.
    expect((await otea('conversation')).code).not.toBe(0);
  });

  it('says nothing was found, and refuses an empty search', async () => {
    const { otea } = fresh();

    expect((await otea('search', 'zzzzzz')).out).toContain('Nothing found for "zzzzzz".');
    const empty = await otea('search', '   ');
    expect(empty.code).not.toBe(0);
    expect(empty.err).toContain('words');
  });

  // Asked in ventas-etl about geo-api, then looked for from geo-api: «no hay nada».
  it('looks in the other projects of this computer with --all-projects, and opens a hit from there', async () => {
    const geo = tempGitRepo();
    const ventas = tempGitRepo();
    try {
      // Two projects, two agents: the name `claude` is at work in the suite's other projects.
      const inGeo = cliAt(geo.dir, { OTEA_AGENT: 'geo-claude' });
      const inVentas = cliAt(ventas.dir, { OTEA_AGENT: 'ventas-claude' });
      await inGeo('init');
      await inVentas('init');
      await cliAt(ventas.dir)('board', 'add', 'Cambios', '--template', 'changes');
      // Both projects hold an item of the same id, so the hit must open the right one.
      await cliAt(geo.dir)('board', 'add', 'Cambios', '--template', 'changes');
      expect((await createChange(inGeo, 'Otra cosa en geo', 'x')).err).toBe('');
      const made = await createChange(
        inVentas,
        'Paginación de geo-api con cursor',
        'Cursor desde v2',
      );
      expect(made.err).toBe('');

      expect((await inGeo('search', 'cursor')).out).toContain('Nothing found for "cursor"');
      const everywhere = await inGeo('search', 'cursor', '--all-projects');

      expect(everywhere.code).toBe(0);
      expect(everywhere.out).toContain('Paginación de geo-api con cursor');
      expect(everywhere.out).toContain("The other projects' conversations are never searched");
      // The command it prints is the one that opens the hit, from that project's folder.
      const open = /cd "([^"]+)" && otea show (\S+)/.exec(everywhere.out);
      expect(open).not.toBeNull();
      const shown = await cliAt(open?.[1] ?? '', { OTEA_AGENT: 'geo-claude' })(
        'show',
        open?.[2] ?? '',
        '--json',
      );
      expect(shown.code).toBe(0);
      expect(JSON.parse(shown.out)).toMatchObject({ title: 'Paginación de geo-api con cursor' });
    } finally {
      geo.remove();
      ventas.remove();
    }
  }, 90_000);

  // Reading another project must not open it as a project (that migrates it, syncs its boards,
  // forgets a local one whose folder is gone): a project that cannot be read is said, and left alone.
  it('says the project it cannot read, and writes nothing to the others', async () => {
    const here = tempGitRepo();
    const fine = tempGitRepo();
    const newer = tempGitRepo();
    const gone = tempGitRepo();
    try {
      for (const repo of [here, fine, newer, gone]) await cliAt(repo.dir)('init');
      await cliAt(fine.dir)('board', 'add', 'Cambios', '--template', 'changes');
      await createChange(
        cliAt(fine.dir, { OTEA_AGENT: 'fine-claude' }),
        'Cursor en el listado',
        'Cursor',
      );
      const dataOf = (dir: string) => {
        const project = openProject(dir);
        const { dataDir } = project;
        project.db.close();
        return dataDir;
      };
      const newerDb = databasePath(dataOf(newer.dir));
      const fineDb = databasePath(dataOf(fine.dir));
      const goneData = dataOf(gone.dir);
      // A database made by a newer Otea, and one whose data folder is gone.
      const raw = new DatabaseSync(newerDb);
      raw.exec('PRAGMA user_version = 999');
      raw.close();
      rmSync(goneData, { recursive: true, force: true, maxRetries: 10 });
      const before = [newerDb, fineDb].map(hash);
      const listBefore = (await cliAt(here.dir)('projects', 'list', '--json')).out;

      const found = await cliAt(here.dir, { OTEA_AGENT: 'here-claude' })(
        'search',
        'cursor',
        '--all-projects',
      );

      expect(found.code).toBe(0);
      expect(found.out).toContain('Cursor en el listado');
      expect(found.out).toContain('Not searched');
      expect(found.out).toMatch(/newer Otea/);
      expect(found.out).toMatch(/missing/);
      expect([newerDb, fineDb].map(hash)).toEqual(before);
      // Nothing was forgotten, relinked or migrated: the registry reads as it did.
      expect((await cliAt(here.dir)('projects', 'list', '--json')).out).toBe(listBefore);
      const reread = new DatabaseSync(newerDb, { readOnly: true });
      expect(reread.prepare('PRAGMA user_version').get()).toEqual({ user_version: 999 });
      reread.close();
    } finally {
      for (const repo of [here, fine, newer, gone]) repo.remove();
    }
  }, 120_000);
});
