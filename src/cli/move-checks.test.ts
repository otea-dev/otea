import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { createMcpServer } from '../mcp/server.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// No way into a review skips the checks the person accepted: `otea move` (the command and the MCP
// tool are one) is a handoff when an agent moves an item from its step into the review, and where
// Otea runs the checks it is refused the same way; and when Otea cannot tell whether the checks are
// needed it refuses with its reason, it never lets the handoff through unchecked.
const person = { kind: 'human' as const, name: 'human' };

describe('a way into a review that is not the handoff', () => {
  let repo: TempRepo;
  let agent: Cli;
  let id: string;
  let tree: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const inReview = () => project((p) => getItem(p, id).state).includes('__review');

  beforeEach(async () => {
    repo = tempGitRepo();
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git(repo.dir, 'config', 'user.name', 't');
    git(repo.dir, 'config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    writeFileSync(
      join(repo.dir, 'check.mjs'),
      "import { readFileSync } from 'node:fs';\nif (readFileSync('shared.txt', 'utf8') !== 'two\\n') { console.error('FAIL shared.txt is not two'); process.exit(1); }\n",
    );
    git(repo.dir, 'add', '-A');
    git(repo.dir, 'commit', '-q', '-m', 'first');
    git(repo.dir, 'branch', '-M', 'main');
    project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const created = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=que diga dos',
      '--json',
    );
    id = JSON.parse(created.out).id as string;
    project((p) => {
      const found = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        p.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    });
    const claimed = await agent('next', '--collection', 'Cambios', '--claim', '--copy');
    tree = /Your copy: (.+?) \(branch/.exec(claimed.out)?.[1] ?? '';
    expect(tree, claimed.out + claimed.err).not.toBe('');
    mkdirSync(join(tree, 'node_modules'), { recursive: true });
    // A commit that fails the accepted check: whoever hands it in must be stopped by it.
    writeFileSync(join(tree, 'shared.txt'), 'three\n');
    git(tree, 'add', '-A');
    git(tree, 'commit', '-q', '-m', 'the change');
    // Everything the step asks, so that the only thing between the item and its review is the checks.
    const diff = join(tree, '..', `${id}.diff`);
    writeFileSync(diff, git(tree, 'diff', '--no-color', 'main...HEAD'));
    const mine = cliAt(tree, { OTEA_AGENT: 'quill' });
    expect((await mine('attach', id, diff)).code).toBe(0);
    const filled = await mine(
      'update',
      id,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    expect(filled.code, filled.err).toBe(0);
  }, 120_000);

  afterEach(() => repo.remove());

  it('is refused by move too: the item stays at its step and the words name the handoff', async () => {
    const moved = await cliAt(tree, { OTEA_AGENT: 'quill' })(
      'move',
      id,
      'Hacerlo (in review)',
      '--reason',
      'lo cambié; probé; nada más',
    );
    expect(moved.code, `${moved.out}${moved.err}`).not.toBe(0);
    expect(moved.err).toContain('otea handoff');
    expect(moved.err).toContain('checks');
    expect(inReview()).toBe(false);
    expect(project((p) => selectEvents(p.db, id).some(({ type }) => type === 'checks_run'))).toBe(
      false,
    );
  }, 120_000);

  it('refuses a handoff whose need for checks could not be judged, with the reason, and hands nothing in', async () => {
    // The accepted checks cannot be read: that is no «none are needed».
    project((p) => p.db.exec("UPDATE checks_config SET config = '{not json'"));
    const refused = await cliAt(tree, { OTEA_AGENT: 'quill' })(
      'handoff',
      id,
      '--note',
      'lo cambié; probé; nada más',
    );
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('checks');
    expect(refused.err).toContain('Nothing was handed in');
    expect(inReview()).toBe(false);
  }, 120_000);
});

// A hand-in written with only the options of the one command (--attach, --shot, --field, --effort,
// --impact, --reply) and no --commit is a hand-in all the same: the accepted checks run on its commit.
describe('a handoff with options and no --commit', () => {
  let repo: TempRepo;
  let id: string;
  let tree: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    const agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git(repo.dir, 'config', 'core.autocrlf', 'false');
    git(repo.dir, 'config', 'user.name', 't');
    git(repo.dir, 'config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    writeFileSync(
      join(repo.dir, 'check.mjs'),
      "import { readFileSync } from 'node:fs';\nif (readFileSync('shared.txt', 'utf8') !== 'two\\n') { console.error('FAIL'); process.exit(1); }\n",
    );
    git(repo.dir, 'add', '-A');
    git(repo.dir, 'commit', '-q', '-m', 'first');
    git(repo.dir, 'branch', '-M', 'main');
    project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const created = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=que diga dos',
      '--json',
    );
    id = JSON.parse(created.out).id as string;
    project((p) => {
      const found = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        p.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    });
    const claimed = await agent('next', '--collection', 'Cambios', '--claim', '--copy');
    tree = /Your copy: (.+?) \(branch/.exec(claimed.out)?.[1] ?? '';
    expect(tree, claimed.out + claimed.err).not.toBe('');
    mkdirSync(join(tree, 'node_modules'), { recursive: true });
    writeFileSync(join(tree, 'shared.txt'), 'three\n');
    git(tree, 'add', '-A');
    git(tree, 'commit', '-q', '-m', 'the change');
    const diff = join(tree, '.otea', 'tmp', id, 'changes.diff');
    mkdirSync(join(tree, '.otea', 'tmp', id), { recursive: true });
    writeFileSync(diff, git(tree, 'diff', '--no-color', 'main...HEAD'));
    expect((await cliAt(tree, { OTEA_AGENT: 'quill' })('attach', id, diff)).code).toBe(0);
    const filled = await cliAt(tree, { OTEA_AGENT: 'quill' })(
      'update',
      id,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    expect(filled.code, filled.err).toBe(0);
  }, 120_000);

  afterEach(() => repo.remove());

  const inReview = () => project((p) => getItem(p, id).state).includes('__review');

  it('is checked all the same over MCP, with effort and no commit', async () => {
    const server = createMcpServer(COMMANDS, { cwd: tree, agent: 'quill', warn: () => {} });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const reply = (await client.callTool({
        name: 'handoff',
        arguments: { id, note: 'lo cambié; probé; nada más', effort: 'pequeño' },
      })) as { isError?: boolean; content: { text: string }[] };
      expect(reply.isError).toBe(true);
      expect(reply.content[0]?.text).toContain('Not handed in: tests (node check.mjs) failed');
      expect(inReview()).toBe(false);
    } finally {
      await client.close();
    }
  }, 120_000);

  it.each([
    ['--effort', 'pequeño'],
    ['--impact', 'media'],
    ['--field', 'Esfuerzo=pequeño'],
    ['--attach', 'x'],
  ])(
    'is checked all the same with %s: a check that fails stops it',
    async (flag, value) => {
      const file = join(tree, '.otea', 'tmp', id, 'changes.diff');
      const refused = await cliAt(tree, { OTEA_AGENT: 'quill' })(
        'handoff',
        id,
        '--note',
        'lo cambié; probé; nada más',
        flag,
        flag === '--attach' ? file : value,
      );
      expect(refused.code, `${refused.out}${refused.err}`).not.toBe(0);
      expect(refused.err).toContain('Not handed in: tests (node check.mjs) failed');
      expect(inReview()).toBe(false);
    },
    120_000,
  );
});
