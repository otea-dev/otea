import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitingDraftOf } from '../app/agent-draft.ts';
import { getBoardRecord, saveDraft } from '../app/boards.ts';
import { listItems } from '../app/items.ts';
import { rememberLanguage } from '../app/language.ts';
import { withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
import { type BoardDefinition, clone } from '../core/board/model.ts';
import { boardLang } from '../core/board/templates.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

// The person says `otea projects lang es` on a project made in English: the boards that exist
// follow, and so must a board an agent is drafting (still no published version) and the title of the
// request it waits on, which Otea wrote. What the person or the agent wrote stays as it came.
describe('the language of an open board draft when the project changes language', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;

  const read = <T>(use: (project: ReturnType<typeof openProject>) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  // The Pedido and the draft waiting on it.
  const pedido = () =>
    read((project) => {
      const [item] = listItems(project);
      const board = item && waitingDraftOf(project, item.id);
      return {
        title: item?.title,
        need: Object.values(item?.fields ?? {})[0],
        draft: board?.draft?.definition,
      };
    });

  beforeEach(async () => {
    withMachine(process.env, (machine) => rememberLanguage(machine, 'en'));
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    expect((await cliAt(repo.dir)('projects', 'lang', 'en')).code).toBe(0);
  });

  afterEach(() => {
    withMachine(process.env, (machine) => rememberLanguage(machine, 'en'));
    repo.remove();
  });

  it('moves the words Otea wrote in the draft and in its request, and none of the agent', async () => {
    const made = await otea(
      'board',
      'draft',
      '--new',
      'Critters',
      '--template',
      'changes',
      '--why',
      'Swamp critters with art',
    );
    expect(made.code).toBe(0);
    const before = pedido();
    expect(before.title).toBe('Draft the board Critters');
    expect(boardLang(before.draft ?? ({} as never))).toBe('en');

    expect((await cliAt(repo.dir)('projects', 'lang', 'es')).code).toBe(0);

    const after = pedido();
    expect(after.title).toBe('Esbozar el tablero Critters');
    expect(after.draft?.name).toBe('Critters');
    expect(boardLang(after.draft ?? ({} as never))).toBe('es');
    expect(after.draft?.steps[0]?.name).toBe('Aclarar');
    expect(after.need).toBe('Swamp critters with art');
  });

  it('leaves a request title somebody wrote as it is', async () => {
    await otea('board', 'draft', '--new', 'Critters', '--why', 'Swamp critters');
    const id = read((project) => listItems(project)[0]?.id ?? '');
    expect((await otea('update', id, '--title', 'Critters, with care')).code).toBe(0);

    await cliAt(repo.dir)('projects', 'lang', 'es');

    expect(pedido().title).toBe('Critters, with care');
    expect(boardLang(pedido().draft ?? ({} as never))).toBe('es');
  });

  // What the person wrote in the draft (a step's name, its instruction) is theirs in every
  // language; what the template gave moves.
  it('leaves the words the person wrote in the draft and moves the template\u2019s', async () => {
    const made = JSON.parse(
      (
        await otea(
          'board',
          'draft',
          '--new',
          'Critters',
          '--template',
          'changes',
          '--why',
          'x',
          '--json',
        )
      ).out,
    );
    read((project) => {
      const definition = clone(
        getBoardRecord(project, made.board.id).draft?.definition as never,
      ) as BoardDefinition;
      const [first, second] = definition.steps;
      if (!first || !second) throw new Error('a board with two steps');
      first.name = 'Mi paso propio';
      first.instructions.take = 'Siempre pregunta antes de tocar el contrato';
      saveDraft(project, made.board.id, { definition, baseVersion: null, byPerson: true });
    });

    await cliAt(repo.dir)('projects', 'lang', 'es');

    const after = pedido().draft;
    expect(after?.steps[0]?.name).toBe('Mi paso propio');
    expect(after?.steps[0]?.instructions.take).toBe('Siempre pregunta antes de tocar el contrato');
    expect(after?.steps[1]?.name).toBe('Hacerlo');
  });

  // A draft open in Studio keeps the stamp it was read with: whatever writes the draft meanwhile
  // (the project changing language, an agent redrawing it) makes the editor's save fail with
  // draft_changed, which the desk answers with «reload», so nothing of what the person typed is
  // written over the newer draft, nor the newer draft over what they saved.
  it('refuses the save of an editor that opened the draft before the language changed', async () => {
    const made = JSON.parse(
      (await otea('board', 'draft', '--new', 'Critters', '--why', 'x', '--json')).out,
    );
    const opened = read((project) => getBoardRecord(project, made.board.id).draft);
    if (!opened) throw new Error('no draft');

    await cliAt(repo.dir)('projects', 'lang', 'es');

    const saved = read((project) => {
      try {
        saveDraft(project, made.board.id, {
          definition: opened.definition,
          baseVersion: null,
          draftStamp: opened.updatedAt,
          byPerson: true,
        });
        return undefined;
      } catch (error) {
        return error as { code: string; details?: { kind?: string } };
      }
    });
    expect(saved?.details?.kind).toBe('draft_changed');
    expect(boardLang(pedido().draft ?? ({} as never))).toBe('es');
  });
});
