import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem } from '../app/items.ts';
import { landByOtea, landingOf } from '../app/landing.ts';
import { liveBoardOf } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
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

// Landing by Otea, on real git and a bare remote: what the person approves is what lands, and
// anything else stops it, lands nothing and says why. The whole way, as it runs: an agent claims the
// item and gets its copy, hands it in, the person approves through the desk's route, and the server
// lands it after the reply.
const person = { kind: 'human' as const, name: 'human' };

describe('what the person approves, landed by Otea', () => {
  let seeded: SeededRepo;
  let repo: TempRepo;
  let remote: string;
  let home: string;
  let otea: Cli;
  const git = (...args: string[]) => gitAt(repo.dir)(...args);
  const gitAt =
    (dir: string) =>
    (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: dir,
        stdio: 'pipe',
        encoding: 'utf8',
      }).trim();
  const treeOf = (id: string) => join(repo.dir, '.otea', 'worktrees', id);
  const env = () => ({ ...process.env, OTEA_HOME: home });
  const asAgent: (id: string) => Cli = (id) =>
    cliAt(treeOf(id), { OTEA_AGENT: 'quill', OTEA_HOME: home });

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const owner = cliAt(dir);
      await owner('init', '--local', '--template', 'none');
      expect((await owner('board', 'add', 'Cambios', '--template', 'changes')).code).toBe(0);
      declareProfiles(dir, 'quill');
      writeFileSync(join(dir, 'shared.txt'), 'one\n');
      writeFileSync(join(dir, 'other.txt'), 'other\n');
      writeFileSync(join(dir, '.gitignore'), '.otea/\nnode_modules\n');
      gitAt(dir)('add', '-A');
      gitAt(dir)('commit', '-q', '-m', 'first');
      gitAt(dir)('branch', '-M', 'main');
    });
  }, SEED_TIMEOUT_MS);
  afterAll(() => seeded?.remove());

  beforeEach(() => {
    repo = seeded.fresh();
    home = mkdtempSync(join(tmpdir(), 'otea-land-home-'));
    remote = mkdtempSync(join(tmpdir(), 'otea-land-remote-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remote], { stdio: 'ignore' });
    git('remote', 'add', 'origin', remote);
    git('push', '-q', '-u', 'origin', 'main');
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill', OTEA_HOME: home });
  });
  afterEach(() => {
    repo.remove();
    rmSync(remote, { recursive: true, force: true, maxRetries: 10 });
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  const project = <T>(use: (p: Project) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const done = (id: string) =>
    project((p) => {
      const position = positionOf(getItem(p, id).state);
      return isClosed(position) && position.closed === DONE;
    });
  const remoteMain = () => gitAt(remote)('rev-parse', 'refs/heads/main');

  // An item handed in with `change` made in its copy and waiting for the person's review.
  const handedIn = async (
    n: number,
    title: string,
    change: Record<string, string>,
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
    expect(taken.out, taken.err).toContain(`Your copy: ${treeOf(id)}`);
    for (const [file, text] of Object.entries(change)) {
      mkdirSync(join(treeOf(id), file, '..'), { recursive: true });
      writeFileSync(join(treeOf(id), file), text);
    }
    const handed = await asAgent(id)(
      'handoff',
      id,
      '--commit',
      '--push',
      '--note',
      `${title}: done`,
    );
    expect(handed.code, `${handed.out}${handed.err}`).toBe(0);
    return id;
  };

  // The person's yes, through the desk's route; the server lands after its reply.
  const approve = async (id: string, { wait = true }: { wait?: boolean } = {}) => {
    const p = openProject(repo.dir);
    const server = createServer(p, { token: TOKEN, env: env() });
    try {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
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
          body: JSON.stringify({ to: land.id }),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      );
      expect(response.status, await response.clone().text()).toBe(200);
      if (wait) {
        const until = Date.now() + 60_000;
        while (
          Date.now() < until &&
          !isClosed(positionOf(getItem(p, id).state)) &&
          landingOf(p, id)?.by !== 'agent' &&
          !bounced(p, id)
        )
          await new Promise((resume) => setTimeout(resume, 250));
      }
    } finally {
      server.close();
      p.db.close();
    }
  };
  // Back at a doing step after the landing sent it back, with Otea's reason.
  const bounced = (p: Project, id: string): boolean => {
    const moves = selectEvents(p.db, id).filter(({ type }) => type === 'transitioned');
    const last = moves.at(-1);
    return last?.actor.kind === 'otea' && last.data.reason !== undefined;
  };

  it('lands it: the remote holds exactly what was approved, the item is Done as Otea’s act, and the person’s folder follows', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = gitAt(treeOf(id))('rev-parse', 'HEAD');
    await approve(id);
    expect(done(id)).toBe(true);
    expect(remoteMain()).toBe(tip);
    expect(git('rev-parse', 'main')).toBe(tip);
    expect(readFileSync(join(repo.dir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('two\n');
    project((p) => {
      const closing = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(closing?.actor).toEqual({ kind: 'otea', name: 'otea' });
      expect(
        selectEvents(p.db, id).some(
          ({ actor, type }) => type === 'transitioned' && actor.kind === 'human',
        ),
      ).toBe(true);
    });
    // The copy is gone, as for any closed item.
    await new Promise((resume) => setTimeout(resume, 1500));
    expect(existsSync(treeOf(id))).toBe(false);
  }, 180_000);

  it('an agent waiting for the item hears it was landed by Otea, and is not told another holds it while Otea does', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    // The agent waits in its own process, as its handoff would with --wait.
    const waiting = asAgent(id)('wait', id, '--timeout', '90s');
    await new Promise((resume) => setTimeout(resume, 4000));
    await approve(id);
    const heard = await waiting;
    expect(heard.code, `${heard.out}${heard.err}`).toBe(0);
    expect(heard.out).toContain(`${id} was approved by the person and landed by Otea: main is at`);
    expect(heard.out).not.toContain('held by otea');
    expect(done(id)).toBe(true);
  }, 240_000);

  it('merges a main that moved with no conflict, and lands that merge', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const other = mkdtempSync(join(tmpdir(), 'otea-land-other-'));
    try {
      git('clone', '-q', remote, join(other, 'c'));
      writeFileSync(join(other, 'c', 'other.txt'), 'changed elsewhere\n');
      gitAt(join(other, 'c'))('commit', '-q', '-am', 'elsewhere');
      gitAt(join(other, 'c'))('push', '-q', 'origin', 'main');
      const moved = remoteMain();
      await approve(id);
      expect(
        done(id),
        project((p) => JSON.stringify(landingOf(p, id))),
      ).toBe(true);
      const landed = remoteMain();
      expect(landed).not.toBe(moved);
      expect(gitAt(remote)('show', `${landed}:shared.txt`)).toBe('two');
      expect(gitAt(remote)('show', `${landed}:other.txt`)).toBe('changed elsewhere');
      expect(gitAt(remote)('merge-base', '--is-ancestor', moved, landed)).toBe('');
    } finally {
      rmSync(other, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 180_000);

  it('main moved and conflicts: nothing lands, the item goes back to its agent with the files, and the copy is clean', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const other = mkdtempSync(join(tmpdir(), 'otea-land-other-'));
    try {
      git('clone', '-q', remote, join(other, 'c'));
      writeFileSync(join(other, 'c', 'shared.txt'), 'three\n');
      gitAt(join(other, 'c'))('commit', '-q', '-am', 'elsewhere');
      gitAt(join(other, 'c'))('push', '-q', 'origin', 'main');
      const moved = remoteMain();
      await approve(id);
      expect(done(id)).toBe(false);
      expect(remoteMain()).toBe(moved);
      project((p) => {
        expect(bounced(p, id)).toBe(true);
        const last = selectEvents(p.db, id)
          .filter(({ type }) => type === 'transitioned')
          .at(-1);
        expect(String(last?.data.reason)).toContain(
          'conflicts with what you handed in (shared.txt)',
        );
        expect(landingOf(p, id)).toBeUndefined();
      });
      expect(gitAt(treeOf(id))('status', '--porcelain')).toBe('');
      expect(existsSync(join(treeOf(id), '.git'))).toBe(true);
    } finally {
      rmSync(other, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 180_000);

  it('main moved with no conflict and the checks fail once merged: nothing lands, the agent gets the failing lines', async () => {
    writeFileSync(
      join(repo.dir, 'check.mjs'),
      "import { readFileSync } from 'node:fs'; if (readFileSync('other.txt', 'utf8').replace(/\\r\\n/g, '\\n') !== 'other\\n') { console.error('FAIL other.txt changed'); process.exit(1); }\n",
    );
    git('add', '-A');
    git('commit', '-q', '-m', 'check');
    git('push', '-q', 'origin', 'main');
    project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const other = mkdtempSync(join(tmpdir(), 'otea-land-other-'));
    try {
      git('clone', '-q', remote, join(other, 'c'));
      writeFileSync(join(other, 'c', 'other.txt'), 'changed elsewhere\n');
      gitAt(join(other, 'c'))('commit', '-q', '-am', 'elsewhere');
      gitAt(join(other, 'c'))('push', '-q', 'origin', 'main');
      const moved = remoteMain();
      await approve(id);
      expect(done(id)).toBe(false);
      expect(remoteMain()).toBe(moved);
      project((p) => {
        const last = selectEvents(p.db, id)
          .filter(({ type }) => type === 'transitioned')
          .at(-1);
        expect(String(last?.data.reason)).toContain('the checks fail');
        expect(String(last?.data.reason)).toContain('FAIL other.txt changed');
      });
    } finally {
      rmSync(other, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 240_000);

  it('a branch changed after the approval lands nothing, and the land step is the agent’s with the reason', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const before = remoteMain();
    // After the person's review, and before they approve: anyone adds a commit to the branch.
    writeFileSync(join(treeOf(id), 'sneaky.txt'), 'not reviewed\n');
    gitAt(treeOf(id))('add', '-A');
    gitAt(treeOf(id))('commit', '-q', '-m', 'sneaky');
    await approve(id);
    expect(done(id)).toBe(false);
    expect(remoteMain()).toBe(before);
    project((p) => {
      const view = landingOf(p, id);
      expect(view?.by).toBe('agent');
      expect(view?.state).toBe('failed');
    });
  }, 180_000);

  it('lands two approved items of one repository one at a time, and both reach the remote', async () => {
    const first = await handedIn(1, 'First', { 'a.txt': 'a\n' });
    const second = await handedIn(2, 'Second', { 'b.txt': 'b\n' });
    // Both approved before either lands: the server's two landings meet at the repository's lock.
    const p = openProject(repo.dir);
    try {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
      const { moveItem } = await import('../app/items.ts');
      for (const id of [first, second])
        moveItem(p, { id, to: land.id, actor: person, channel: 'ui' });
      const { holdForLanding } = await import('../app/landing.ts');
      holdForLanding(p, first);
      holdForLanding(p, second);
      const results = await Promise.all([
        landByOtea(p, first, { env: env() }),
        landByOtea(p, second, { env: env() }),
      ]);
      expect(results.map(({ kind }) => kind)).toEqual(['landed', 'landed']);
    } finally {
      p.db.close();
    }
    const log = gitAt(remote)('log', '--format=%s', 'main').split('\n');
    expect(log).toEqual(expect.arrayContaining(['First', 'Second', 'first']));
    expect(gitAt(remote)('show', 'main:a.txt')).toBe('a');
    expect(gitAt(remote)('show', 'main:b.txt')).toBe('b');
  }, 240_000);

  it('a landing killed after its push is closed by the next one, from what the remote holds, without pushing again', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = gitAt(treeOf(id))('rev-parse', 'HEAD');
    await approve(id, { wait: false });
    // The kill: the push happened and the item was never closed (the process died between the two).
    await new Promise((resume) => setTimeout(resume, 100));
    if (!done(id)) {
      const p = openProject(repo.dir);
      try {
        const result = await landByOtea(p, id, { env: env() });
        expect(['landed', 'busy', 'not_mine']).toContain(result.kind);
      } finally {
        p.db.close();
      }
    }
    const until = Date.now() + 30_000;
    while (Date.now() < until && !done(id)) await new Promise((resume) => setTimeout(resume, 250));
    expect(done(id)).toBe(true);
    expect(remoteMain()).toBe(tip);
    // Run again over a closed item, and over a push that already holds: nothing is pushed twice.
    const p = openProject(repo.dir);
    try {
      expect((await landByOtea(p, id, { env: env() })).kind).toBe('not_mine');
    } finally {
      p.db.close();
    }
  }, 180_000);

  it('a landing whose process died is read as pending and runs again', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = gitAt(treeOf(id))('rev-parse', 'HEAD');
    const p = openProject(repo.dir);
    try {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
      const { moveItem } = await import('../app/items.ts');
      moveItem(p, { id, to: land.id, actor: person, channel: 'ui' });
      // The state a killed server leaves: a landing marked running by a process that is gone.
      p.db
        .prepare(
          "INSERT INTO landing (item_id, tip, state, pid, pid_start, beat) VALUES (?, ?, 'running', 999999, 1, ?)",
        )
        .run(id, tip, new Date().toISOString());
      expect(landingOf(p, id)).toEqual({ by: 'otea', state: 'pending' });
      const result = await landByOtea(p, id, { env: env() });
      expect(result.kind).toBe('landed');
    } finally {
      p.db.close();
    }
    expect(remoteMain()).toBe(tip);
  }, 180_000);

  it('a push the remote refuses (a protected branch) is not landed, and waits for the remote with its words', async () => {
    // Only main is protected: the agent's branch still goes up with its handoff.
    writeFileSync(
      join(remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then\n    echo "remote: error: GH006: Protected branch update failed for refs/heads/main." >&2\n    exit 1\n  fi\ndone\nexit 0\n',
      { mode: 0o755 },
    );
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const before = remoteMain();
    await approve(id);
    expect(remoteMain()).toBe(before);
    project((p) => {
      const view = landingOf(p, id);
      expect(view).toMatchObject({ by: 'agent', state: 'waiting-remote' });
      expect(view?.why).toContain('Protected branch');
    });
  }, 180_000);

  it('a pre-push hook that refuses is respected: nothing is pushed, whatever Otea checked', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    writeFileSync(
      join(repo.dir, '.git', 'hooks', 'pre-push'),
      '#!/bin/sh\necho "lint: not today" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    const before = remoteMain();
    await approve(id);
    expect(remoteMain()).toBe(before);
    project((p) => {
      const view = landingOf(p, id);
      expect(view?.by).toBe('agent');
      expect(view?.why).toContain('lint: not today');
    });
  }, 180_000);

  it('with the agent doing the paperwork, nothing is landed by Otea and the land step is the agent’s as it was', async () => {
    const id = await handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    project((p) => void setPaperwork(p, 'agent', person));
    const before = remoteMain();
    await approve(id, { wait: false });
    await new Promise((resume) => setTimeout(resume, 2500));
    expect(done(id)).toBe(false);
    expect(remoteMain()).toBe(before);
    project((p) => expect(landingOf(p, id)).toBeUndefined());
  }, 180_000);
});

describe('a repository with no remote', () => {
  let seeded: SeededRepo;
  let repo: TempRepo;
  let home: string;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const owner = cliAt(dir);
      await owner('init', '--local', '--template', 'none');
      expect((await owner('board', 'add', 'Cambios', '--template', 'changes')).code).toBe(0);
      declareProfiles(dir, 'quill');
      writeFileSync(join(dir, 'shared.txt'), 'one\n');
      writeFileSync(join(dir, '.gitignore'), '.otea/\n');
      execFileSync('git', ['add', '-A'], { cwd: dir });
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'first'],
        { cwd: dir },
      );
      execFileSync('git', ['branch', '-M', 'main'], { cwd: dir });
    });
  }, SEED_TIMEOUT_MS);
  afterAll(() => seeded?.remove());
  beforeEach(() => {
    repo = seeded.fresh();
    home = mkdtempSync(join(tmpdir(), 'otea-land-home-'));
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill', OTEA_HOME: home });
  });
  afterEach(() => {
    repo.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  it('brings the person’s main up to it when the folder is clean, and asks them, in plain words, when it has changes of its own', async () => {
    const id = 'CAM-1';
    expect(
      (
        await otea(
          'create',
          '--collection',
          'Cambios',
          '--title',
          'Two',
          '--field',
          'Qué quiero=dos',
          '--json',
        )
      ).code,
    ).toBe(0);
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
    expect(taken.code, taken.err).toBe(0);
    const tree = join(repo.dir, '.otea', 'worktrees', id);
    writeFileSync(join(tree, 'shared.txt'), 'two\n');
    const handed = await cliAt(tree, { OTEA_AGENT: 'quill', OTEA_HOME: home })(
      'handoff',
      id,
      '--commit',
      '--note',
      'two',
    );
    expect(handed.code, `${handed.out}${handed.err}`).toBe(0);
    const tip = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).trim();
    const p = openProject(repo.dir);
    try {
      const land = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Integrar');
      if (!land) throw new Error('no Integrar');
      const { moveItem } = await import('../app/items.ts');
      moveItem(p, { id, to: land.id, actor: person, channel: 'ui' });
      // The person's folder has a change of its own to a tracked file: it is theirs to settle.
      writeFileSync(join(repo.dir, 'shared.txt'), 'mine, not committed\n');
      const waits = await landByOtea(p, id, { env: { ...process.env, OTEA_HOME: home } });
      expect(waits).toMatchObject({ kind: 'stopped', state: 'waiting-person' });
      if (waits.kind === 'stopped')
        expect(waits.why).toBe(
          'Your folder has changes to tracked files (shared.txt), so main was not moved. Put them aside or commit them. Then try again.',
        );
      expect(git('rev-parse', 'main')).not.toBe(tip);
      expect(readFileSync(join(repo.dir, 'shared.txt'), 'utf8')).toBe('mine, not committed\n');
      // «I did it: try again»
      git('checkout', '--', 'shared.txt');
      const again = await landByOtea(p, id, { env: { ...process.env, OTEA_HOME: home } });
      expect(again.kind).toBe('landed');
    } finally {
      p.db.close();
    }
    expect(git('rev-parse', 'main')).toBe(tip);
    expect(readFileSync(join(repo.dir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('two\n');
  }, 240_000);
});
