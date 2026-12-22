import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard } from '../app/boards.ts';
import { listConversation, postPersonMessage } from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, declareProfiles, seedOnce, type TempRepo, until } from './testing.ts';

// The light listener: where the assistant's harness has helpers, `wait --assistant --helpers` hands a
// message of the person's to a helper (`otea attend`, everything in one command) and never prints it
// to the listening session. No message may be lost or answered twice for it.
describe('a message handed to a helper', () => {
  let repo: TempRepo;
  let otea: Cli;

  const inProject = <T>(dir: string, use: (project: Project) => T): T => {
    const project = openProject(dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'worker');
    inProject(dir, (project) => {
      const board = createBoard(project, { name: 'Changes', lang: 'en', template: 'tasks' });
      publishBoard(project, board.id, { moves: {}, by: { kind: 'human', name: 'fede' } });
    });
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
  });

  afterEach(() => repo.remove());

  const person = (text: string) =>
    inProject(repo.dir, (project) => postPersonMessage(project, { text }).message);
  const conversation = () => inProject(repo.dir, (project) => listConversation(project).messages);
  const delivery = (id: number) => conversation().find((each) => each.id === id)?.delivery;

  const listen = () => otea('wait', '--assistant', '--helpers', '--as', 'sol', '--timeout', '1');
  const attend = (id: number) => otea('attend', String(id), '--as', 'sol');
  const answer = (id: number, text = 'Yes.') =>
    otea('say', text, '--reply-to', String(id), '--consultation', '--as', 'sol');
  const idle = async () => expect((await listen()).code).toBe(13);
  // What the listener was given: the helper's task for that message, and none of its words.
  const handedOff = (out: string, id: number, words: string) => {
    expect(out).toContain(`otea attend ${id} --as sol`);
    expect(out).toContain('otea wait --assistant --helpers --as sol');
    expect(out).not.toContain(words);
  };

  it('hands the message over without its words, the helper gets all it needs in one command, and it is answered once', async () => {
    const sent = person('Did the streak bug land?');

    const woke = await listen();

    expect(woke.code, woke.err).toBe(0);
    handedOff(woke.out, sent.id, 'streak bug');
    // Heard, not read: the listener has not had the words in front of it.
    expect(delivery(sent.id)).toBe('pending');

    const got = await attend(sent.id);
    expect(got.code, got.err).toBe(0);
    expect(got.out).toContain(`[${sent.id}] person`);
    expect(got.out).toContain('Did the streak bug land?');
    expect(got.out).toContain(`--reply-to ${sent.id}`);
    // The board's fields come with it, so a request needs no other read.
    expect(got.out).toMatch(/otea create --collection Changes .*--field "/);
    expect(delivery(sent.id)).toBe('read');

    expect((await answer(sent.id)).code).toBe(0);
    await idle();
    // A second helper for the same message is told there is nothing to do.
    const again = await attend(sent.id);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain('already answered');
    expect(again.out).not.toContain('Did the streak bug land?');
  }, 60_000);

  it('offers again a message whose helper died after reading it, and gives it to the listener when a second one dies too', async () => {
    const sent = person('Is the build green?');
    await listen();
    await attend(sent.id); // and it dies before it says anything

    const second = await listen();
    expect(second.code, second.err).toBe(0);
    handedOff(second.out, sent.id, 'build green');
    expect((await attend(sent.id)).out).toContain('Is the build green?');

    const third = await listen();
    expect(third.code, third.err).toBe(0);
    expect(third.out).toContain('answer it yourself');
    expect(third.out).toContain('Is the build green?');
    expect(third.out).not.toContain(`otea attend ${sent.id}`);
  }, 60_000);

  it('gives the listener a message no helper read, so a helper that never starts cannot loop', async () => {
    const sent = person('Is the build green?');
    handedOff((await listen()).out, sent.id, 'build green');

    const again = await listen();

    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain('answer it yourself');
    expect(again.out).toContain('Is the build green?');
    expect(delivery(sent.id)).toBe('read');
  }, 60_000);

  it('keeps a second message that arrives while a helper answers, and hands it to the next one with the first in front of it', async () => {
    const first = person('Set the history to 100 plays.');
    await listen();
    await attend(first.id);
    const second = person('Make it 150.');
    await answer(first.id, 'Queued with 100.');

    const woke = await listen();
    handedOff(woke.out, second.id, 'Make it 150.');
    const got = await attend(second.id);

    expect(got.out).toContain('Set the history to 100 plays.');
    expect(got.out).toContain('Queued with 100.');
    expect(got.out).toContain('Make it 150.');
    await answer(second.id);
    await idle();
    expect(
      conversation()
        .filter(({ author }) => author === 'assistant')
        .map(({ replyTo }) => replyTo),
    ).toEqual([first.id, second.id]);
  }, 60_000);

  it('gives one helper two messages that came before it read, and hands nothing else over', async () => {
    const first = person('Add a level to each song.');
    await listen();
    const second = person('From 1 to 5.');

    const got = await attend(first.id);

    expect(got.out).toContain('Add a level to each song.');
    expect(got.out).toContain('From 1 to 5.');
    expect(delivery(second.id)).toBe('read');
  }, 60_000);

  it('without --helpers the wake is the one it was: the message whole, to the listening session', async () => {
    const sent = person('Is the build green?');

    const woke = await otea('wait', '--assistant', '--as', 'sol');

    expect(woke.out).toContain(`[${sent.id}] person`);
    expect(woke.out).toContain('Is the build green?');
    expect(woke.out).not.toContain('otea attend');
    expect(woke.out).not.toContain('--helpers');
  });

  // Over MCP the task is a tool call: a helper there has the tools, not a command line.
  it('hands over in the words of the MCP tools, and its helper attends with them', async () => {
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return (result.content as { text: string }[]).map(({ text }) => text).join('\n');
    };
    try {
      const sent = person('Is the build green?');

      const woke = await call('wait', { assistant: true, helpers: true, timeout: 1 });

      expect(woke).toContain(`attend { message: "${sent.id}" }`);
      expect(woke).not.toContain('build green');
      const got = await call('attend', { message: String(sent.id) });
      expect(got).toContain('Is the build green?');
      // Over MCP the mark follows the answer of the call.
      await until(() => delivery(sent.id) === 'read');
    } finally {
      await client.close();
    }
  }, 60_000);

  it('is the assistant’s alone', async () => {
    const sent = person('Is the build green?');
    const stranger = await otea('attend', String(sent.id), '--as', 'worker');
    expect(stranger.code).toBe(7);
    expect(stranger.out).not.toContain('Is the build green?');
    expect(delivery(sent.id)).toBe('pending');
    const flag = await otea('wait', '--helpers', '--turn', 'agent', '--as', 'worker');
    expect(flag.code).toBe(2);
  });
});

// The onboarding is an interview the listening session holds itself: with no board of its own the
// project hands nothing over.
describe('a project with no board of its own', () => {
  let repo: TempRepo;
  let otea: Cli;
  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol');
  });
  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
  });
  afterEach(() => repo.remove());

  it('gives the message to the listening session though it asked for helpers', async () => {
    const project = openProject(repo.dir);
    postPersonMessage(project, { text: 'I want to plan a party.' });
    project.db.close();

    const woke = await otea('wait', '--assistant', '--helpers', '--as', 'sol');

    expect(woke.out).toContain('I want to plan a party.');
    expect(woke.out).not.toContain('otea attend');
  });
});
