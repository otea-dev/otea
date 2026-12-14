import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listItems } from '../app/items.ts';
import { leftAt } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { answerQuestion } from '../app/questions.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  type Harness,
  oteaLine,
  presetCollection,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// Truth audit pilot 2026-11-30: ana asked the person a question and her session crashed; the person
// tapped an answer; bea waits for work. The queue and the agents list said ana was gone and bea
// worked the board, yet `claim` refused: «waits for ana to read the person's answer». The answer
// is kept for the agent that asked only while that agent's session can read it, judged as everywhere
// else (the session ended: `leftAt`), not by a call it made some seconds before it crashed.
describe('an answered question whose asker’s session ended', () => {
  let repo: TempRepo;
  let otea: Cli;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init');
    declareProfiles(repo.dir, 'ana', 'bea');
    presetCollection(repo.dir, 'tasks');
    await otea('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    await removeOnceReleased(repo.dir);
  }, 30_000);

  const lookAt = <T>(read: (project: ReturnType<typeof openProject>) => T): T | undefined => {
    try {
      const project = openProject(repo.dir);
      try {
        return read(project);
      } finally {
        project.db.close();
      }
    } catch {
      return undefined;
    }
  };

  it('is any agent’s again: the claim the queue invites is not refused', async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('claim', 'TASKS-1', '--as', 'ana'),
      oteaLine(
        'ask',
        'TASKS-1',
        'Which one?',
        '--option',
        'This',
        '--option',
        'That',
        '--as',
        'ana',
      ),
      oteaLine('wait', '--turn', 'agent', '--unclaimed', '--as', 'ana', '--timeout', '10m'),
    ]);
    harnesses.push(harness);
    await until(
      () =>
        lookAt((project) => listItems(project).find(({ id }) => id === 'TASKS-1')?.asks) !==
        undefined,
      30_000,
    );
    // The wait notes the harness it runs under once it has read the process table; the test kills
    // that session next, so it goes on once it is noted (a loaded runner's table took longer than
    // 8 s, and CI saw the session never read as ended), and then the 8 s it always had.
    await until(
      () =>
        lookAt((project) => selectListenerProcesses(project.db).get('ana')?.harness) ===
        harness.child.pid,
      90_000,
    );
    await new Promise((resolve) => setTimeout(resolve, 8_000));

    lookAt((project) =>
      answerQuestion(project, {
        id: 'TASKS-1',
        option: 1,
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
      }),
    );
    process.kill(harness.child.pid as number);
    await until(() => lookAt((project) => leftAt(project.db, 'ana')) != null, 30_000);

    // Seconds after its last call, as the pilot had it: the session is over all the same.
    const claim = await otea('claim', 'TASKS-1', '--as', 'bea');
    expect(claim.err).not.toContain('to read the person');
    expect(claim.code).toBe(0);
  }, 120_000);
});
