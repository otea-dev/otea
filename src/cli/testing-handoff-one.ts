import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect } from 'vitest';
import { COPY_MARK, markOf } from '../app/copy.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { selectEvidence, updateItemState } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  removeOnceReleased,
  seedOnceWithOrigin,
  type TempRepo,
} from './testing.ts';

// The world of the tests of `otea handoff` as one command (handoff-one*.test.ts): a checkout with a
// local project and a board of Cambios, pushed to a bare repository of its own, seeded once per file
// and copied for each test; and what an agent does there. Each test works on its own copy, taken in a
// `beforeEach` registered here, so one registered after it reads the test's `repo` and `origin`.
export function handoffOneWorld() {
  const gitIn = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
  const seeded = seedOnceWithOrigin(async (dir, origin) => {
    await cliAt(dir)('init', '--local', '--template', 'none');
    await cliAt(dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(dir, 'quill');
    gitIn(dir, 'config', 'core.autocrlf', 'false');
    // The command commits as whoever works there: a computer with no identity of its own (CI) has none.
    gitIn(dir, 'config', 'user.name', 't');
    gitIn(dir, 'config', 'user.email', 't@t');
    writeFileSync(join(dir, 'shared.txt'), 'one\n');
    gitIn(dir, 'add', 'shared.txt');
    gitIn(dir, 'commit', '-q', '-m', 'first');
    gitIn(dir, 'branch', '-M', 'main');
    gitIn(dir, 'remote', 'add', 'origin', origin);
    gitIn(dir, 'push', '-q', '-u', 'origin', 'main');
  });

  let repo: TempRepo;
  let origin: string;
  // Folders a test made outside the repository: taken away whether it passed or failed.
  const scraps: string[] = [];
  // Where the agent works: the item's own copy once there is one, else the person's checkout.
  let copy = '';
  const here = () => (copy === '' ? repo.dir : copy);
  const otea: Cli = (...argv) => cliAt(here(), { OTEA_AGENT: 'quill' })(...argv);
  const git = (...args: string[]) => gitIn(here(), ...args);
  const write = (file: string, text: string) => {
    mkdirSync(join(here(), file, '..'), { recursive: true });
    writeFileSync(join(here(), file), text);
  };
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inStep = (item: string, step: string) => {
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, 'Cambios')?.def.steps.find(({ name }) => name === step);
      if (!found) throw new Error(`no ${step}`);
      updateItemState(
        project.db,
        item,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  };
  // An item of Cambios in Hacerlo, claimed, with its own copy: a worktree of its branch, as Otea
  // makes it (with its mark), or `byHand`.
  const item = async (title: string, branch = true, { byHand = false } = {}) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      ...(branch ? ['--field', `Rama=cambio/${title}`] : []),
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    inStep(id, 'Hacerlo');
    await ok('claim', id);
    if (branch) {
      const at = join(repo.dir, '.otea', 'worktrees', id);
      gitIn(repo.dir, 'worktree', 'add', '-q', '-b', `cambio/${title}`, at, 'main');
      copy = at;
      if (!byHand)
        writeFileSync(
          markOf(at, COPY_MARK) as string,
          JSON.stringify({
            id,
            branch: `cambio/${title}`,
            base: 'main',
            baseCommit: git('rev-parse', 'main'),
          }),
        );
      git('push', '-q', 'origin', `cambio/${title}`);
    }
    return id;
  };

  beforeEach(() => {
    copy = '';
    ({ repo, origin } = seeded.fresh());
  });

  afterEach(async () => {
    // A hook git was stopped in goes on until it ends by itself, and on Windows holds the folder.
    await removeOnceReleased(repo.dir);
    // With the bare repository beside it.
    repo.remove();
    for (const folder of scraps.splice(0))
      rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  });

  const stateOfItem = (id: string) => {
    const project = openProject(repo.dir);
    try {
      return getItem(project, id).state;
    } finally {
      project.db.close();
    }
  };
  const fieldOf = (id: string, name: string) => {
    const project = openProject(repo.dir);
    try {
      return String(getItem(project, id).fields[name] ?? '');
    } finally {
      project.db.close();
    }
  };
  const evidenceOf = (id: string) => {
    const project = openProject(repo.dir);
    try {
      return selectEvidence(project.db, id);
    } finally {
      project.db.close();
    }
  };
  const last = () => git('log', '-1', '--format=%s');
  const count = () => Number(git('rev-list', '--count', 'HEAD'));
  const one = (id: string, ...more: string[]) =>
    otea(
      'handoff',
      id,
      '--commit',
      '--push',
      '--note',
      'cambié el puerto; probé con curl; nada más',
      ...more,
    );

  return {
    get repo() {
      return repo;
    },
    get origin() {
      return origin;
    },
    get copy() {
      return copy;
    },
    set copy(at: string) {
      copy = at;
    },
    scraps,
    here,
    otea,
    git,
    gitIn,
    write,
    ok,
    item,
    stateOfItem,
    fieldOf,
    evidenceOf,
    last,
    count,
    one,
  };
}
