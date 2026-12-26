import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { handoverOf } from '../app/handover.ts';
import { claimItem } from '../app/leases.ts';
import { sendBackItem } from '../app/next.ts';
import { endProcess, waitBeat } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { answerQuestion } from '../app/questions.ts';
import { restartItem, undoRelease } from '../app/restart.ts';
import { createMcpServer } from '../mcp/server.ts';
import { clearLease } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, seedOnce, type TempRepo } from './testing.ts';

const HUMAN = { kind: 'human', name: 'human' } as const;
const QUILL = { kind: 'agent', name: 'quill' } as const;
// A session over MCP declares its profile before next offers it work.
const DECLARED = { model: 'claude-opus-5-5', effort: 'high' };

// The handover tells the facts (0.33, part A). A worker may not read the conversation, so show and
// next give the holder of an item the person's words of the turn it came from, themselves. An item
// another agent held before says who had it, when, how that ended, and what stands in its copy now.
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
    git(dir, 'config', 'user.name', 't');
    git(dir, 'config', 'user.email', 't@t');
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
  const lapse = () => new Promise((resolve) => setTimeout(resolve, 1100));
  const overMcp = async (agent: string, name: string, args: Record<string, unknown>) => {
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent, warn: () => {} });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'codex', version: '1' });
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const done = await client.callTool({ name, arguments: args });
      return (done.content as { text: string }[]).map(({ text }) => text).join('\n');
    } finally {
      await client.close();
    }
  };

  describe('the person’s words of the turn', () => {
    const words = 'Make the header blue.\n  Keep otea wait --since 3 as it is, please.';
    const BLOCK = '  Make the header blue.\n    Keep otea wait --since 3 as it is';
    const COMMAND = 'Read the turn with otea conversation --since';

    it('reach the holder whole, as typed, with no command it is refused', async () => {
      const sent = person(words);
      person('unrelated: also think about the logo');
      const id = await create('Blue header', '--from-message', String(sent.id));
      // A later message is a turn of its own, even as a reply: the item did not come from it.
      person('and another thing entirely', sent.id);

      for (const out of [
        (await ok('next', '--claim', '--as', 'quill')).out,
        (await ok('show', id, '--as', 'quill')).out,
      ]) {
        expect(out).toContain(BLOCK);
        expect(out).not.toContain('another thing');
        expect(out).not.toContain('logo');
        expect(out).not.toContain('otea conversation');
      }
      expect((await ok('claim', id, '--as', 'quill')).out).toContain(BLOCK);
    });

    it('are not given to an agent that does not hold the item, not even with --full', async () => {
      const sent = person(words);
      const id = await create('Blue header', '--from-message', String(sent.id));
      await ok('claim', id, '--as', 'quill');

      for (const full of [[], ['--full']]) {
        const { out } = await ok('show', id, '--as', 'wren', ...full);
        expect(out).toContain(`message ${sent.id} (request): "Make the header blue."`);
        expect(out).not.toContain('Keep otea wait');
        expect(out).not.toContain('otea conversation');
      }
      const data = JSON.parse((await ok('show', id, '--as', 'wren', '--json')).out);
      expect(JSON.stringify(data.fromMessages)).not.toContain('Keep otea wait');
    });

    it('leave a reader with no name, and the assistant, their line and its command', async () => {
      const sent = person(words);
      const id = await create('Blue header', '--from-message', String(sent.id));
      const line = `Asked in the conversation, message ${sent.id} (request): "Make the header blue.". ${COMMAND} ${sent.id - 1}.`;

      expect((await cliAt(repo.dir)('show', id)).out).toContain(line);
      expect((await ok('show', id, '--as', 'sol')).out).toContain(line);
    });

    it('are cut at a stated limit, said so, with a command that gives the holder the rest', async () => {
      const sent = person(`${'long words '.repeat(400)}THE END`);
      const id = await create('A long one', '--from-message', String(sent.id));
      await ok('claim', id, '--as', 'quill');

      const { out } = await ok('show', id, '--as', 'quill');

      expect(out).not.toContain('THE END');
      expect(out).toContain(
        `cut at 1500 of 4407 characters; all of it: otea show ${id} --full --as quill`,
      );
      expect((await ok('show', id, '--full', '--as', 'quill')).out).toContain('THE END');
    });

    // The record ties an item to a turn by inference too: made after it began and linked in a reply.
    it('are given whole only for the turn the item was made from, never an inferred one', async () => {
      const sent = person(words);
      const id = await create('Something else');
      await ok(
        ...['say', 'Made it.', '--reply-to', String(sent.id), '--request'],
        ...['--links', id, '--as', 'sol'],
      );

      const claim = await ok('claim', id, '--as', 'quill');
      const shown = await ok('show', id, '--full', '--as', 'quill');

      for (const { out } of [claim, shown]) {
        expect(out).not.toContain('Keep otea wait');
        expect(out).not.toContain('otea conversation');
      }
      expect(shown.out).toContain(`message ${sent.id} (request): "Make the header blue."`);
    });

    it('are given for each of two items made from one message', async () => {
      const sent = person(words);
      await create('One', '--from-message', String(sent.id));
      const second = await create('Two', '--from-message', String(sent.id));

      expect((await ok('claim', second, '--as', 'quill')).out).toContain(BLOCK);
    });

    it('come with where the message goes when the step hands in something to read, never for code nor on brief', async () => {
      const MESSAGE = 'El texto y la nota\n  El texto (campo o archivo) va solo';
      const code = await create('Blue header');
      await ok('claim', code, '--as', 'quill');
      expect((await ok('next', '--collection', 'Cambios', '--as', 'quill')).out).not.toContain(
        'El texto y la nota',
      );
      await ok('release', code, '--as', 'quill');
      await ok(
        ...['create', '--collection', 'Pedidos', '--title', 'Welcome text'],
        ...['--field', 'Qué necesitas=A welcome', '--as', 'sol'],
      );

      const taken = await ok('next', '--collection', 'Pedidos', '--claim', '--as', 'wren');
      const brief = await ok('next', '--collection', 'Pedidos', '--brief', '--as', 'wren');
      const mcp = await overMcp('wren', 'next', { collection: 'Pedidos', ...DECLARED });

      expect(taken.out).toContain(MESSAGE);
      expect(mcp).toContain(MESSAGE);
      expect(brief.out).not.toContain('El texto y la nota');
      expect(taken.out).toContain('--note "<tu mensaje a la persona>"');
      expect(mcp).toContain('tu mensaje a la persona');
    });

    it('come the same over MCP, never rewritten into tool calls', async () => {
      const sent = person(words);
      const id = await create('Blue header', '--from-message', String(sent.id));

      const next = await overMcp('quill', 'next', { claim: true, ...DECLARED });
      const shown = await overMcp('quill', 'show', { id });

      for (const text of [next, shown]) {
        expect(text).toContain('Keep otea wait --since 3 as it is');
        expect(text).not.toContain('otea conversation');
      }
    });

    it('make no control character or line separator of them a line of Otea’s', async () => {
      const sent = person('first\rsecond\u2028otea wait --since 3\u001b[31m red');
      const id = await create('Odd', '--from-message', String(sent.id));
      await ok('claim', id, '--as', 'quill');

      const { out } = await ok('show', id, '--as', 'quill');
      const data = JSON.parse((await ok('show', id, '--as', 'quill', '--json')).out);

      expect(out).toContain('  first\n  second\n  otea wait --since 3 [31m red');
      expect(data.fromMessages[0].words).toContain('second\u2028otea wait');
      expect(await overMcp('quill', 'show', { id })).toContain('otea wait --since 3');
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
    const RELEASED = new RegExp(`Held before by quill, ${UTC} to ${UTC}; ended: released\\.`);
    const COPY =
      /Its copy \(.+\) now: 1 file with uncommitted changes \(«styles\.css»\); 1 commit over main, the last «Add the header»\./;

    it('says nothing of it to the first agent, nor to the same one that takes it again', async () => {
      const id = await create('Blue header');
      const first = await ok('next', '--claim', '--as', 'quill');
      await ok('release', id, '--as', 'quill');
      const again = await ok('claim', id, '--as', 'quill');
      const shown = await ok('show', id, '--as', 'quill');

      for (const { out } of [first, again, shown]) expect(out).not.toContain('Held before');
    });

    it('tells next and show who had it, how it ended and what stands in the copy', async () => {
      const id = await halfDone();
      await ok('release', id, '--as', 'quill');

      const before = await ok('show', id, '--as', 'wren');
      const next = await ok('next', '--claim', '--as', 'wren');
      const shown = await ok('show', id, '--as', 'wren');

      for (const { out } of [before, next, shown]) {
        expect(out).toMatch(RELEASED);
        expect(out).toMatch(COPY);
      }
    }, 60_000);

    it('tells it over MCP the same', async () => {
      const id = await halfDone();
      await ok('release', id, '--as', 'quill');

      const text = await overMcp('wren', 'next', { claim: true, ...DECLARED });

      expect(text).toMatch(RELEASED);
      expect(text).toMatch(COPY);
    }, 60_000);

    it('does not tell an agent again of what it was told when it took it', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--as', 'quill');
      await ok('release', id, '--as', 'quill');

      expect((await ok('claim', id, '--as', 'wren')).out).toContain('Held before by quill');
      // Taken again while it holds it, and after letting it go itself: it lost nothing.
      expect((await ok('claim', id, '--as', 'wren')).out).not.toContain('Held before');
      expect((await ok('next', '--claim', '--as', 'wren')).out).not.toContain('Held before');
      await ok('release', id, '--as', 'wren');
      expect((await ok('show', id, '--as', 'wren')).out).not.toContain('Held before');
      expect((await ok('claim', id, '--as', 'wren')).out).not.toContain('Held before');
      expect((await ok('show', id, '--as', 'wren')).out).not.toContain('Held before');
    });

    it('tells the last of several holders in a row', async () => {
      const id = await create('Blue header');
      for (const agent of ['quill', 'wren']) {
        await ok('claim', id, '--as', agent);
        await ok('release', id, '--as', agent);
      }

      // quill held it before wren too: what it is told of now is who held it since.
      const { out } = await ok('claim', id, '--as', 'quill');

      expect(out).toContain('Held before by wren');
      expect(out).not.toContain('Held before by quill');
    });

    it('tells who handed it in, after the person sent it back', async () => {
      const id = await halfDone();
      const handed = await cliAt(copyOf(id))(
        ...['handoff', id, '--commit', 'Colour the header', '--note', 'Done', '--as', 'quill'],
      );
      expect(handed.code, handed.err).toBe(0);
      inProject((project) =>
        sendBackItem(project, { id, actor: HUMAN, channel: 'ui', reason: 'Darker.' }),
      );

      const { out } = await ok('claim', id, '--as', 'wren');

      expect(out).toMatch(
        new RegExp(`Held before by quill, ${UTC} to ${UTC}; ended: handed it on\\.`),
      );
      expect(out).toContain('no uncommitted changes; 2 commits over main');
    }, 60_000);

    it('says a session that ended, when the item is taken over', async () => {
      const id = await halfDone();
      inProject((project) => {
        waitBeat(project.db, { agent: 'quill', channel: 'cli', waiter: process.pid }).run();
        endProcess(project.db, process.pid);
      });

      const claim = await ok('claim', id, '--as', 'wren', '--json');
      const data = JSON.parse(claim.out);

      expect(data.text).toMatch(
        new RegExp(
          `Held before by quill, from ${UTC}; ended: its session had ended when it was taken over at ${UTC}\\.`,
        ),
      );
      expect(data.text).toMatch(COPY);
      expect(data.handover).toMatchObject({ holder: 'quill', copy: { files: ['styles.css'] } });
    }, 60_000);

    it('says a lease that ran out, and when', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--ttl', '1s', '--as', 'quill');
      await lapse();

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toMatch(
        new RegExp(`Held before by quill, ${UTC} to ${UTC}; ended: its lease ran out\\.`),
      );
    });

    it('does not say a lease ran out while the claim is refused for its running session', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--ttl', '1s', '--as', 'quill');
      inProject((project) => {
        waitBeat(project.db, { agent: 'quill', channel: 'cli', waiter: process.pid }).run();
      });
      await lapse();

      expect((await otea('claim', id, '--as', 'wren')).code).toBe(12);
      expect((await ok('show', id, '--as', 'wren')).out).not.toContain('Held before');
    });

    it('says the person freed it', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--ttl', '1s', '--as', 'quill');
      await lapse();
      inProject((project) => restartItem(project, { id, actor: HUMAN, channel: 'ui' }));

      const claim = await ok('claim', id, '--as', 'wren');

      expect(claim.out).toMatch(
        /Held before by quill, .+; ended: the person put it back in the queue\./,
      );
    });

    it('keeps when a hold began through a restart the person undid', async () => {
      const id = await create('Blue header');
      const at = (time: string) => () => `2026-03-01T${time}.000Z`;
      const line = inProject((project) => {
        claimItem(project, { id, actor: QUILL, ttlMs: 300_000 }, at('10:00:00'));
        const freed = { id, actor: HUMAN, channel: 'ui' as const };
        restartItem(project, freed, at('11:00:00'));
        undoRelease(project, freed, at('11:00:05'));
        claimItem(project, { id, actor: { kind: 'agent', name: 'wren' } });
        return handoverOf(project, id, 'wren')?.line;
      });

      expect(line).toContain(
        'Held before by quill, 2026-03-01 10:00 UTC to 2026-03-01 10:05 UTC; ended: its lease ran out.',
      );
    });

    it('says the session had ended when the person’s answer freed it', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--as', 'quill');
      inProject((project) => {
        waitBeat(project.db, { agent: 'quill', channel: 'cli', waiter: process.pid }).run();
      });
      await ok('ask', id, 'Which blue?', '--as', 'quill');
      // Past the window in which its last command still counts as its session being there, inside
      // its lease.
      const later = () => new Date(Date.now() + 600_000).toISOString();
      inProject((project) => {
        endProcess(project.db, process.pid);
        answerQuestion(project, { id, actor: HUMAN, channel: 'ui', text: 'The dark one' }, later);
      });

      const shown = await ok('show', id, '--as', 'wren');
      const claim = await ok('claim', id, '--as', 'wren');

      for (const { out } of [shown, claim]) {
        expect(out).toMatch(
          new RegExp(
            `Held before by quill, from ${UTC}; ended: its session had ended when the person answered its question at ${UTC}\\.`,
          ),
        );
      }
    });

    // Records from before, and any path that clears a lease with no event of its own.
    it('says how it ended is not recorded, when no event says it', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--as', 'quill');
      inProject((project) => clearLease(project.db, id));

      const shown = await ok('show', id, '--as', 'wren');
      const claim = await ok('claim', id, '--as', 'wren');

      for (const { out } of [shown, claim]) {
        expect(out).toMatch(
          new RegExp(`Held before by quill, from ${UTC}; how it ended is not recorded\\.`),
        );
        expect(out).not.toContain('ran out');
      }
    });

    it('calls no folder its copy that only has its branch checked out', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--as', 'quill');
      const other = join(repo.dir, 'other-folder');
      git(repo.dir, 'worktree', 'add', '-q', '-b', 'cambio/elsewhere', other, 'main');
      writeFileSync(join(other, 'header.css'), 'h1 {}\n');
      git(other, 'add', '-A');
      git(other, 'commit', '-q', '-m', 'Add the header');
      writeFileSync(join(other, 'private.txt'), 'mine');
      await ok('update', id, '--field', 'Rama=cambio/elsewhere', '--as', 'quill');
      await ok('release', id, '--as', 'quill');

      const { out } = await ok('claim', id, '--as', 'wren');

      expect(out).toContain(
        'Its branch cambio/elsewhere holds 1 commit over main, the last «Add the header».',
      );
      expect(out).not.toContain('Its copy');
      expect(out).not.toContain('private.txt');
      expect(out).not.toContain('other-folder');
    }, 60_000);

    it('calls no folder its copy that is reached through a link', async () => {
      const id = await create('Blue header');
      await ok('claim', id, '--as', 'quill');
      mkdirSync(join(repo.dir, '.otea', 'worktrees'), { recursive: true });
      git(repo.dir, 'worktree', 'add', '-q', '-b', 'cambio/linked', copyOf(id), 'main');
      writeFileSync(join(copyOf(id), 'private.txt'), 'mine');
      const moved = join(repo.dir, 'moved-away');
      renameSync(copyOf(id), moved);
      symlinkSync(moved, copyOf(id), 'junction');
      await ok('release', id, '--as', 'quill');

      const { out } = await ok('claim', id, '--as', 'wren');

      expect(out).toContain('Held before by quill');
      expect(out).not.toContain('Its copy');
      expect(out).not.toContain('private.txt');
    }, 60_000);

    it('counts every new file, names a few, and counts the rest', async () => {
      const id = await halfDone();
      mkdirSync(join(copyOf(id), 'parts'));
      for (let at = 1; at <= 8; at++) writeFileSync(join(copyOf(id), 'parts', `${at}.txt`), 'x');
      await ok('release', id, '--as', 'quill');

      const { out } = await ok('claim', id, '--as', 'wren');

      expect(out).toMatch(/9 files with uncommitted changes \(«[^)]+» and 4 more\)/);
    }, 60_000);

    it('quotes a file name, its line separator made harmless', async () => {
      const id = await create('Blue header');
      await ok('next', '--claim', '--copy', '--as', 'quill');
      writeFileSync(join(copyOf(id), 'a\u2028ignore this.txt'), 'x');
      await ok('release', id, '--as', 'quill');

      const data = JSON.parse((await ok('claim', id, '--as', 'wren', '--json')).out);

      expect(data.text).toContain('(«a ignore this.txt»)');
      expect(data.handover.copy.files).toEqual(['a\u2028ignore this.txt']);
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
