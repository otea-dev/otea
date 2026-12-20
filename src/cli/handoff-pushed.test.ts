import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { sequenceIds } from '../core/board/ids.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { createMcpServer } from '../mcp/server.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import {
  agentsDoPaperwork,
  type Cli,
  cliAt,
  damageObject,
  declareProfiles,
  SEED_TIMEOUT_MS,
  type SeededRepo,
  seededLocalRepo,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// A git that fails for a moment, which a repo cannot be made to do twice in a row on purpose: while
// `blink.left` is above zero, the next git calls that read a tree are run by the real git with a
// option it does not know, and fail as git fails (exit 129, its usage on stderr). Everything else is
// the real thing.
const blink = vi.hoisted(() => ({ left: 0 }));
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  const execFileSync = ((file: string, args: string[], options: object) => {
    if (blink.left > 0 && file === 'git' && args.some((arg) => arg.endsWith('^{tree}'))) {
      blink.left--;
      return real.execFileSync('git', ['--no-such-flag'], options);
    }
    return real.execFileSync(file, args, options);
  }) as typeof real.execFileSync;
  return { ...real, execFileSync };
});

// Before the branch freezes in review, the handoff checks the branch Rama names (P1-R2-2,
// P3C-R2-2, P7-8): it must be in this checkout, and on a step that pushes it, the remote must hold
// every commit of it; one never pushed is handed off with a warning the person sees too.
describe('a handoff of a branch', () => {
  let seeded: SeededRepo;
  let repo: TempRepo;
  let otea: Cli;
  const gitAt =
    (dir: string) =>
    (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: dir,
        stdio: 'pipe',
        encoding: 'utf8',
      }).trim();
  const changeAt = (dir: string) => (file: string, text: string) => {
    writeFileSync(join(dir, file), text);
    gitAt(dir)('add', file);
    gitAt(dir)('commit', '-q', '-m', file);
  };
  const git = (...args: string[]) => gitAt(repo.dir)(...args);
  const change = (file: string, text: string) => changeAt(repo.dir)(file, text);
  const BRANCH = 'cambio/1-regar';
  const handoff = () => otea('handoff', 'CAM-1', '--note', 'regar');

  // CAM-1 claimed in Hacerlo on BRANCH, its diff attached, not handed off yet: seeded once, each
  // test gets its own copy. Seeding it before every test took a loaded Windows runner past 30s.
  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const otea = cliAt(dir, { OTEA_AGENT: 'quill' });
      const person = cliAt(dir);
      const git = gitAt(dir);
      const change = changeAt(dir);
      await person('init', '--local', '--template', 'none');
      agentsDoPaperwork(dir);
      await person('board', 'add', 'Cambios', '--template', 'changes');
      declareProfiles(dir, 'quill');
      await otea(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Regar',
        '--field',
        'Qué quiero=x',
        '--field',
        `Rama=${BRANCH}`,
      );
      change('a.txt', 'root\n');
      git('branch', '-M', 'main');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      git('checkout', '-q', '-b', BRANCH);
      change('b.txt', 'regar\n');
      const project = openProject(dir);
      try {
        const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
          ({ name }) => name === 'Hacerlo',
        );
        if (!doit) throw new Error('no Hacerlo');
        updateItemState(
          project.db,
          'CAM-1',
          stateOf({ step: doit.id, phase: 'doing' }),
          '2026-11-19T10:00:00Z',
        );
      } finally {
        project.db.close();
      }
      writeFileSync(join(dir, 'regar.diff'), 'diff --git a/b.txt b/b.txt\n+regar\n');
      expect((await otea('claim', 'CAM-1')).code).toBe(0);
      expect((await otea('attach', 'CAM-1', 'regar.diff')).code).toBe(0);
    });
  }, SEED_TIMEOUT_MS);

  afterAll(() => seeded.remove());

  beforeEach(() => {
    repo = seeded.fresh();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  });

  afterEach(() => repo.remove());

  it('refuses a branch with commits its remote never got, on a step that pushes it', async () => {
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    change('c.txt', 'after the push\n');

    const refused = await handoff();
    expect(refused.code).toBe(8);
    expect(refused.err).toContain(
      `CAM-1 not handed off: ${BRANCH} holds commits origin/${BRANCH} never got. Push it first (git push origin ${BRANCH}), then hand it off again: once handed off, Rama is frozen while it is reviewed, so the review would never see them.`,
    );
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    expect((await handoff()).code).toBe(0);
  });

  const recordedTips = () => {
    const project = openProject(repo.dir);
    try {
      return selectEvents(project.db, 'CAM-1').flatMap(({ data }) =>
        data.tip === undefined ? [] : [data.tip as { commit: string; tree: string }],
      );
    } finally {
      project.db.close();
    }
  };

  // A handoff that read no tip once passed with nothing said, and the push gate then held the
  // landing to no commit the person approved. git not answering is told, and nothing is recorded.
  it('is refused, saying how git failed, when git cannot read the commit it hands off', async () => {
    const restore = damageObject(repo.dir, git('rev-parse', `${BRANCH}^{tree}`), 'missing');
    const refused = await handoff();
    restore();

    expect(refused.code).toBe(8);
    expect(refused.err).toMatch(
      /CAM-1 not handed off: git did not answer in .* \(the tree of [0-9a-f]{7} is not readable\)\. Nothing was recorded and CAM-1 is still yours: run the handoff again\./,
    );
    expect(recordedTips()).toEqual([]);
    // Still the agent's: the same handoff goes through once git answers, with the commit recorded.
    expect((await handoff()).code).toBe(0);
    expect(recordedTips().at(-1)).toMatchObject({
      commit: git('rev-parse', BRANCH),
      tree: git('rev-parse', `${BRANCH}^{tree}`),
    });
  });

  // What only informs (`show`, `next`, the desk's routes) keeps its lenient reads: a damaged object
  // behind a remote ref is no reason for them to stop, only the handoff and the push check decide.
  it('leaves `show` and `next` answering as before when an object behind a ref is damaged', async () => {
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    const before = [await otea('show', 'CAM-1'), await otea('next')];
    const restore = damageObject(repo.dir, git('rev-parse', BRANCH), 'corrupt');
    const after = [await otea('show', 'CAM-1'), await otea('next')];
    restore();

    expect(after.map(({ code }) => code)).toEqual(before.map(({ code }) => code));
    expect(after[0]?.code).toBe(0);
    for (const { err, out } of after) expect(err + out).not.toContain('git did not answer');
  });

  it('is refused, saying how git failed, when it answers nothing twice', async () => {
    blink.left = 2;
    try {
      const refused = await handoff();

      expect(refused.code).toBe(8);
      expect(refused.err).toContain('CAM-1 not handed off: git did not answer in');
      expect(refused.err).toContain('(exit 129: unknown option: --no-such-flag)');
      expect(recordedTips()).toEqual([]);
    } finally {
      blink.left = 0;
    }
  });

  it('records the commit when git did not answer once and answers when asked again', async () => {
    blink.left = 1;
    try {
      const handed = await handoff();

      expect(handed.code, handed.err).toBe(0);
      expect(blink.left).toBe(0);
      expect(recordedTips().at(-1)).toMatchObject({ commit: git('rev-parse', BRANCH) });
    } finally {
      blink.left = 0;
    }
  });

  // Field study 5, V7: on a repo with no remote the review's footnote promised a push to the remote.
  // The handoff records that there is none, for the review to say what approving really does.
  it('records that the repo has no remote, so the review does not promise a push', async () => {
    expect((await handoff()).code).toBe(0);

    const project = openProject(repo.dir);
    try {
      const tips = selectEvents(project.db, 'CAM-1').flatMap(({ data }) =>
        data.tip === undefined ? [] : [data.tip as { branch: string; local?: true }],
      );
      expect(tips.at(-1)).toMatchObject({ branch: BRANCH, local: true });
    } finally {
      project.db.close();
    }
  });

  it('records no such mark once the repo has a remote', async () => {
    git('remote', 'add', 'origin', 'https://example.invalid/regar.git');
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    expect((await handoff()).code).toBe(0);

    const project = openProject(repo.dir);
    try {
      const tips = selectEvents(project.db, 'CAM-1').flatMap(({ data }) =>
        data.tip === undefined ? [] : [data.tip as { local?: true }],
      );
      expect(tips.at(-1)?.local).toBeUndefined();
    } finally {
      project.db.close();
    }
  });

  it('refuses a Rama this checkout does not have, naming the branch checked out', async () => {
    git('branch', '-m', BRANCH, 'cambio/1-regar-bis');

    const refused = await handoff();
    expect(refused.code).toBe(8);
    expect(refused.err).toContain(
      `CAM-1 not handed off: Rama names ${BRANCH}, a branch this checkout has neither here nor on the remote (you are on cambio/1-regar-bis). Set Rama to the branch that holds the work, otea update CAM-1 --field "Rama=cambio/1-regar-bis", then hand it off again: once handed off, Rama is frozen while it is reviewed.`,
    );
  });

  // P6-R3-3: a handoff of a branch never pushed passed with a note; the agent then pushed it, and
  // the gate refused the push, the item being in review. The push comes first.
  it('refuses a branch never pushed, on a step that pushes it, until it is pushed', async () => {
    git('remote', 'add', 'origin', 'https://example.invalid/regar.git');

    const refused = await handoff();
    expect(refused.code).toBe(8);
    expect(refused.err).toContain(
      `CAM-1 not handed off: ${BRANCH} was never pushed to origin. Push it first (git push -u origin ${BRANCH}), then hand it off again: once handed off, Rama is frozen while it is reviewed, so no push of it gets through until the review ends.`,
    );
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    const handed = await handoff();
    expect(handed.code, handed.err).toBe(0);
    expect(handed.out).not.toContain('never pushed');
  });

  it('says nothing of pushing in a repo with no remote', async () => {
    const handed = await handoff();
    expect(handed.code).toBe(0);
    expect(handed.out).not.toContain('never pushed');
  });

  // P3C-R3-10: on Integrar, the agent rebased the approved branch here, then the forge
  // squash-merged the branch as pushed on the server. The handoff was refused («holds commits
  // origin/… never got. Push it first»), and the agent force-pushed a merged branch to pass it.
  describe('on the land step, once the forge merged the branch', () => {
    const land = () => otea('handoff', 'CAM-1');
    beforeEach(async () => {
      git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
      expect((await handoff()).code).toBe(0);
      const project = openProject(repo.dir);
      try {
        approveItem(project, {
          id: 'CAM-1',
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
        });
      } finally {
        project.db.close();
      }
      expect((await otea('claim', 'CAM-1')).code).toBe(0);
      // main moved on meanwhile, and the agent rebased the branch on it here, never pushing that.
      git('checkout', '-q', 'main');
      change('m.txt', 'main moved\n');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      // The hash it lands as is a commit of main: the handoff checks it is (P8-F1).
      const landed = git('rev-parse', '--short', 'main');
      expect((await otea('update', 'CAM-1', '--field', `Commit en main=${landed}`)).code).toBe(0);
      git('checkout', '-q', BRANCH);
      git('-c', 'core.editor=true', 'rebase', '-q', 'main');
    });

    it('hands it off once what the person approved is in the base, saying why the check passed', async () => {
      // The forge squash-merged the branch as it was pushed, on the server.
      git('checkout', '-q', 'main');
      git('merge', '-q', '--squash', `origin/${BRANCH}`);
      git('commit', '-q', '-m', 'Regar (#12)');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      // The commit it landed as holds the approved work (a squash of it): that is what is written.
      const landed = git('rev-parse', '--short', 'main');
      git('checkout', '-q', BRANCH);
      expect((await otea('update', 'CAM-1', '--field', `Commit en main=${landed}`)).code).toBe(0);

      const handed = await land();
      expect(handed.err).toBe('');
      expect(handed.code).toBe(0);
      expect(handed.out).toContain(
        `${BRANCH} holds commits origin/${BRANCH} never got, but what the person approved is in origin/main already, so they need no push: never push a merged branch to pass a check.`,
      );
    });

    it('still refuses it while what the person approved is not in the base', async () => {
      const refused = await land();
      expect(refused.code).toBe(8);
      expect(refused.err).toContain(`${BRANCH} holds commits origin/${BRANCH} never got`);
    });
  });

  // P1-R3-1: on probe/badge, an agent set Rama to another open item's branch and handed off; the
  // review would have read that item's work, and an approval would have kept its tip.
  describe('of a Rama that is not the work it hands off', () => {
    const OTHER = 'cambio/2-otro';
    const doing = (id: string) => {
      const project = openProject(repo.dir);
      try {
        const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
          ({ name }) => name === 'Hacerlo',
        );
        if (!doit) throw new Error('no Hacerlo');
        updateItemState(
          project.db,
          id,
          stateOf({ step: doit.id, phase: 'doing' }),
          '2026-11-19T10:00:00Z',
        );
      } finally {
        project.db.close();
      }
    };

    it('refuses a Rama this checkout is not on, saying which branch it is on', async () => {
      git('checkout', '-q', '-b', 'probe/badge');

      const refused = await handoff();
      expect(refused.code).toBe(8);
      expect(refused.err).toContain(
        `CAM-1 not handed off: Rama names ${BRANCH}, but this checkout is on probe/badge, so the review would read a branch other than the one you worked on. Hand off from the checkout of ${BRANCH} (git switch ${BRANCH}), or set Rama to the branch that holds the work, otea update CAM-1 --field "Rama=probe/badge", then hand it off again: once handed off, Rama is frozen while it is reviewed.`,
      );
      git('checkout', '-q', BRANCH);
      expect((await handoff()).code).toBe(0);
    });

    it('never suggests the base as Rama when the checkout is on it', async () => {
      git('checkout', '-q', 'main');

      const refused = await handoff();
      expect(refused.code).toBe(8);
      expect(refused.err).toContain(
        `Rama names ${BRANCH}, but this checkout is on main, so the review would read a branch other than the one you worked on. Hand off from the checkout of ${BRANCH} (git switch ${BRANCH}), then hand it off again`,
      );
      expect(refused.err).not.toContain('Rama=main');
    });

    it('refuses a Rama another open item named first, naming that item', async () => {
      await otea(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Podar',
        '--field',
        'Qué quiero=y',
        '--field',
        `Rama=${OTHER}`,
      );
      git('checkout', '-q', '-b', OTHER);
      change('d.txt', 'podar\n');
      expect((await otea('update', 'CAM-1', '--field', `Rama=${OTHER}`)).code).toBe(0);

      const refused = await handoff();
      expect(refused.code).toBe(8);
      expect(refused.err).toContain(
        `CAM-1 not handed off: Rama names ${OTHER}, the branch CAM-2 (Podar, open) named first, so the review would read CAM-2's work and an approval would keep its tip. Each item works on its own branch: set Rama to the branch that holds CAM-1's work, otea update CAM-1 --field "Rama=<branch>", then hand it off again: once handed off, Rama is frozen while it is reviewed.`,
      );
    });

    it("leaves the first item's handoff alone when another names its branch later", async () => {
      await otea(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Podar',
        '--field',
        'Qué quiero=y',
        '--field',
        `Rama=${OTHER}`,
      );
      doing('CAM-2');
      expect((await otea('update', 'CAM-2', '--field', `Rama=${BRANCH}`)).code).toBe(0);

      expect((await handoff()).code).toBe(0);
      expect((await otea('claim', 'CAM-2')).code).toBe(0);
      const refused = await otea('handoff', 'CAM-2', '--note', 'podar');
      expect(refused.code).toBe(8);
      expect(refused.err).toContain(
        `Rama names ${BRANCH}, the branch CAM-1 (Regar, open) named first`,
      );
    });

    it('takes a branch a closed item named', async () => {
      await otea(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Podar',
        '--field',
        'Qué quiero=y',
        '--field',
        `Rama=${BRANCH}`,
      );
      const project = openProject(repo.dir);
      try {
        updateItemState(project.db, 'CAM-2', 'dropped', '2026-11-19T10:00:00Z');
      } finally {
        project.db.close();
      }
      expect((await otea('update', 'CAM-1', '--field', 'Rama=cambio/1-regar')).code).toBe(0);

      expect((await handoff()).code).toBe(0);
    });

    // The server runs in the checkout its session started in, so it never learns where the agent
    // is: it asks git whether any checkout of the repository (the main one, or a worktree) holds
    // the branch (P8-F1).
    const overMcp = async (): Promise<{ isError?: boolean; text: string }> => {
      const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'quill', warn: () => {} });
      const client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
      try {
        const reply = (await client.callTool({
          name: 'handoff',
          arguments: { id: 'CAM-1', note: 'regar' },
        })) as { isError?: boolean; content: { text: string }[] };
        return { ...(reply.isError ? { isError: true } : {}), text: reply.content[0]?.text ?? '' };
      } finally {
        await client.close();
      }
    };

    it('refuses over MCP a Rama no checkout of the repository has checked out, as the CLI does', async () => {
      for (const on of ['probe/badge', 'main']) {
        git('checkout', '-q', ...(on === 'main' ? [] : ['-b']), on);
        const reply = await overMcp();
        expect(reply.isError, reply.text).toBe(true);
        expect(reply.text).toContain(
          `Rama names ${BRANCH}, but no checkout of this repository is on it`,
        );
        expect(reply.text).toContain(`this one is on ${on}`);
        expect(reply.text).toContain(`git switch ${BRANCH}`);
      }
      git('checkout', '-q', BRANCH);
      const handed = await overMcp();
      expect(handed.isError, handed.text).toBeFalsy();
    });

    // A subagent in a worktree of its own calls its parent's MCP server, which runs in the parent's
    // checkout: there, the branch checked out tells nothing of the subagent's work, but its own
    // worktree holds the branch.
    it('takes over MCP a Rama that a worktree of the repository has checked out', async () => {
      git('checkout', '-q', '-b', 'probe/badge');
      const parent = mkdtempSync(join(tmpdir(), 'otea-worktree-'));
      try {
        git('worktree', 'add', '-q', join(parent, 'sub'), BRANCH);
        const handed = await overMcp();
        expect(handed.isError, handed.text).toBeFalsy();
      } finally {
        git('worktree', 'remove', '--force', join(parent, 'sub'));
        rmSync(parent, { recursive: true, force: true, maxRetries: 10 });
      }
    });

    // A worktree whose folder was deleted still lists the branch until git prunes it: nobody works
    // there any more, so it must not stand for a checkout of the branch.
    it('refuses over MCP a Rama only a worktree whose folder is gone has checked out', async () => {
      git('checkout', '-q', '-b', 'probe/badge');
      const parent = mkdtempSync(join(tmpdir(), 'otea-worktree-'));
      try {
        git('worktree', 'add', '-q', join(parent, 'sub'), BRANCH);
        rmSync(join(parent, 'sub'), { recursive: true, force: true, maxRetries: 10 });
        expect(git('worktree', 'list', '--porcelain')).toContain(`branch refs/heads/${BRANCH}`);
        const reply = await overMcp();
        expect(reply.isError, reply.text).toBe(true);
        expect(reply.text).toContain('no checkout of this repository is on it');
      } finally {
        rmSync(parent, { recursive: true, force: true, maxRetries: 10 });
      }
    });

    it('takes over MCP a repository whose checkout is detached, as the CLI does', async () => {
      git('checkout', '-q', '--detach');
      const handed = await overMcp();
      expect(handed.isError, handed.text).toBeFalsy();
    });
  });
});

// P7-8: no board whose steps change code lets an approval close an item while its code lives only on
// a branch never pushed. One with no land step after the review, whose Rama is meant for main, closes
// on the approval: the handoff asks for the push first, as it does for commits the remote never got.
describe('a handoff of a branch never pushed, on a board whose approval closes the item', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const BRANCH = 'cambio/1-regar';

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--template', 'none');
    declareProfiles(repo.dir, 'quill');
    // Cambios without Integrar: Hacerlo's approval closes the item.
    const def = instantiate(requireTemplate('changes'), 'es', {}, sequenceIds());
    const doit = def.steps.find(({ name }) => name === 'Hacerlo');
    if (!doit) throw new Error('no Hacerlo');
    def.steps = def.steps.filter(({ name }) => name !== 'Integrar');
    for (const part of Object.values(def.parts))
      if (part.guard) part.guard = { ...part.guard, push: [doit.id] };
    const project = openProject(repo.dir);
    try {
      publishAs(project, def, 'bcam');
    } finally {
      project.db.close();
    }
    await otea('create', '--collection', 'Cambios', '--title', 'Regar', '--field', 'Qué quiero=x');
    await otea('update', 'CAM-1', '--field', `Rama=${BRANCH}`);
    writeFileSync(join(repo.dir, 'a.txt'), 'root\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'root');
    git('branch', '-M', 'main');
    git('checkout', '-q', '-b', BRANCH);
    writeFileSync(join(repo.dir, 'b.txt'), 'regar\n');
    git('add', 'b.txt');
    git('commit', '-q', '-m', 'regar');
    git('remote', 'add', 'origin', 'https://example.invalid/regar.git');
    const opened = openProject(repo.dir);
    try {
      const state = stateOf({ step: doit.id, phase: 'doing' });
      updateItemState(opened.db, 'CAM-1', state, '2026-11-19T10:00:00Z');
    } finally {
      opened.db.close();
    }
    writeFileSync(join(repo.dir, 'regar.diff'), 'diff --git a/b.txt b/b.txt\n+regar\n');
    expect((await otea('claim', 'CAM-1')).code).toBe(0);
    expect((await otea('attach', 'CAM-1', 'regar.diff')).code).toBe(0);
  });

  afterEach(() => repo.remove());

  it('refuses it until the branch is pushed', async () => {
    const refused = await otea('handoff', 'CAM-1', '--note', 'regar');

    expect(refused.code).toBe(8);
    expect(refused.err).toContain(
      `CAM-1 not handed off: ${BRANCH} was never pushed to origin, and the approval of Hacerlo closes CAM-1, so it would be Done with its code only on this machine. Push it first (git push -u origin ${BRANCH}), then hand it off again: once handed off, Rama is frozen while it is reviewed.`,
    );
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
    expect((await otea('handoff', 'CAM-1', '--note', 'regar')).code).toBe(0);
  });
});
