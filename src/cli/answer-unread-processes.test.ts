import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANSWER_GRACE_MS } from '../app/answer-unread.ts';
import { getItem } from '../app/items.ts';
import { openProject } from '../app/project.ts';
import { answerQuestion } from '../app/questions.ts';
import { findWatch, saveWatch } from '../store/answer-watch.ts';
import { selectEvents } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

const LOOKER = fileURLToPath(new URL('../app/answer-unread-looker.ts', import.meta.url));
const you = { kind: 'human' as const, name: 'human' };

// What the real command line does with the answer to a question: a wait that returns it records
// that it was delivered, and an assistant no proof comes from asks nothing on an item another holds;
// and two processes that look at an unread answer at the same moment free the item once.
describe('an answer nobody read, with real processes', () => {
  let repo: TempRepo;
  let otea: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init');
    declareProfiles(repo.dir, 'ana', 'bea');
    presetCollection(repo.dir, 'tasks');
    await otea('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
    await otea('claim', 'TASKS-1', '--as', 'ana');
    await otea(
      'ask',
      'TASKS-1',
      'Which one?',
      '--option',
      'This',
      '--option',
      'That',
      '--as',
      'ana',
    );
  }, 60_000);

  afterEach(async () => {
    await removeOnceReleased(repo.dir);
  }, 30_000);

  const withProject = <T>(read: (project: ReturnType<typeof openProject>) => T): T => {
    const project = openProject(repo.dir);
    try {
      return read(project);
    } finally {
      project.db.close();
    }
  };

  const answer = () =>
    withProject((project) =>
      answerQuestion(project, { id: 'TASKS-1', option: 1, actor: you, channel: 'ui' }),
    );

  it('a wait that returns the answer records that it was delivered, on the command line', async () => {
    answer();
    expect(withProject((project) => findWatch(project.db, 'TASKS-1', 1)?.deliveredAt)).toBeNull();

    const waited = await otea('wait', '--turn', 'agent', '--timeout', '5s', '--as', 'ana');

    expect(waited.out).toContain('the person answered your question');
    const watch = withProject((project) => findWatch(project.db, 'TASKS-1', 1));
    expect(watch?.deliveredAt).toMatch(/^\d{4}-/);
    expect(watch?.asker).toBe('ana');
  }, 60_000);

  it('a command of the assistant that no session proves asks nothing on an item another agent holds', async () => {
    declareProfiles(repo.dir, 'sol');
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    await otea('claim', 'TASKS-1', '--as', 'ana');
    const refused = await otea('ask', 'TASKS-1', 'Another?', '--as', 'sol');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('held');
    expect(withProject((project) => getItem(project, 'TASKS-1').lease?.holder)).toBe('ana');
  }, 60_000);

  it('two processes that look at the same unread answer at once leave one event, and one freed lease', async () => {
    answer();
    // The look is due: the minute is all but counted, and the next look to see it finishes it.
    withProject((project) => {
      const watch = findWatch(project.db, 'TASKS-1', 1);
      if (!watch) throw new Error('no watch was made with the answer');
      saveWatch(project.db, {
        ...watch,
        observedMs: ANSWER_GRACE_MS - 1000,
        lookedAt: new Date().toISOString(),
      });
    });
    const startAt = Date.now() + 4000;
    const runs = [0, 1].map(
      () =>
        new Promise<number>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ['--disable-warning=ExperimentalWarning', LOOKER, repo.dir, String(startAt)],
            { stdio: 'ignore' },
          );
          child.on('error', reject);
          child.on('close', (code) => resolve(code ?? -1));
        }),
    );

    expect(await Promise.all(runs)).toEqual([0, 0]);

    const freed = withProject((project) =>
      selectEvents(project.db, 'TASKS-1').filter(({ data }) => data.cause === 'answer_unread'),
    );
    expect(freed).toHaveLength(1);
    expect(withProject((project) => getItem(project, 'TASKS-1').lease)).toBeNull();
  }, 60_000);
});
