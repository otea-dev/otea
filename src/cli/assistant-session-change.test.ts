import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { listConversation } from '../app/conversation.ts';
import { openProject } from '../app/project.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  type Harness,
  oteaLine,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// The assistant role passes to a new session (a restart, a new window) and nothing in Otea can tell
// that from the same session restarting, so Talk says when it happened, in one line, and asks and
// blocks nothing. It says nothing of the first session of a project, nor of the same session
// declaring again.
describe('Talk says when the assistant role passed to a new session', () => {
  let repo: TempRepo;
  let otea: Cli;
  const harnesses: Harness[] = [];

  beforeAll(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    const made = await otea('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol');
  }, 60_000);

  afterEach(() => {
    for (const harness of harnesses.splice(0)) harness.remove();
  });

  afterAll(() => removeOnceReleased(repo.dir), 30_000);

  const start = (lines: string[]) => {
    const harness = startHarness(repo.dir, lines);
    harnesses.push(harness);
    return harness;
  };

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
  const changes = () => lookAt((project) => listConversation(project).takeovers);
  const state = () => lookAt((project) => assistantStatus(project.db)?.state);
  const finished = (harness: Harness, lines: number) =>
    until(() => harness.result(lines - 1) !== undefined, 90_000);
  const declare = oteaLine('profile', '--role', 'assistant', '--as', 'sol');

  it('stays quiet on the first session, even when it declares twice, then says it for each new one', async () => {
    // The first session of the project declares the role, and declares it again.
    const first = start([declare, declare, oteaLine('say', 'Hello', '--as', 'sol')]);
    await finished(first, 3);
    expect([0, 1, 2].map((at) => first.result(at)?.code)).toEqual([0, 0, 0]);
    expect(changes()).toEqual([]);

    // It ends; a new session declares the role: the person is told when.
    process.kill(first.child.pid as number);
    await until(() => state() === 'offline', 30_000);
    const before = Date.now();
    // (It declares twice: the same session declaring again adds nothing.)
    const second = start([declare, oteaLine('say', 'Back', '--as', 'sol'), declare]);
    await finished(second, 3);
    expect([0, 1, 2].map((at) => second.result(at)?.code)).toEqual([0, 0, 0]);
    const afterSecond = changes() ?? [];
    expect(afterSecond).toHaveLength(1);
    expect(Date.parse(afterSecond[0] ?? '')).toBeGreaterThanOrEqual(before - 1000);

    // A new session that only waits (it does not declare) takes the role too, and it is told too.
    process.kill(second.child.pid as number);
    await until(() => state() === 'offline', 30_000);
    const third = start([oteaLine('wait', '--assistant', '--as', 'sol', '--timeout', '3s')]);
    await until(() => (changes() ?? []).length === 2, 60_000);
    expect(changes()).toHaveLength(2);
    expect(third.child.pid).toBeDefined();
  }, 240_000);
});
