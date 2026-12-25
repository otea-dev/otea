import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { endProcess, waitBeat } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { restartItem } from '../app/restart.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, seedOnce, type TempRepo } from './testing.ts';

const HUMAN = { kind: 'human', name: 'human' } as const;

// The handover tells the facts (0.33, part A). A worker may not read the conversation, so show and
// next give it the person's words of the turn its item came from, themselves. An item another agent
// held before says who had it, when, how that ended, and what stands in its copy now.
describe('the handover to a worker', () => {
  let repo: TempRepo;
  let otea: Cli;

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  const seeded = seedOnce(async (_cli, dir) => {
    const person = cliAt(dir);
    await person('init', '--local', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(dir, 'sol', 'quill', 'wren');
    git(dir, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(dir, '.gitignore'), '.otea/\n');
    writeFileSync(join(dir, 'styles.css'), 'a {}\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'first');
    git(dir, 'branch', '-M', 'main');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
  }, 120_000);

  afterEach(() => repo.remove());

  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inProject = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const person = (text: string, replyTo?: number) =>
    inProject(
      (project) =>
        postPersonMessage(project, {
          text,
          files: [],
          ...(replyTo === undefined ? {} : { replyTo }),
        }).message,
    );
  const create = async (title: string, ...more: string[]) => {
    const done = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      '--field',
      'Cómo lo valido=npm test',
      '--field',
      'Clase de cambio=Otro',
      '--as',
      'sol',
      '--json',
      ...more,
    );
    return JSON.parse(done.out).id as string;
  };
  const copyOf = (id: string) => join(repo.dir, '.otea', 'worktrees', id);

  describe('the person’s words of the turn', () => {
    const words = 'Make the header blue.\n  Keep otea wait --since 3 as it is, please.';

    it('reach the worker whole, as typed, with no command it is refused', async () => {
      const sent = person(words);
      person('unrelated: also think about the logo');
      const id = await create('Blue header', '--from-message', String(sent.id));
      // A later message is a turn of its own, even as a reply: the item did not come from it.
      person('and another thing entirely', sent.id);

      for (const out of [
        (await ok('show', id, '--as', 'quill')).out,
        (await ok('next', '--claim', '--as', 'quill')).out,
      ]) {
        expect(out).toContain('  Make the header blue.\n    Keep otea wait --since 3 as it is');
        expect(out).not.toContain('another thing');
        expect(out).not.toContain('logo');
        expect(out).not.toContain('otea conversation');
      }
    });

    it('are cut at a stated limit, said so, with a command that gives the worker the rest', async () => {
      const sent = person(`${'long words '.repeat(400)}THE END`);
      const id = await create('A long one', '--from-message', String(sent.id));

      const { out } = await ok('show', id, '--as', 'quill');

      expect(out).not.toContain('THE END');
      expect(out).toContain(
        `cut at 1500 of 4407 characters; all of it: otea show ${id} --full --as quill`,
      );
      expect((await ok('show', id, '--full', '--as', 'quill')).out).toContain('THE END');
    });

    it('leave the assistant its command', async () => {
      const sent = person(words);
      const id = await create('Blue header', '--from-message', String(sent.id));

      const { out } = await ok('show', id, '--as', 'sol');

      expect(out).toContain('Read the turn with otea conversation --since');
    });

    it('come the same over MCP, never rewritten into tool calls', async () => {
      const sent = person(words);
      const id = await create('Blue header', '--from-message', String(sent.id));
      const server = createMcpServer(COMMANDS, {
        cwd: repo.dir,
        agent: 'quill',
        warn: () => {},
      });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'codex', version: '1' });
      await server.connect(serverSide);
      await client.connect(clientSide);
      try {
        const shown = await client.callTool({ name: 'show', arguments: { id } });
        const text = JSON.stringify(shown.content);
        expect(text).toContain('Keep otea wait --since 3 as it is');
        expect(text).not.toContain('otea conversation');
      } finally {
        await client.close();
      }
    });
  });

  describe('an item another agent held before', () => {
    // quill takes it, commits once, leaves a file half changed, and stops.
    const halfDone = async () => {
      const id = await create('Blue header');
      await ok('next', '--claim', '--copy', '--as', 'quill');
      const tree = copyOf(id);
      writeFileSync(join(tree, 'header.css'), 'h1 {}\n');
      git(tree, 'add', '-A');
      git(tree, 'commit', '-q', '-m', 'Add the header');
      writeFileSync(join(tree, 'styles.css'), 'a { color: blue }\n');
      return id;
    };
    const UTC = '\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC';
    const COPY =
      /Its copy \(.+\) now: 1 file with uncommitted changes \(styles\.css\); 1 commit over main, the last «Add the header»\./;

    it('says nothing of it to the first agent, nor to the same one that takes it again', async () => {
      const id = await create('Blue header');
      const first = await ok('next', '--claim', '--as', 'quill');
      await ok('release', id, '--as', 'quill');
      const again = await ok('claim', id, '--as', 'quill');
      const shown = await ok('show', id, '--as', 'quill');

      for (const { out } of [first, again, shown]) expect(out).not.toContain('Held before');
    });

    it('tells next, claim and show who had it, how it ended and what stands in the copy', async () => {
      const id = await halfDone();
      await ok('release', id, '--as', 'quill');
      const held = new RegExp(`Held before by quill, ${UTC} to ${UTC}; ended: released\\.`);

      const before = await ok('show', id, '--as', 'wren');
      const next = await ok('next', '--claim', '--as', 'wren');
      const claim = await ok('claim', id, '--as', 'wren');
      const shown = await ok('show', id, '--as', 'wren');

      for (const { out } of [before, next, claim, shown]) {
        expect(out).toMatch(held);
        expect(out).toMatch(COPY);
      }
      const data = JSON.parse((await ok('claim', id, '--as', 'wren', '--json')).out);
      expect(data.handover).toMatchObject({ holder: 'quill' });
    }, 60_000);

    it('says a session that ended, when the item is taken over', async () => {
      const id = await halfDone();
      inProject((project) => {
        waitBeat(project.db, { agent: 'quill', channel: 'cli', waiter: process.pid }).run();
        endProcess(project.db, process.pid);
      });

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toMatch(
        new RegExp(
          `Held before by quill, from ${UTC}; ended: its session had ended when it was taken over at ${UTC}\\.`,
        ),
      );
      expect(claim.out).toMatch(COPY);
    }, 60_000);

    it('says a lease that ran out, and when', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--ttl', '1s', '--as', 'quill');
      await new Promise((resolve) => setTimeout(resolve, 1100));

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toMatch(
        new RegExp(`Held before by quill, ${UTC} to ${UTC}; ended: its lease ran out\\.`),
      );
    });

    it('says the person freed it', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--ttl', '1s', '--as', 'quill');
      await new Promise((resolve) => setTimeout(resolve, 1100));
      inProject((project) => restartItem(project, { id, actor: HUMAN, channel: 'ui' }));

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toMatch(
        /Held before by quill, .+; ended: the person put it back in the queue\./,
      );
    });

    it('names a few of many files, and counts the rest', async () => {
      const id = await halfDone();
      for (let at = 1; at <= 8; at++) writeFileSync(join(copyOf(id), `new-${at}.txt`), 'x');
      await ok('release', id, '--as', 'quill');

      const { out } = await ok('claim', id, '--as', 'wren');

      expect(out).toMatch(/9 files with uncommitted changes \([^)]+ and 4 more\)/);
    }, 60_000);

    it('says what git could not read, and takes the item all the same', async () => {
      const id = await halfDone();
      await ok('release', id, '--as', 'quill');
      const gitDir = readFileSync(join(copyOf(id), '.git'), 'utf8')
        .replace('gitdir:', '')
        .trim();
      writeFileSync(join(gitDir, 'index'), 'not an index');

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toContain('Held before by quill');
      expect(claim.out).toContain('uncommitted changes could not be read');
    }, 60_000);
  });
});
