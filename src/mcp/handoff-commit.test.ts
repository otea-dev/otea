import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { COMMANDS } from '../cli/commands.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { createMcpServer } from './server.ts';

type Reply = { isError?: boolean; content: { type: string; text: string }[] };

// An agent that works over MCP: the server runs where the session started, which is usually the
// person's own checkout. `handoff { commit }` must never commit, stage or push anything of theirs: it
// acts only on the item's own copy, found by the item's branch.
describe('handoff { commit } over MCP never touches the person’s checkout', () => {
  let repo: TempRepo;
  let origin: string;
  let client: Client;
  let id: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as Reply;
  const state = () => {
    const project = openProject(repo.dir);
    try {
      return getItem(project, id);
    } finally {
      project.db.close();
    }
  };
  // The person's own work: one file changed, one staged, one new.
  const persons = () => {
    writeFileSync(join(repo.dir, 'shared.txt'), 'the person is editing this\n');
    writeFileSync(join(repo.dir, 'staged.txt'), 'staged by the person\n');
    git(repo.dir, 'add', 'staged.txt');
    mkdirSync(join(repo.dir, 'src'), { recursive: true });
    writeFileSync(join(repo.dir, 'src', 'mine.txt'), 'not committed yet\n');
    return {
      head: git(repo.dir, 'rev-parse', 'HEAD'),
      status: git(repo.dir, 'status', '--porcelain'),
      staged: git(repo.dir, 'diff', '--cached', '--name-only'),
      branch: git(repo.dir, 'branch', '--show-current'),
      remote: git(repo.dir, 'ls-remote', '--heads', origin),
    };
  };
  const untouched = (before: ReturnType<typeof persons>) => {
    expect(git(repo.dir, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(git(repo.dir, 'status', '--porcelain')).toBe(before.status);
    expect(git(repo.dir, 'diff', '--cached', '--name-only')).toBe(before.staged);
    expect(git(repo.dir, 'branch', '--show-current')).toBe(before.branch);
    expect(git(repo.dir, 'ls-remote', '--heads', origin)).toBe(before.remote);
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git(repo.dir, 'config', 'core.autocrlf', 'false');
    // The command commits as whoever works there: a computer with no identity of its own (CI) has none.
    git(repo.dir, 'config', 'user.name', 't');
    git(repo.dir, 'config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    git(repo.dir, 'add', 'shared.txt');
    git(repo.dir, 'commit', '-q', '-m', 'first');
    git(repo.dir, 'branch', '-M', 'main');
    git(repo.dir, 'remote', 'add', 'origin', origin);
    git(repo.dir, 'push', '-q', '-u', 'origin', 'main');
    const as = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const created = await as(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'over mcp',
      '--field',
      'Qué quiero=otro puerto',
      '--json',
    );
    id = JSON.parse(created.out).id as string;
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
    await as('claim', id);
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'quill', warn: () => {} });
    client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
  }, 120_000);

  afterEach(async () => {
    await client.close();
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  const hand = () =>
    call('handoff', {
      id,
      note: 'cambié el puerto; probé con curl; nada más',
      commit: '',
      push: true,
    });

  it('with the person on the base and the item’s Branch empty: refused, nothing of theirs touched', async () => {
    const before = persons();

    const reply = await hand();

    expect(reply.isError).toBe(true);
    expect(reply.content[0]?.text).toContain('has no Rama');
    untouched(before);
    expect(String(state().fields.Rama ?? '')).toBe('');
  }, 60_000);

  it('with the person on a branch of their own and the item’s Branch empty: it adopts none and pushes none', async () => {
    git(repo.dir, 'switch', '-q', '-c', 'feature/mine');
    const before = persons();

    const reply = await hand();

    expect(reply.isError).toBe(true);
    untouched(before);
    expect(String(state().fields.Rama ?? '')).toBe('');
    expect(git(repo.dir, 'ls-remote', '--heads', origin)).not.toContain('feature/mine');
  }, 60_000);

  it('with the item’s Branch checked out in their checkout: refused', async () => {
    const as = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await as('update', id, '--field', 'Rama=cambio/over-mcp');
    git(repo.dir, 'switch', '-q', '-c', 'cambio/over-mcp');
    const before = persons();

    const reply = await hand();

    expect(reply.isError).toBe(true);
    expect(reply.content[0]?.text).toContain('checked out in the main checkout');
    untouched(before);
  }, 60_000);

  it.each(['master', 'develop'])(
    'refuses its own worktree on %s, a branch known to be nobody’s to work on',
    async (branch) => {
      if (branch === 'develop') {
        git(repo.dir, 'push', '-q', 'origin', 'main:refs/heads/develop');
        git(repo.dir, 'remote', 'set-head', 'origin', branch);
      }
      await cliAt(repo.dir, { OTEA_AGENT: 'quill' })('update', id, '--field', `Rama=${branch}`);
      const copy = join(repo.dir, '.otea', 'worktrees', id);
      git(repo.dir, 'worktree', 'add', '-q', '-b', branch, copy, 'main');
      writeFileSync(join(copy, 'shared.txt'), 'the agent’s work\n');
      const head = git(copy, 'rev-parse', 'HEAD');

      const reply = await hand();

      expect(reply.isError).toBe(true);
      expect(reply.content[0]?.text).toContain('protected or default');
      expect(git(copy, 'rev-parse', 'HEAD')).toBe(head);
    },
    60_000,
  );

  it('works the item’s own copy, found by its branch, and leaves their checkout as it was', async () => {
    const as = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await as('update', id, '--field', 'Rama=cambio/over-mcp');
    const copy = join(repo.dir, '.otea', 'worktrees', id);
    git(repo.dir, 'worktree', 'add', '-q', '-b', 'cambio/over-mcp', copy, 'main');
    writeFileSync(join(copy, 'shared.txt'), 'the agent’s work\n');
    const before = persons();

    const reply = await hand();

    expect(reply.isError, reply.content[0]?.text).toBeFalsy();
    expect(git(copy, 'log', '-1', '--format=%s')).toBe('over mcp');
    expect(git(copy, 'status', '--porcelain')).toBe('');
    expect(git(repo.dir, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(git(repo.dir, 'status', '--porcelain')).toBe(before.status);
    expect(git(repo.dir, 'diff', '--cached', '--name-only')).toBe(before.staged);
    expect(git(repo.dir, 'ls-remote', '--heads', origin)).toContain('refs/heads/cambio/over-mcp');
  }, 60_000);
});
