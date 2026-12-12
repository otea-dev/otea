import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { COMMANDS } from '../cli/commands.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { createMcpServer } from './server.ts';

const SLOW = { timeout: 120_000 };

// Over MCP the server runs in the folder its session started in, which is not where the agent
// works: its item's branch is checked out in a worktree of its own. The check that nothing is left
// uncommitted looks where the branch is, never at the folder the session started in: the agent's
// real changes are seen, and the person's own files in the main checkout are none of its business.
describe('handoff no_changes over MCP, with the branch in a worktree', () => {
  let repo: TempRepo;
  let origin: string;
  let aside: string;
  let tree: string;
  let client: Client;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  const handOff = async () => {
    const reply = (await client.callTool({
      name: 'handoff',
      arguments: {
        as: 'quill',
        id: 'CAM-1',
        note: 'ya estaba bien',
        no_changes: 'the port was already 4400',
      },
    })) as { isError?: boolean; content: { text: string }[] };
    return { failed: reply.isError === true, text: reply.content[0]?.text ?? '' };
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    aside = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-tree-')));
    tree = join(aside, 'puerto');
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    const person = cliAt(repo.dir);
    await person('init', '--local', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git(repo.dir, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    git(repo.dir, 'add', 'shared.txt');
    git(repo.dir, 'commit', '-q', '-m', 'shared');
    git(repo.dir, 'branch', '-M', 'main');
    git(repo.dir, 'remote', 'add', 'origin', origin);
    git(repo.dir, 'push', '-q', '-u', 'origin', 'main');

    const agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const created = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'puerto',
      '--field',
      'Qué quiero=¿Ya está bien el puerto?',
      '--field',
      'Rama=cambio/puerto',
    );
    expect(created.code, created.err).toBe(0);
    const project = openProject(repo.dir);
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
    expect((await agent('claim', 'CAM-1')).code).toBe(0);
    // The agent's own worktree, where the branch is checked out; the session starts in repo.dir.
    git(repo.dir, 'worktree', 'add', '-q', '-b', 'cambio/puerto', tree, 'main');
    git(tree, 'push', '-q', 'origin', 'cambio/puerto');

    const server = createMcpServer(COMMANDS, { json: true, cwd: repo.dir, warn: () => {} });
    client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
  }, 120_000);

  afterEach(async () => {
    await client.close();
    // The linked worktree goes before the repo that holds it.
    try {
      git(repo.dir, 'worktree', 'remove', '--force', tree);
    } catch {}
    rmSync(aside, { recursive: true, force: true, maxRetries: 10 });
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  it('refuses while the worktree of the branch holds a change nobody committed', SLOW, async () => {
    writeFileSync(join(tree, 'port.txt'), '4400\n');

    const handed = await handOff();

    expect(handed.failed).toBe(true);
    expect(handed.text).toContain('port.txt');
    expect(handed.text).toMatch(/uncommitted/);
  });

  it('is not held back by the person’s own files in the main checkout', SLOW, async () => {
    writeFileSync(join(repo.dir, 'notes-of-the-person.txt'), 'mine\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'edited by the person\n');

    const handed = await handOff();

    expect(handed.failed, handed.text).toBe(false);
  });
});
