import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getBoardRecord, listBoardSummaries, publishBoard, saveDraft } from '../app/boards.ts';
import { listItems } from '../app/items.ts';
import { openProject } from '../app/project.ts';
import { clone } from '../core/board/model.ts';
import { appendEvent } from '../store/queries.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

// An agent that drafted a board and got it wrong (the wrong template, the wrong words) draws it
// again under the same name with --replace. Only its own draft that nobody touched is replaced: a
// published board, another agent's draft and a draft the person edited are never overwritten.
describe('otea board draft --new --replace', () => {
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
  const named = (name: string) =>
    read((project) => listBoardSummaries(project).filter((board) => board.name === name));
  const states = () => read((project) => listItems(project).map(({ id, state }) => [id, state]));
  const draft = (...extra: string[]) =>
    otea('board', 'draft', '--new', 'Criaturas', '--why', 'Del pantano', ...extra);

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
  });

  afterEach(() => repo.remove());

  it('swaps its own untouched draft for a new one, and drops the Pedido of the old one', async () => {
    await draft();
    expect((await draft()).code).not.toBe(0);

    const again = await draft('--replace', '--template', 'todos');

    expect(again.code, again.err).toBe(0);
    expect(named('Criaturas')).toHaveLength(1);
    expect(states()).toEqual([
      ['PED-1', 'dropped'],
      ['PED-2', expect.not.stringMatching(/dropped|done/)],
    ]);
  });

  it('does nothing different when there is no draft of that name', async () => {
    const { code } = await draft('--replace');

    expect(code).toBe(0);
    expect(named('Criaturas')).toHaveLength(1);
  });

  it('keeps a draft the person edited', async () => {
    const made = JSON.parse((await draft('--json')).out);
    read((project) => {
      const record = getBoardRecord(project, made.board.id);
      const definition = clone(record.draft?.definition ?? made.board.draft.definition);
      definition.about = 'Words of the person';
      saveDraft(project, made.board.id, { definition, baseVersion: null, byPerson: true });
    });

    const again = await draft('--replace');

    expect(again.code).not.toBe(0);
    expect(again.err).toMatch(/Criaturas/);
    expect(read((project) => getBoardRecord(project, made.board.id).draft?.definition.about)).toBe(
      'Words of the person',
    );
    expect(states()).toEqual([['PED-1', expect.not.stringMatching(/dropped/)]]);
  });

  it('keeps a draft another agent made', async () => {
    await cliAt(repo.dir, { OTEA_AGENT: 'codex' })(
      'board',
      'draft',
      '--new',
      'Criaturas',
      '--why',
      'Otro',
    );

    const again = await draft('--replace');

    expect(again.code).not.toBe(0);
    expect(states()).toEqual([['PED-1', expect.not.stringMatching(/dropped/)]]);
  });

  // What somebody else did on the Pedido of the draft: the person's note or send-back, another
  // agent's file. The rule reads the Pedido's own history, so the events are written as the app does.
  const someoneActs = (kind: 'human' | 'agent', name: string, type: string) =>
    read((project) =>
      appendEvent(project.db, {
        itemId: 'PED-1',
        type,
        actor: { kind, name },
        at: '2026-12-12T10:00:00.000Z',
        data: {},
      }),
    );

  it.each([
    ['the person commented on its Pedido', 'human', 'fede', 'note_left', /person|fede/i],
    ['the person sent it back', 'human', 'fede', 'transitioned', /person|fede/i],
    ['another agent wrote on it', 'agent', 'codex', 'evidence_added', /codex/],
  ] as const)('keeps a draft when %s', async (_, kind, name, type, said) => {
    await draft();
    someoneActs(kind, name, type);

    const again = await draft('--replace');

    expect(again.code).not.toBe(0);
    expect(again.err).toMatch(said);
    expect(states()).toEqual([['PED-1', expect.not.stringMatching(/dropped/)]]);
  });

  // A draft open in Studio when the agent redraws it: the old board is gone, so the editor's save
  // is refused (the desk says it is not there) and writes nothing over the new draft.
  it('leaves the editor of the replaced draft nothing to save into', async () => {
    const first = JSON.parse((await draft('--json')).out);
    const opened = read((project) => getBoardRecord(project, first.board.id).draft);
    if (!opened) throw new Error('no draft');

    await draft('--replace');

    const saved = read((project) => {
      try {
        saveDraft(project, first.board.id, {
          definition: opened.definition,
          baseVersion: null,
          draftStamp: opened.updatedAt,
          byPerson: true,
        });
        return 'saved';
      } catch (error) {
        return (error as { code: string }).code;
      }
    });
    expect(saved).toBe('not_found');
    expect(named('Criaturas')).toHaveLength(1);
  });

  it('never replaces a published board', async () => {
    const made = JSON.parse((await draft('--json')).out);
    read((project) =>
      publishBoard(project, made.board.id, { moves: {}, by: { kind: 'human', name: 'human' } }),
    );

    const again = await draft('--replace');

    expect(again.code).not.toBe(0);
    expect(named('Criaturas')).toHaveLength(1);
    expect(named('Criaturas')[0]?.liveVersion).toBe(1);
  });
});
