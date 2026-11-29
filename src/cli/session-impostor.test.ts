import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { listConversation } from '../app/conversation.ts';
import { listItems } from '../app/items.ts';
import { processAlive } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import {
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

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// A review found that a process detached from its launcher (`bash -c 'nohup bash -c "otea say ..."
// &'`: the outer shell ends, and on Windows the inner one keeps its id as the parent) was taken for
// the assistant's own session, and a worker's after it died: it could post a card the person's tap
// performs, or act on an item under a worker's name. A process whose parent is gone is unproven: it
// proves nothing for a name while that session runs, and it is the ended session's leftover once it
// is gone. Only a session of its own, whose chain stands below a live harness, may take the role,
// and only by declaring it. These run real processes.
describe('a process whose launcher ended is no session of the name it speaks as', () => {
  let repo: TempRepo;
  let scratch: string;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    scratch = mkdtempSync(join(tmpdir(), 'otea-impostor-'));
    const owner = cliAt(repo.dir);
    const made = await owner('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol', 'ana');
    presetCollection(repo.dir, 'tasks');
    const declared = await owner('profile', '--role', 'assistant', '--as', 'sol');
    if (declared.code !== 0) throw new Error(declared.err);
    await cliAt(repo.dir, { OTEA_AGENT: 'ana' })(
      'create',
      '--collection',
      'tasks',
      '--title',
      'First',
      '--description',
      'D',
    );
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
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
  const harnessNoted = (agent: string) =>
    lookAt((project) => selectListenerProcesses(project.db).get(agent)?.harness);
  const assistantState = () => lookAt((project) => assistantStatus(project.db)?.state);
  const holderNow = () =>
    lookAt((project) => listItems(project).find(({ id }) => id === 'TASKS-1')?.lease?.holder);
  const spoken = () =>
    lookAt((project) =>
      listConversation(project).messages.map(({ author, text }) => [author, text]),
    ) ?? [];

  // The assistant's session, listening, as a real one is; returns once Otea noted its harness.
  const assistantSession = async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('wait', '--assistant', '--as', 'sol', '--timeout', '10m'),
    ]);
    harnesses.push(harness);
    await until(() => assistantState() === 'listening', 30_000);
    await until(() => harnessNoted('sol') === harness.child.pid, 30_000);
    return harness;
  };

  // A worker's session holding TASKS-1, waiting for more.
  const workerSession = async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('claim', 'TASKS-1', '--as', 'ana'),
      oteaLine('wait', '--turn', 'agent', '--unclaimed', '--as', 'ana', '--timeout', '10m'),
    ]);
    harnesses.push(harness);
    await until(() => holderNow() === 'ana', 30_000);
    await until(() => harnessNoted('ana') === harness.child.pid, 60_000);
    return harness;
  };

  const kill = async (harness: Harness, gone: () => boolean) => {
    process.kill(harness.child.pid as number);
    await until(() => !processAlive(harness.child.pid as number), 15_000);
    await until(gone, 30_000);
    // Past the ended session's last sign of life, as a process an impostor starts later is.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  };

  // `bash -c 'nohup bash script &'`: the outer shell ends at once, so the process that runs the
  // command has a parent that is gone (Windows keeps its id; elsewhere the system adopts it).
  const posix = (path: string) => path.replaceAll('\\', '/');
  const detached = (name: string, ...words: string[]) => {
    const out = join(scratch, `${name}.out`);
    const code = join(scratch, `${name}.code`);
    const script = join(scratch, `${name}.sh`);
    const line = [process.execPath, '--disable-warning=ExperimentalWarning', MAIN, ...words]
      .map((word) => `"${posix(word)}"`)
      .join(' ');
    writeFileSync(
      script,
      `${line} > "${posix(out)}" 2>&1\necho $? > "${posix(code)}.part"\nmv "${posix(code)}.part" "${posix(code)}"\n`,
    );
    spawn('bash', ['-c', `nohup bash "${posix(script)}" >/dev/null 2>&1 &`], {
      cwd: repo.dir,
      // A listing slower than the guard waits reads as unverified and lets the command through.
      env: { ...process.env, OTEA_SESSION_READ_MS: '60000' },
      stdio: 'ignore',
    });
    return async () => {
      await until(() => existsSync(code), 120_000);
      return { code: Number(readFileSync(code, 'utf8').trim()), out: readFileSync(out, 'utf8') };
    };
  };

  const dropCard = (name: string) =>
    detached(
      name,
      'say',
      'Drop it?',
      '--drop',
      'TASKS-1',
      '--note',
      'not needed',
      '--option',
      'Yes',
      '--option',
      'No',
      '--as',
      'sol',
    );

  it('cannot post a card as the assistant while the assistant runs', async () => {
    await assistantSession();

    const refused = await dropCard('card')();

    expect(refused.code, refused.out).toBe(7);
    expect(refused.out).toContain('runs in another session');
    expect(spoken()).toEqual([]);
  }, 180_000);

  it('cannot act on an item under a worker’s name once the worker died', async () => {
    const worker = await workerSession();
    await kill(worker, () => !processAlive(worker.child.pid as number));

    const refused = await detached('release', 'release', 'TASKS-1', '--as', 'ana')();

    expect(refused.code, refused.out).toBe(7);
    expect(refused.out).toContain('has ended');
    expect(holderNow()).toBe('ana');
  }, 180_000);

  it('is the ended assistant’s leftover, not a new session, and cannot take the role by declaring', async () => {
    const assistant = await assistantSession();
    await kill(assistant, () => assistantState() === 'offline');

    const said = await detached('say', 'say', 'I am back', '--as', 'sol')();
    expect(said.code, said.out).toBe(7);
    expect(said.out).toContain('has ended');
    expect(spoken()).toEqual([]);

    // A declaration the table cannot tie to a live harness takes nothing, not even unbound.
    const declared = await detached('declare', 'profile', '--role', 'assistant', '--as', 'sol')();
    expect(declared.code, declared.out).toBe(7);
    expect(harnessNoted('sol')).toBe(assistant.child.pid);
    expect(assistantState()).toBe('offline');
  }, 240_000);
});
