import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem, moveItem } from '../app/items.ts';
import {
  type DueOptions,
  holdForLanding,
  type LandOptions,
  landByOtea,
  landDueLater,
  landingOf,
  landingsDue,
} from '../app/landing.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject, type Project } from '../app/project.ts';
import { tidyIdle } from '../app/tidy.ts';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { DONE } from '../core/board/model.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { selectEvents } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  SEED_TIMEOUT_MS,
  type SeededRepo,
  seededLocalRepo,
} from './testing.ts';

// What the tests of Otea's landing share: a repository with a project and a Changes board, a bare
// remote, an agent that hands in a change made in its copy, the person's approval (through the
// desk's route, or only the hold the approval takes, so a test decides who lands), and `otea land` as
// a real process that a test can kill.
//
// A world is made once for a file and each test starts from a copy of it: the repository, the remote,
// the Otea home and the scratch folder stand at the same paths in every test, so what was made
// (an item handed in, with its copy) can be kept as it is and put back instead of made again. An agent's
// handoff costs more than the rest of a test together (dozens of git processes), and these tests hand in
// the same few changes over and over.
export const person = { kind: 'human' as const, name: 'human' };

const LAND_CHILD = fileURLToPath(new URL('./land-child.ts', import.meta.url));

// A check that writes the commit it ran on to a log, and waits (to be killed) while a file exists.
const CHECK = `import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [log, hang] = process.argv.slice(2);
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
appendFileSync(log, head + '\\n');
if (hang && existsSync(hang)) {
  writeFileSync(hang + '.in', head);
  setTimeout(() => {}, 120000);
}
`;

export type Landed = { code: number; out: string; err: string };

export type LandChild = { pid: number; done: Promise<Landed>; kill: () => void };

export const gitAt =
  (dir: string) =>
  (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: dir,
      stdio: 'pipe',
      encoding: 'utf8',
      windowsHide: true,
    }).trim();

export const wait = (ms: number) => new Promise((resume) => setTimeout(resume, ms));

export async function until(ready: () => boolean, ms = 30_000): Promise<boolean> {
  const stop = Date.now() + ms;
  while (Date.now() < stop && !ready()) await wait(50);
  return ready();
}

// Everything `pid` started, and what those did, as the system lists it now.
function descendants(pid: number): number[] {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], {
    encoding: 'utf8',
    windowsHide: true,
  })
    .trim()
    .split('\n')
    .map((row) => row.trim().split(/\s+/).map(Number));
  const found = [pid];
  for (const parent of found)
    for (const [child, of] of rows) if (of === parent && child !== undefined) found.push(child);
  return found.slice(1);
}

// Ends a process and everything it started (a hook, a check, git). Elsewhere than Windows git is the
// leader of a group of its own (app/run-tree.ts), which a signal to the process's group does not
// reach: left alive, a merge stopped in its hook woke two minutes later in the folders of a later
// case and left its MERGE_HEAD there. So its descendants are listed before it ends, and ended too.
export function killTree(pid: number): void {
  // 0 is this process's own group, and what a child that never started would be asked to end: under 0
  // the system lists everything.
  if (!(pid > 1)) return;
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    else {
      const under = descendants(pid);
      process.kill(-pid, 'SIGKILL');
      for (const each of under) {
        for (const target of [-each, each]) {
          try {
            process.kill(target, 'SIGKILL');
          } catch {
            // Ended with its group already, or leads none.
          }
        }
      }
    }
  } catch {
    // Already gone.
  }
}

// A run that was cut (killed, timed out) cannot clean after itself: the next one removes the worlds
// of the processes that are gone. A world's folder is named for the process that made it.
const PREFIX = 'otea-land-';

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const clear = (dir: string): void => rmSync(dir, { recursive: true, force: true, maxRetries: 10 });

function sweepStale(): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      const made = new RegExp(`^${PREFIX}(\\d+)-`).exec(name);
      if (made === null || Number(made[1]) === process.pid || alive(Number(made[1]))) continue;
      try {
        clear(join(tmpdir(), name));
      } catch {
        // Held by something still running: the next run finds it again.
      }
    }
  } catch {
    // No temporary folder to read: nothing to sweep.
  }
}

// The four places a test works in, kept apart from what the world keeps for itself.
const SPOTS = ['repo', 'remote', 'home', 'scratch'] as const;

export type World = ReturnType<typeof landWorld>;

// The worlds of a test file: one for each way of setting the remote up, made once and shared by every
// describe that asks for it, and taken away when the file ends, however it ends (a cut run leaves the
// next one to sweep it: `sweepStale`).
type Shared = {
  root: string;
  ready: Promise<void>;
  // What was made once and is put back: where it is kept, and what making it answered.
  snaps: Map<string, { dir: string; value: unknown }>;
};
const worlds = new Map<string, Shared>();
let seeding: Promise<SeededRepo> | undefined;
const cleaners: Array<() => void> = [];
afterAll(() => {
  for (const clean of cleaners.splice(0)) {
    try {
      clean();
    } catch {
      // Held by something still running: the next run sweeps it.
    }
  }
  worlds.clear();
  seeding = undefined;
});

// The repository every world starts from: made once for the file, copied into each.
function seedOnce(): Promise<SeededRepo> {
  if (seeding === undefined) {
    seeding = seededLocalRepo(async (dir) => {
      const owner = cliAt(dir);
      await owner('init', '--local', '--template', 'none');
      expect((await owner('board', 'add', 'Cambios', '--template', 'changes')).code).toBe(0);
      declareProfiles(dir, 'quill');
      writeFileSync(join(dir, 'shared.txt'), 'one\n');
      writeFileSync(join(dir, 'other.txt'), 'other\n');
      writeFileSync(join(dir, 'check.mjs'), CHECK);
      writeFileSync(join(dir, '.gitignore'), '.otea/\nnode_modules\n');
      gitAt(dir)('add', '-A');
      gitAt(dir)('commit', '-q', '-m', 'first');
      gitAt(dir)('branch', '-M', 'main');
    });
    void seeding.then((made) => cleaners.push(() => made.remove()));
  }
  return seeding;
}

type WorldOptions = { remote?: string; tracked?: boolean; noRemote?: boolean };

function sharedWorld(options: WorldOptions): Shared {
  const key = JSON.stringify([
    options.remote ?? 'origin',
    options.tracked ?? true,
    !!options.noRemote,
  ]);
  const known = worlds.get(key);
  if (known !== undefined) return known;
  sweepStale();
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`)));
  cleaners.push(() => clear(root));
  const shared: Shared = { root, ready: Promise.resolve(), snaps: new Map() };
  worlds.set(key, shared);
  shared.ready = (async () => {
    const seeded = await seedOnce();
    const place = (name: string): string => join(root, name);
    const fresh = seeded.fresh();
    cpSync(fresh.dir, place('repo'), { recursive: true });
    fresh.remove();
    // The repository has an identity of its own, as a CI runner's lacks one: what Otea commits in a copy
    // is signed with it (the person's), never with the machine's.
    gitAt(place('repo'))('config', 'user.name', 't');
    gitAt(place('repo'))('config', 'user.email', 't@t');
    mkdirSync(place('home'), { recursive: true });
    mkdirSync(place('scratch'), { recursive: true });
    if (!options.noRemote) {
      const name = options.remote ?? 'origin';
      mkdirSync(place('remote'), { recursive: true });
      execFileSync('git', ['init', '--bare', '-q', '-b', 'main', place('remote')], {
        stdio: 'ignore',
        windowsHide: true,
      });
      gitAt(place('repo'))('remote', 'add', name, place('remote'));
      gitAt(place('repo'))(
        'push',
        '-q',
        ...(options.tracked === false ? [] : ['-u']),
        name,
        'main',
      );
      if (options.tracked === false) gitAt(place('repo'))('fetch', '-q', name);
    }
    // The project was made before the repository had a commit, so Otea knows no repository yet: the
    // person says which this is, once, as the refusal of a landing tells them to.
    const known = await cliAt(place('repo'), { OTEA_HOME: place('home') })(
      'repos',
      'add',
      '--name',
      'app',
    );
    expect(known.code, `${known.out}${known.err}`).toBe(0);
    mkdirSync(place('.base'), { recursive: true });
    for (const spot of SPOTS)
      if (existsSync(place(spot)))
        cpSync(place(spot), join(place('.base'), spot), { recursive: true });
  })();
  return shared;
}

export function landWorld(options: WorldOptions = {}) {
  const remoteName = options.remote ?? 'origin';
  let shared: Shared = { root: '', ready: Promise.resolve(), snaps: new Map() };
  let otea: Cli;
  let scratched = 0;
  // What this test did to the world so far: what was made once is put back from where it was made only
  // when the test got to the same state by the same steps.
  let chain: string[] = [];
  const children = new Set<LandChild>();

  const at = (name: string): string => join(shared.root, name);
  const repoDir = (): string => at('repo');
  const remoteDir = (): string => at('remote');
  const homeDir = (): string => at('home');
  const track = (label: string) => void chain.push(label);

  const snapshot = (to: string) => {
    mkdirSync(to, { recursive: true });
    for (const spot of SPOTS)
      if (existsSync(at(spot))) cpSync(at(spot), join(to, spot), { recursive: true });
  };
  const restore = (from: string) => {
    for (const spot of SPOTS) {
      clear(at(spot));
      if (existsSync(join(from, spot))) cpSync(join(from, spot), at(spot), { recursive: true });
      else mkdirSync(at(spot), { recursive: true });
    }
  };

  beforeAll(async () => {
    shared = sharedWorld(options);
    await shared.ready;
  }, SEED_TIMEOUT_MS);

  beforeEach(async () => {
    // What the last test's closing was still taking away (the copy of its item, in the background) is
    // done before the world is put back: the same paths are used again.
    await tidyIdle();
    restore(at('.base'));
    chain = [];
    scratched = 0;
    otea = cliAt(repoDir(), { OTEA_AGENT: 'quill', OTEA_HOME: homeDir() });
  });

  // Whatever a test left running (a landing it did not wait for) ends with it.
  afterEach(async () => {
    for (const child of children) child.kill();
    children.clear();
    await tidyIdle();
  });

  const open = <T>(use: (p: Project) => T): T => {
    const project = openProject(repoDir());
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  // What a test did to the world by hand, which a handoff put back from where it was made must not
  // forget: the repository's commits, its hooks, the remote's refs and hooks, and what stands in
  // the working folder.
  const fingerprint = (): string => {
    const hash = createHash('sha1');
    const say = (...args: string[]) => {
      try {
        hash.update(gitAt(repoDir())(...args));
      } catch {
        hash.update('?');
      }
    };
    say('rev-parse', 'HEAD');
    say('status', '--porcelain');
    for (const dir of [join(repoDir(), '.git', 'hooks'), join(remoteDir(), 'hooks'), remoteDir()])
      if (existsSync(dir))
        for (const name of readdirSync(dir).sort()) {
          if (name.endsWith('.sample')) continue;
          hash.update(name);
          try {
            hash.update(readFileSync(join(dir, name)));
          } catch {
            // A folder, not a hook.
          }
        }
    if (existsSync(remoteDir())) {
      try {
        hash.update(gitAt(remoteDir())('for-each-ref'));
      } catch {
        hash.update('?');
      }
    }
    return hash.digest('hex');
  };

  const w = {
    get repo() {
      return {
        dir: repoDir(),
        write: (path: string, content: string) => {
          const target = join(repoDir(), path);
          mkdirSync(join(target, '..'), { recursive: true });
          writeFileSync(target, content);
        },
        remove: () => undefined,
      };
    },
    get remote() {
      return remoteDir();
    },
    get home() {
      return homeDir();
    },
    get otea() {
      return otea;
    },
    remoteName,
    git: (...args: string[]) => {
      track(`git:${args.join(' ')}`);
      return gitAt(repoDir())(...args);
    },
    onRemote: (...args: string[]) => {
      track(`onRemote:${args.join(' ')}`);
      return gitAt(remoteDir())(...args);
    },
    env: () => ({ ...process.env, OTEA_HOME: homeDir() }),
    treeOf: (id: string) => join(repoDir(), '.otea', 'worktrees', id),
    asAgent: (id: string): Cli =>
      cliAt(w.treeOf(id), { OTEA_AGENT: 'quill', OTEA_HOME: homeDir() }),
    remoteMain: () => gitAt(remoteDir())('rev-parse', 'refs/heads/main'),
    // A folder of this test's own, at the same path whenever the test makes the same things in the same
    // order (so what it holds can be put back with the rest of the world).
    scratch: (): string => {
      const dir = join(at('scratch'), String(scratched++));
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    project: <T>(use: (p: Project) => T): T => {
      track(`project:${use}`);
      return open(use);
    },
    done: (id: string): boolean =>
      open((p) => {
        const position = positionOf(getItem(p, id).state);
        return isClosed(position) && position.closed === DONE;
      }),
    // How many times the item went to Done, and by whom.
    closings: (id: string) =>
      open((p) =>
        selectEvents(p.db, id)
          .filter(({ type, data }) => type === 'transitioned' && String(data.to) === DONE)
          .map(({ actor }) => actor),
      ),
    view: (id: string) => open((p) => landingOf(p, id)),
    // Another person pushes to the remote's main.
    moveRemote: (files: Record<string, string>): string => {
      track(`moveRemote:${JSON.stringify(files)}`);
      const other = w.scratch();
      const there = join(other, 'c');
      gitAt(other)('clone', '-q', remoteDir(), there);
      for (const [file, text] of Object.entries(files)) writeFileSync(join(there, file), text);
      gitAt(there)('add', '-A');
      gitAt(there)('commit', '-q', '-m', 'elsewhere');
      gitAt(there)('push', '-q', 'origin', 'main');
      return gitAt(remoteDir())('rev-parse', 'refs/heads/main');
    },
    // The accepted check: it writes the commit it ran on to `log`, and waits while `hang` exists.
    withChecks: (): { log: string; hang: string; ran: () => string[] } => {
      track('withChecks');
      const dir = w.scratch();
      const log = join(dir, 'ran.log').replace(/\\/g, '/');
      const hang = join(dir, 'hang').replace(/\\/g, '/');
      open(
        (p) =>
          void setChecks(
            p,
            '*',
            { checks: [{ name: 'tests', run: `node check.mjs "${log}" "${hang}"` }] },
            person,
          ),
      );
      return {
        log,
        hang,
        ran: () =>
          existsSync(log)
            ? readFileSync(log, 'utf8')
                .split('\n')
                .filter((line) => line !== '')
            : [],
      };
    },

    // What a test makes that is slow to make and the same every time (an item handed in, a main that
    // moved): made the first time the file asks for it and put back from where it was made every time
    // after, when the test stands where it stood (the same steps before it, the same repository, hooks and
    // remote). `make` answers something plain (JSON), which is what a later call gets too.
    once: async <T>(label: string, make: () => Promise<T> | T): Promise<T> => {
      const key = createHash('sha1')
        .update(chain.join('\n'))
        .update('\0')
        .update(label)
        .update(fingerprint())
        .digest('hex');
      const kept = shared.snaps.get(key);
      if (kept !== undefined) {
        restore(kept.dir);
        track(label);
        return kept.value as T;
      }
      // The steps `make` takes are one step of the chain here, the same whether it ran or was put back.
      const before = chain.slice();
      const value = await make();
      chain = [...before];
      const dir = at(join('.snaps', String(shared.snaps.size)));
      snapshot(dir);
      shared.snaps.set(key, { dir, value });
      track(label);
      return value;
    },

    // An item handed in with `change` made in its copy and waiting for the person's review.
    handedIn: (
      n: number,
      title: string,
      change: Record<string, string>,
      {
        mode = options.noRemote ? 'local' : 'push',
        why = 'nothing needed changing',
      }: { mode?: 'push' | 'manual' | 'local' | 'nothing'; why?: string } = {},
    ): Promise<string> =>
      w.once(`handedIn:${JSON.stringify([n, title, change, mode, why])}`, () =>
        handIn(n, title, change, mode, why),
      ),

    landStep: (p: Project) => {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
      return land;
    },

    // The person's approval without anyone landing: the item is at its land step and Otea holds it,
    // as the desk's route leaves it just before the server lands.
    approveHeld: (id: string): void => {
      track(`approveHeld:${id}`);
      open((p) => {
        moveItem(p, {
          id,
          to: w.landStep(p).id,
          actor: person,
          channel: 'ui',
          within: () => void holdForLanding(p, id),
        });
      });
    },

    // The person's yes through the desk's route; the server lands after its reply.
    approve: async (id: string, { wait: waits = true }: { wait?: boolean } = {}) => {
      track(`approve:${id}`);
      const p = openProject(repoDir());
      const server = createServer(p, { token: TOKEN, env: w.env() });
      try {
        const response = await server.app.request(
          `/p/${p.identity.id}/api/items/${id}/move`,
          {
            method: 'POST',
            headers: {
              host: LOCAL_HOST,
              cookie: SESSION_COOKIE,
              origin: `http://${LOCAL_HOST}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ to: w.landStep(p).id }),
          },
          { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
        );
        expect(response.status, await response.clone().text()).toBe(200);
        if (waits) {
          const stop = Date.now() + 90_000;
          while (
            Date.now() < stop &&
            !isClosed(positionOf(getItem(p, id).state)) &&
            landingOf(p, id)?.state !== 'failed' &&
            landingOf(p, id)?.state !== 'waiting-person' &&
            landingOf(p, id)?.state !== 'waiting-remote' &&
            !w.bounced(p, id)
          )
            await wait(50);
        }
      } finally {
        server.close();
        p.db.close();
      }
    },
    // Back at a doing step after the landing sent it back, with Otea's reason.
    bounced: (p: Project, id: string): boolean => {
      const last = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      return last?.actor.kind === 'otea' && last.data.reason !== undefined;
    },

    // The landing itself, in this process.
    landHere: async (id: string, o: LandOptions = {}) => {
      track(`landHere:${id}`);
      const p = openProject(repoDir());
      try {
        return await landByOtea(p, id, { env: w.env(), ...o });
      } finally {
        p.db.close();
      }
    },

    // What a look of the server's clock runs: every landing that is due, to its end (at once when
    // nothing is due). The ids it ran.
    landDue: async (due: DueOptions = {}): Promise<string[]> => {
      track('landDue');
      const p = openProject(repoDir());
      try {
        const ids = landingsDue(p, due);
        let left = ids.length;
        if (left === 0) return ids;
        await new Promise<void>((resume) => {
          landDueLater(p, w.env(), () => (--left <= 0 ? resume() : undefined), due);
        });
        return ids;
      } finally {
        p.db.close();
      }
    },

    // A server that starts now, with no desk open: it lands what is approved on its own clock. True once
    // `id` is Done.
    server: async (id: string, ms = 90_000): Promise<boolean> => {
      track(`server:${id}`);
      const p = openProject(repoDir());
      const started = createServer(p, { token: TOKEN, env: w.env() });
      try {
        return await until(() => w.done(id), ms);
      } finally {
        started.close();
        p.db.close();
      }
    },

    // `otea land <id>` as the person's terminal runs it, a real process.
    landChild: (id: string, extra: Record<string, string> = {}): LandChild => {
      track(`landChild:${id}`);
      const { OTEA_AGENT: _agent, OTEA_LAND_CRASH: _crash, ...base } = process.env;
      const child = spawn(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', LAND_CHILD, 'land', id],
        {
          cwd: repoDir(),
          env: { ...base, OTEA_HOME: homeDir(), ...extra },
          detached: process.platform !== 'win32',
          windowsHide: true,
        },
      );
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
      const pid = child.pid ?? 0;
      const made: LandChild = {
        pid,
        done: new Promise((resume, reject) => {
          child.on('error', reject);
          child.on('close', (code) => {
            children.delete(made);
            resume({ code: code ?? -1, out, err });
          });
        }),
        kill: () => killTree(pid),
      };
      children.add(made);
      return made;
    },
    // The same, to its end.
    land: (id: string, extra: Record<string, string> = {}): Promise<Landed> =>
      w.landChild(id, extra).done,
  };

  // The agent's way through, with real commands: it claims the item, gets its copy, works there and
  // hands it in (`once` keeps what this costs).
  async function handIn(
    n: number,
    title: string,
    change: Record<string, string>,
    mode: 'push' | 'manual' | 'local' | 'nothing',
    why: string,
  ): Promise<string> {
    const id = `CAM-${n}`;
    const created = await otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      `Qué quiero=${title}`,
      '--json',
    );
    expect(created.code, created.err).toBe(0);
    expect((await otea('claim', id)).code).toBe(0);
    expect(
      (
        await otea(
          'update',
          id,
          '--field',
          'Cómo lo valido=existe',
          '--field',
          'Clase de cambio=Otro',
        )
      ).code,
    ).toBe(0);
    expect((await otea('handoff', id)).code).toBe(0);
    const taken = await otea('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(taken.out, taken.err).toContain(`Your copy: ${w.treeOf(id)}`);
    for (const [file, text] of Object.entries(change)) {
      mkdirSync(join(w.treeOf(id), file, '..'), { recursive: true });
      writeFileSync(join(w.treeOf(id), file), text);
    }
    const tree = gitAt(w.treeOf(id));
    const handoff = async (...args: string[]) => {
      const handed = await w.asAgent(id)('handoff', id, ...args);
      expect(handed.code, `${handed.out}${handed.err}`).toBe(0);
    };
    if (mode === 'push') await handoff('--commit', '--push', '--note', `${title}: done`);
    else if (mode === 'local') await handoff('--commit', '--note', `${title}: done`);
    else {
      // The agent commits (if it changed anything) and pushes by hand, to the remote there is.
      if (mode === 'manual') {
        tree('add', '-A');
        tree('commit', '-q', '-m', title);
      }
      if (!options.noRemote)
        tree('push', '-q', '-u', remoteName, tree('rev-parse', '--abbrev-ref', 'HEAD'));
      // (a copy with nothing to commit commits nothing, and `--commit` still keeps the diff)
      await handoff(
        ...(mode === 'manual' ? ['--commit'] : []),
        '--note',
        `${title}: done`,
        ...(mode === 'nothing' ? ['--no-changes', why] : []),
      );
    }
    return id;
  }
  return w;
}
