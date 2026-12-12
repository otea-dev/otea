import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitingDraftOf } from '../app/agent-draft.ts';
import { listItems } from '../app/items.ts';
import { rememberLanguage } from '../app/language.ts';
import { withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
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
});
