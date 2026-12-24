import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantName } from '../app/assistant.ts';
import { listConversation } from '../app/conversation.ts';
import { liveBoardOf } from '../app/next.ts';
import { beatProcess, processAlive } from '../app/presence.ts';
import { processStartSurely } from '../app/process-start.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { findItem, selectListenerProcesses, takeLease, updateItemState } from '../store/queries.ts';
import {
  cliAt,
  declareProfiles,
  gitBash,
  presetCollection,
  removeOnceReleased,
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
  const children: ChildProcess[] = [];
  // The sessions whose process another one holds (sessionOf), ended before their holders are.
  const held: { pid: number; holder: ChildProcess }[] = [];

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
    const ana = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
    await ana('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
    // An item that waits for the person's review, where the assistant's drop card is valid.
    await owner('board', 'add', 'Cambios', '--template', 'changes');
    await ana('create', '--collection', 'Cambios', '--title', 'Regar', '--field', 'Qué quiero=x');
    const project = openProject(repo.dir);
    try {
      const step = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!step) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        'CAM-1',
        stateOf({ step: step.id, phase: 'review' }),
        '2026-11-27T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  }, 60_000);

  afterEach(async () => {
    for (const child of children.splice(0)) {
      child.kill();
    }
    for (const { pid, holder } of held.splice(0)) {
      // While its holder runs, the id is still the session's: afterwards it may be anyone's.
      if (holder.exitCode === null && processAlive(pid)) process.kill(pid);
      holder.kill();
    }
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
  const spoken = () =>
    lookAt((project) =>
      listConversation(project).messages.map(({ author, text }) => [author, text]),
    ) ?? [];

  // The process of a session: one that lives until killed. On Windows its parent is blocked and
  // never learns of its end, so it keeps its handle on it and the system gives the id of the killed
  // session to no other process: without that, one of those a test starts next may take it, and the
  // ended session reads as running under a stranger.
  const sessionProcess = async () => {
    const lives = 'setTimeout(() => {}, 300000)';
    if (process.platform !== 'win32') {
      const child = spawn(process.execPath, ['-e', lives], { stdio: 'ignore' });
      children.push(child);
      return child.pid as number;
    }
    const holds = [
      "const { spawn } = require('node:child_process');",
      `const child = spawn(process.execPath, ['-e', '${lives}'], { stdio: 'ignore' });`,
      "require('node:fs').writeSync(1, String(child.pid));",
      'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300000);',
    ].join('\n');
    const holder = spawn(process.execPath, ['-e', holds], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const [printed] = await once(holder.stdout, 'data');
    const pid = Number(String(printed));
    held.push({ pid, holder });
    return pid;
  };

  // The harness of `agent`'s session: a process that lives until killed, noted for the agent as its
  // claim or wait leaves it (its id and when it started), with the sign of life such a session
  // gives. (A real wait forgets its harness shortly after the session ends, which would make these
  // tests depend on timing.)
  const sessionOf = async (agent: string) => {
    const pid = await sessionProcess();
    const started = processStartSurely(pid);
    if (started === undefined) throw new Error('the system gave no start time');
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare(
          'UPDATE agents SET listening_harness = :pid, listening_harness_started = :started WHERE name = :agent',
        )
        .run({ pid, agent, started });
      beatProcess(project.db, pid);
    } finally {
      project.db.close();
    }
    return pid;
  };

  // Ends the session, and lets a while pass: what a process an impostor starts afterwards began
  // later than the session's last sign of life.
  const end = async (pid: number) => {
    process.kill(pid);
    await until(() => !processAlive(pid), 15_000);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  };

  // The worker holds TASKS-1 under its own session. (The lease is written, not claimed in this
  // process: a claim here would go on acting as the worker after its session was ended.)
  const workerOnIt = async () => {
    const project = openProject(repo.dir);
    try {
      const at = new Date();
      const expiresAt = new Date(at.getTime() + 15 * 60_000).toISOString();
      if (!takeLease(project.db, 'TASKS-1', { holder: 'ana', expiresAt }, at.toISOString())) {
        throw new Error('TASKS-1 is not free');
      }
    } finally {
      project.db.close();
    }
    return sessionOf('ana');
  };
  const leaseNow = () => lookAt((project) => findItem(project.db, 'TASKS-1')?.lease?.holder);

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
    spawn(gitBash(), ['-c', `nohup bash "${posix(script)}" >/dev/null 2>&1 &`], {
      cwd: repo.dir,
      // What is asserted rests on the listing completing, not on the machine's speed.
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
      'CAM-1',
      '--note',
      'not needed',
      '--motive',
      'Ya no hace falta',
      '--option',
      'Yes',
      '--option',
      'No',
      '--as',
      'sol',
    );

  it('cannot post a card as the assistant while the assistant runs', async () => {
    await sessionOf('sol');

    const refused = await dropCard('card')();

    expect(refused.code, refused.out).toBe(7);
    expect(refused.out).toContain('runs in another session');
    expect(spoken()).toEqual([]);
  }, 180_000);

  it('cannot act on an item under a worker’s name while the worker runs', async () => {
    await workerOnIt();

    const refused = await detached('release', 'release', 'TASKS-1', '--as', 'ana')();

    expect(refused.code, refused.out).toBe(7);
    expect(refused.out).toContain('another harness');
    expect(leaseNow()).toBe('ana');
  }, 180_000);

  it('cannot act on an item under a worker’s name once the worker died', async () => {
    await end(await workerOnIt());

    const refused = await detached('release', 'release', 'TASKS-1', '--as', 'ana')();

    expect(refused.code, refused.out).toBe(7);
    expect(refused.out).toContain('has ended');
    expect(leaseNow()).toBe('ana');
  }, 180_000);

  it('is the ended assistant’s leftover, not a new session, and cannot take the role by declaring', async () => {
    const assistant = await sessionOf('sol');
    await end(assistant);

    const said = await detached('say', 'say', 'I am back', '--as', 'sol')();
    expect(said.code, said.out).toBe(7);
    expect(said.out).toContain('has ended');
    expect(spoken()).toEqual([]);

    // A declaration the table cannot tie to a live harness takes nothing, not even unbound.
    const declared = await detached('declare', 'profile', '--role', 'assistant', '--as', 'sol')();
    expect(declared.code, declared.out).toBe(7);
    expect(harnessNoted('sol')).toBe(assistant);
  }, 240_000);

  // The name proves nothing either way: a declaration under another name has no session noted for it
  // to compare with, so it must be tied to a live harness of its own, or it takes the vacant role
  // unbound and nobody can tell whose it is.
  it('cannot take the vacant role under another name from a process with no live harness', async () => {
    await end(await sessionOf('sol'));
    declareProfiles(repo.dir, 'luna');

    const declared = await detached(
      'declare-as',
      'profile',
      '--role',
      'assistant',
      '--as',
      'luna',
    )();

    expect(declared.code, declared.out).toBe(7);
    expect(declared.out).toContain('cannot be tied to a live session');
    expect(lookAt((project) => assistantName(project.db))).toBe('sol');
    expect(harnessNoted('luna')).toBeUndefined();
  }, 240_000);
});
