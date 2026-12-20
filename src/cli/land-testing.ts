import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  type TempRepo,
} from './testing.ts';

// What the tests of Otea's landing share: a repository with a project and a Changes board, a bare
// remote, an agent that hands in a change made in its copy, the person's approval (through the
// desk's route, or only the hold the approval takes, so a test decides who lands), and `otea land` as
// a real process that a test can kill.
export const person = { kind: 'human' as const, name: 'human' };

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// A check that writes the commit it ran on to a log, and waits (to be killed) while a file exists.
const CHECK = `import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [log, hang] = process.argv.slice(2);
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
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
    }).trim();

export const wait = (ms: number) => new Promise((resume) => setTimeout(resume, ms));

export async function until(ready: () => boolean, ms = 30_000): Promise<boolean> {
  const stop = Date.now() + ms;
  while (Date.now() < stop && !ready()) await wait(100);
  return ready();
}

// Ends a process and everything it started (a hook, a check, git).
export function killTree(pid: number): void {
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export type World = ReturnType<typeof landWorld>;

export function landWorld(
  options: { remote?: string; tracked?: boolean; noRemote?: boolean } = {},
) {
  const remoteName = options.remote ?? 'origin';
  let seeded: SeededRepo;
  let repo: TempRepo;
  let remote = '';
  let home = '';
  let otea: Cli;
  const made: string[] = [];

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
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
  }, SEED_TIMEOUT_MS);
  afterAll(() => seeded?.remove());

  beforeEach(async () => {
    repo = seeded.fresh();
    home = mkdtempSync(join(tmpdir(), 'otea-land-home-'));
    remote = mkdtempSync(join(tmpdir(), 'otea-land-remote-'));
    if (!options.noRemote) {
      execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remote], { stdio: 'ignore' });
      gitAt(repo.dir)('remote', 'add', remoteName, remote);
      gitAt(repo.dir)(
        'push',
        '-q',
        ...(options.tracked === false ? [] : ['-u']),
        remoteName,
        'main',
      );
      if (options.tracked === false) gitAt(repo.dir)('fetch', '-q', remoteName);
    }
    // The project was made before the repository had a commit, so Otea knows no repository yet: the
    // person says which this is, once, as the refusal of a landing tells them to.
    const known = await cliAt(repo.dir, { OTEA_HOME: home })('repos', 'add', '--name', 'app');
    expect(known.code, `${known.out}${known.err}`).toBe(0);
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill', OTEA_HOME: home });
  });
  afterEach(() => {
    repo.remove();
    for (const dir of [remote, home, ...made.splice(0)])
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  const w = {
    get repo() {
      return repo;
    },
    get remote() {
      return remote;
    },
    get home() {
      return home;
    },
    get otea() {
      return otea;
    },
    remoteName,
    git: (...args: string[]) => gitAt(repo.dir)(...args),
    onRemote: (...args: string[]) => gitAt(remote)(...args),
    env: () => ({ ...process.env, OTEA_HOME: home }),
    treeOf: (id: string) => join(repo.dir, '.otea', 'worktrees', id),
    asAgent: (id: string): Cli => cliAt(w.treeOf(id), { OTEA_AGENT: 'quill', OTEA_HOME: home }),
    remoteMain: () => gitAt(remote)('rev-parse', 'refs/heads/main'),
    scratch: (): string => {
      const dir = mkdtempSync(join(tmpdir(), 'otea-land-scratch-'));
      made.push(dir);
      return dir;
    },
    project: <T>(use: (p: Project) => T): T => {
      const open = openProject(repo.dir);
      try {
        return use(open);
      } finally {
        open.db.close();
      }
    },
    done: (id: string): boolean =>
      w.project((p) => {
        const position = positionOf(getItem(p, id).state);
        return isClosed(position) && position.closed === DONE;
      }),
    // How many times the item went to Done, and by whom.
    closings: (id: string) =>
      w.project((p) =>
        selectEvents(p.db, id)
          .filter(({ type, data }) => type === 'transitioned' && String(data.to) === DONE)
          .map(({ actor }) => actor),
      ),
    view: (id: string) => w.project((p) => landingOf(p, id)),
    // Another person pushes to the remote's main.
    moveRemote: (files: Record<string, string>): string => {
      const other = w.scratch();
      const at = join(other, 'c');
      gitAt(other)('clone', '-q', remote, at);
      for (const [file, text] of Object.entries(files)) writeFileSync(join(at, file), text);
      gitAt(at)('add', '-A');
      gitAt(at)('commit', '-q', '-m', 'elsewhere');
      gitAt(at)('push', '-q', 'origin', 'main');
      return gitAt(remote)('rev-parse', 'refs/heads/main');
    },
    // The accepted check: it writes the commit it ran on to `log`, and waits while `hang` exists.
    withChecks: (): { log: string; hang: string; ran: () => string[] } => {
      const dir = w.scratch();
      const log = join(dir, 'ran.log').replace(/\\/g, '/');
      const hang = join(dir, 'hang').replace(/\\/g, '/');
      w.project(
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

    // An item handed in with `change` made in its copy and waiting for the person's review.
    handedIn: async (
      n: number,
      title: string,
      change: Record<string, string>,
      {
        mode = options.noRemote ? 'local' : 'push',
        why = 'nothing needed changing',
      }: { mode?: 'push' | 'manual' | 'local' | 'nothing'; why?: string } = {},
    ): Promise<string> => {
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
    },

    landStep: (p: Project) => {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
      return land;
    },

    // The person's approval without anyone landing: the item is at its land step and Otea holds it,
    // as the desk's route leaves it just before the server lands.
    approveHeld: (id: string): void =>
      w.project((p) => {
        moveItem(p, {
          id,
          to: w.landStep(p).id,
          actor: person,
          channel: 'ui',
          within: () => void holdForLanding(p, id),
        });
      }),

    // The person's yes through the desk's route; the server lands after its reply.
    approve: async (id: string, { wait: waits = true }: { wait?: boolean } = {}) => {
      const p = openProject(repo.dir);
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
            await wait(250);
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
      const p = openProject(repo.dir);
      try {
        return await landByOtea(p, id, { env: w.env(), ...o });
      } finally {
        p.db.close();
      }
    },

    // What a look of the server's clock runs: every landing that is due, to its end (at once when
    // nothing is due). The ids it ran.
    landDue: async (due: DueOptions = {}): Promise<string[]> => {
      const p = openProject(repo.dir);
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

    // `otea land <id>` as the person's terminal runs it, a real process.
    landChild: (id: string, extra: Record<string, string> = {}): LandChild => {
      const { OTEA_AGENT: _agent, OTEA_LAND_CRASH: _crash, ...base } = process.env;
      const child = spawn(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', MAIN, 'land', id],
        {
          cwd: repo.dir,
          env: { ...base, OTEA_HOME: home, ...extra },
          detached: process.platform !== 'win32',
        },
      );
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
      const pid = child.pid ?? 0;
      return {
        pid,
        done: new Promise((resume, reject) => {
          child.on('error', reject);
          child.on('close', (code) => resume({ code: code ?? -1, out, err }));
        }),
        kill: () => killTree(pid),
      };
    },
    // The same, to its end.
    land: (id: string, extra: Record<string, string> = {}): Promise<Landed> =>
      w.landChild(id, extra).done,
  };
  return w;
}
