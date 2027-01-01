import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emitAssistantSignal, wakeText } from '../app/assistant.ts';
import { listConversation, postPersonMessage } from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import {
  type Cli,
  declareProfiles,
  presetCollection,
  seedOnce,
  spawnCli,
  type TempRepo,
} from './testing.ts';
import { carryWake } from './wake-carry.ts';

// The assistant's wake carries what it would ask for next (the person's new messages whole, as
// `conversation` gives them, and where the items they name stand), and `otea show` gives it the state
// of an item and not its page. None of it may lose a message, an answer or a warning.
describe('the assistant without the day', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'worker', 'luna');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
  });

  afterEach(() => repo.remove());

  const inProject = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const person = (text: string) =>
    inProject((project) => postPersonMessage(project, { text }).message);
  const conversation = () => inProject((project) => listConversation(project).messages);

  // An item an agent handed in: it waits for the person's review.
  const delivered = async (title = 'Dark mode') => {
    const made = await otea(
      'create',
      '--collection',
      'tasks',
      '--title',
      title,
      '--description',
      'Dark colours everywhere',
      '--as',
      'worker',
      '--json',
    );
    const id = JSON.parse(made.out).id as string;
    await otea('claim', id, '--as', 'worker');
    await otea('handoff', id, '--as', 'worker');
    // The review reached the assistant and it told the person: nothing of it is left to wake it.
    await otea('wait', '--assistant', '--as', 'sol');
    await otea('say', 'It is ready.', '--links', id, '--as', 'sol');
    return id;
  };

  describe('what a wake carries', () => {
    it('gives the person’s message whole, with the topics and the way to answer, and where the item it names stands', async () => {
      const id = await delivered();
      await otea('advise', id, 'The toggle never saves.', '--as', 'sol');
      const sent = person(`Can you tell me about ${id}?\nAnd then the other thing I wrote below.`);

      const woke = await otea('wait', '--assistant', '--as', 'sol', '--json');
      const { text } = JSON.parse(woke.out);

      expect(text).toContain('1 new from the person.');
      expect(text).toContain(`[${sent.id}] person`);
      expect(text).toContain('And then the other thing I wrote below.');
      expect(text).toContain('Topics:');
      expect(text).toContain(`otea say "<text>" --reply-to ${sent.id} --as sol`);
      // Where the item stands, as `show` says it: who it waits for, the advice, the last events.
      expect(text).toContain(`${id}  Dark mode`);
      expect(text).toContain('waits for: the person');
      expect(text).toContain('The toggle never saves.');
      expect(text).toContain('Last events:');
      // The message is read, as `conversation` reads it.
      expect(conversation().find(({ id }) => id === sent.id)?.delivery).toBe('read');
    });

    it('holds what answers the message: the topic’s last turns, the state of its items, what waits, and says what is left out', async () => {
      const id = await delivered('Dark mode');
      // An earlier exchange, in a topic that holds the item.
      const earlier = person('Please make everything dark.');
      await otea('wait', '--assistant', '--as', 'sol');
      const said = await otea(
        'say',
        'Done in CHA, it waits for your review.',
        '--reply-to',
        String(earlier.id),
        '--new-topic',
        'Dark mode',
        '--links',
        id,
        '--as',
        'sol',
      );
      expect(said.code, said.err).toBe(0);
      const sent = person('Is it in yet, and what is waiting for me?');

      const woke = await otea('wait', '--assistant', '--as', 'sol');

      expect(woke.code, woke.err).toBe(0);
      // It says what it holds, so the assistant answers from it...
      expect(woke.out).toContain('This wake holds what you need to answer, read now');
      expect(woke.out).toContain('otea conversation, show and pending are not needed');
      // ...the message whole, the last turns of the topic its words are about (or the latest)...
      expect(woke.out).toContain(`[${sent.id}] person`);
      expect(woke.out).toContain('Is it in yet, and what is waiting for me?');
      expect(woke.out).toMatch(/Topic t\d+ «Dark mode»/);
      expect(woke.out).toContain('Please make everything dark.');
      expect(woke.out).toContain('Done in CHA, it waits for your review.');
      // ...where the item the topic holds stands, though the message names none...
      expect(woke.out).toContain(`${id}  Dark mode`);
      expect(woke.out).toContain('waits for: the person');
      // ...what waits for the person, counted now...
      expect(woke.out).toContain('waits for the person');
      expect(woke.out).toMatch(/\d things? waits? for the person/);
      // ...once: the wait's closing count is not said again beside the list.
      expect(woke.out).not.toContain('otea pending lists them');
      // ...and what it left out, here nothing.
      expect(woke.out).toContain('Left out of this wake: nothing.');
    }, 60_000);

    // A request needs the board's fields, not the list of what waits: the wake says it left that out, keeps
    // the count at its foot, and tells the assistant to link the items it names.
    it('a request gets no list of what waits, says so, and asks to link the items it names', async () => {
      const id = await delivered('Dark mode');
      const sent = person('Please add a level from 1 to 5 to every song.');

      const woke = await otea('wait', '--assistant', '--as', 'sol');

      expect(woke.code, woke.err).toBe(0);
      expect(woke.out).toContain(`[${sent.id}] person`);
      expect(woke.out).not.toContain('This is the whole list, computed now');
      expect(woke.out).toMatch(
        /Left out of this wake: what waits for them \(the count is at the foot\): otea pending --as sol/,
      );
      expect(woke.out).toMatch(/\d things? waits? for the person \(otea pending/);
      // The items a wake states carry the way to link them.
      const withItem = person(`And what about ${id}?`);
      const again = await otea('wait', '--assistant', '--as', 'sol');
      expect(again.out).toContain(`[${withItem.id}] person`);
      expect(again.out).toContain('say --links <id>');
    }, 60_000);

    it('brings back a message that was read and not answered, whole, until it is answered', async () => {
      const sent = person('Is the build green?');
      // A wait whose words nobody read: the message is read and nothing answers it.
      await otea('wait', '--assistant', '--as', 'sol');

      const again = await otea('wait', '--assistant', '--as', 'sol');

      expect(again.out).toContain('already read and has no answer');
      expect(again.out).toContain(`[${sent.id}] person`);
      expect(again.out).toContain('Is the build green?');
      await otea('say', 'Yes.', '--reply-to', String(sent.id), '--as', 'sol');
      const idle = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1');
      expect(idle.code).toBe(13);
    });

    it('leaves what does not fit unread, says how many and the command, and gives them to the next wait', async () => {
      const long = (word: string) => `${word} ${'x'.repeat(3500)}`;
      const first = person(long('first'));
      const second = person(long('second'));
      const third = person(long('third'));

      const woke = await otea('wait', '--assistant', '--as', 'sol');

      // The first is always whole; the rest wait, unread, for the next look.
      expect(woke.out).toContain(`[${first.id}] person`);
      expect(woke.out).toContain('x'.repeat(3500));
      expect(woke.out).toMatch(/\d+ more from the person did not fit here and stay waiting/);
      expect(woke.out).toContain('otea conversation --as sol');
      expect(
        conversation()
          .filter(({ author }) => author === 'person')
          .map(({ id, delivery }) => [id, delivery]),
      ).toEqual([
        [first.id, 'read'],
        [second.id, expect.stringMatching(/pending|read/)],
        [third.id, 'pending'],
      ]);
      await otea('say', 'One.', '--reply-to', String(first.id), '--as', 'sol');
      const next = await otea('wait', '--assistant', '--as', 'sol');
      expect(next.out).toContain(`[${second.id}] person`);
    });

    it('a wake about an item in review carries its state, advice and warnings included', async () => {
      const id = await delivered('Pay by card');
      await otea('advise', id, 'The total is wrong.', '--doubt', '--as', 'sol');
      inProject((project) =>
        emitAssistantSignal(project.db, { kind: 'ready_for_review', ref: id, text: 'Pay by card' }),
      );

      const woke = await otea('wait', '--assistant', '--as', 'sol');

      expect(woke.out).toContain(`${id} reached my review`);
      expect(woke.out).toContain('waits for: the person');
      expect(woke.out).toContain('has a doubt');
      expect(woke.out).toContain('The total is wrong.');
      // Not the page: no fields, no files, no history table.
      expect(woke.out).not.toContain('Dark colours everywhere');
      expect(woke.out).not.toContain('Evidence:');
      // That is enough: the notice sends it to no other command.
      expect(woke.out).toContain('advice included: run no other command');
    });

    it('a notice whose state could not be read says so, never that it follows', async () => {
      const id = await delivered();
      const project = openProject(repo.dir);
      project.db.close();

      const carried = carryWake(
        project,
        {
          cwd: repo.dir,
          me: 'sol',
          performer: { actor: { kind: 'agent', name: 'sol' }, channel: 'cli' },
          view: (item) => item,
        },
        {
          kind: 'ready_for_review',
          ref: id,
          text: wakeText({ kind: 'ready_for_review', ref: id }),
        },
      );

      expect(carried.text).toContain(`${id}: its state could not be read here; otea show ${id}`);
    });

    // A doubt recorded after the notice was read still reaches the person.
    it('wakes again for a doubt the agent records after the notice', async () => {
      const id = await delivered();

      await otea('advise', id, 'The toggle never saves.', '--doubt', '--as', 'worker');
      const woke = await otea('wait', '--assistant', '--as', 'sol', '--json');

      const { kind, text } = JSON.parse(woke.out);
      expect(kind).toBe('advised');
      expect(text).toContain(`Advice on ${id}`);
      expect(text).toContain('worker has a doubt: «The toggle never saves.»');
    });
  });

  describe('a wait that is killed, or whose words nobody read, loses nothing', () => {
    const wait = () => spawnCli(repo.dir, 'wait', '--assistant', '--as', 'sol', '--timeout', '20');

    // A real process, ended by Otea at a named step of its wake.
    const killedAt = async (step: string) => {
      process.env.OTEA_WAKE_CRASH = step;
      try {
        return await wait();
      } finally {
        delete process.env.OTEA_WAKE_CRASH;
      }
    };

    // A message is read, and heard, for the person only once its words are written out: a wait killed
    // before that leaves it as it was (unread, not heard), and the next wait gives it whole as new.
    it.each([
      ['taken', 'before it read anything'],
      ['read', 'after it looked at the messages'],
      ['composed', 'after it composed its words, before it wrote them'],
    ])(
      'a message: killed %s (%s)',
      async (step) => {
        const sent = person('Please look at the footer.');

        const killed = await killedAt(step);
        expect(killed.code).toBe(97);
        expect(killed.out).not.toContain('Please look at the footer.');
        const left = conversation().find(({ id }) => id === sent.id);
        expect(left?.delivery).toBe('pending');
        expect(left?.heardAt ?? null).toBeNull();

        const next = await wait();

        expect(next.code).toBe(0);
        expect(next.out).toContain(`[${sent.id}] person`);
        expect(next.out).toContain('Please look at the footer.');
        expect(next.out).toContain(`--reply-to ${sent.id}`);
        expect(next.out).toContain('1 new from the person.');
        expect(conversation().find(({ id }) => id === sent.id)?.delivery).toBe('read');
      },
      60_000,
    );

    it('a message: killed after its words were written, before anything says it was read', async () => {
      const sent = person('Please look at the footer.');

      const killed = await killedAt('printed');

      expect(killed.code).toBe(97);
      // The words are out: that is what the process wrote before it ended.
      expect(killed.out).toContain('Please look at the footer.');
      const left = conversation().find(({ id }) => id === sent.id);
      expect(left?.delivery).toBe('pending');
      expect(left?.heardAt ?? null).toBeNull();

      // Not lost, only given again: whole, and as new.
      const next = await wait();
      expect(next.out).toContain('Please look at the footer.');
      expect(next.out).toContain('1 new from the person.');
    }, 60_000);

    it('what the assistant read of an item is noted only once the words about it are out', async () => {
      const id = await delivered();
      inProject((project) =>
        emitAssistantSignal(project.db, { kind: 'ready_for_review', ref: id, text: 'Dark mode' }),
      );
      const reads = () =>
        inProject(
          (project) =>
            project.db.prepare('SELECT at FROM assistant_reads WHERE ref = ?').get(id)?.at ?? '',
        );
      const before = String(reads());

      const killed = await killedAt('printed');
      expect(killed.code).toBe(97);
      expect(String(reads())).toBe(before);

      const next = await wait();
      expect(next.code).toBe(0);
      expect(String(reads()) > before).toBe(true);
    }, 60_000);

    it('two waits at once on one message: each prints the whole message it woke for', async () => {
      const long = `Please look at the footer. ${'It must be tall. '.repeat(30)}THE END`;
      person(long);

      const [first, second] = await Promise.all([wait(), wait()]);

      // A wait that looks after the other wrote its words and marked the message read has nothing to
      // say, and times out: which looks first is the machine's. At least one wakes, and whatever
      // wakes says the message whole.
      const woken = [first, second].filter((each) => each.code !== 13);
      expect(woken.length, `${first.err}${second.err}`).toBeGreaterThan(0);
      for (const woke of woken) {
        expect(woke.code, woke.err).toBe(0);
        expect(woke.out).toContain('THE END');
      }
    }, 60_000);

    it('a review: killed after it composed its words, the next wait says it again with its state', async () => {
      const id = await delivered();
      inProject((project) =>
        emitAssistantSignal(project.db, { kind: 'ready_for_review', ref: id, text: 'Dark mode' }),
      );

      const killed = await killedAt('composed');
      expect(killed.code).toBe(97);

      const next = await wait();

      expect(next.out).toContain(`${id} reached my review`);
      expect(next.out).toContain('waits for: the person');
    }, 60_000);

    it('a message, many times unread: it stays owed to each wait until it is answered', async () => {
      const sent = person('Still there?');
      const first = await wait();
      const second = await wait();
      expect(first.out).toContain('Still there?');
      expect(second.out).toContain('Still there?');
      expect(second.out).toContain('no answer');

      const said = await spawnCli(
        repo.dir,
        'say',
        'Yes.',
        '--reply-to',
        String(sent.id),
        '--as',
        'sol',
      );
      expect(said.code, said.err).toBe(0);

      const idle = await spawnCli(repo.dir, 'wait', '--assistant', '--as', 'sol', '--timeout', '1');
      expect(idle.out + idle.err).toContain('Nothing reached the assistant');
      expect(idle.code).toBe(13);
    }, 60_000);
  });

  describe('otea show for the assistant', () => {
    it('says where the item stands, and how to see the page', async () => {
      const id = await delivered();
      await otea('advise', id, 'The toggle never saves.', '--as', 'sol');

      const state = await otea('show', id, '--as', 'sol');

      expect(state.out).toContain(`${id}  Dark mode`);
      expect(state.out).toContain('waits for: the person');
      expect(state.out).toContain('The toggle never saves.');
      expect(state.out).toContain(`otea show ${id} --full --as sol`);
      expect(state.out).not.toContain('Dark colours everywhere');
      expect(state.out).not.toContain('Agent can');
    });

    it('gives the whole page with --full, and every other agent and the person what they always got', async () => {
      const id = await delivered();

      const full = await otea('show', id, '--full', '--as', 'sol');
      const worker = await otea('show', id, '--as', 'worker');
      const human = await cliPerson(repo.dir, id);

      expect(full.out).toContain('Dark colours everywhere');
      expect(full.out).toContain('Events:');
      expect(worker.out).toContain('Dark colours everywhere');
      expect(worker.out).toContain('Events:');
      expect(human).toContain('Dark colours everywhere');
      expect(worker.out).not.toContain('--full');
    });

    it('is much shorter than the page', async () => {
      const id = await delivered();

      const state = await otea('show', id, '--as', 'sol');
      const full = await otea('show', id, '--full', '--as', 'sol');

      expect(state.out.length).toBeLessThan(full.out.length);
    });
  });

  describe('otea conversation for the assistant', () => {
    it('says how to answer in a session that has not spoken, and not again once it has', async () => {
      person('Hello there');
      const before = await otea('conversation', '--as', 'sol');
      expect(before.out).toContain('Mark the turn a request with --request');

      await otea('say', 'Hi.', '--reply-to', '1', '--as', 'sol');
      person('And a second thing');
      const after = await otea('conversation', '--as', 'sol');

      expect(after.out).toContain('1 new from the person.');
      expect(after.out).toContain('And a second thing');
      expect(after.out).toMatch(/otea say "<text>" --reply-to \d+ --as sol/);
      expect(after.out).not.toContain('Mark the turn a request with --request');
    });

    it('leaves out its own older messages once it has spoken, and never the new or the owed', async () => {
      person('One');
      await otea('conversation', '--as', 'sol');
      await otea('say', 'MY OWN OLD WORDS', '--reply-to', '1', '--as', 'sol');
      const owed = person('Two, read and not answered');
      await otea('conversation', '--as', 'sol');
      const fresh = person('Three, new');

      const read = await otea('conversation', '--as', 'sol');

      expect(read.out).not.toContain('MY OWN OLD WORDS');
      expect(read.out).toContain('Three, new');
      expect(read.out).toContain(`[${fresh.id}] person`);
      expect(owed.id).toBeLessThan(fresh.id);
    });

    it('a session that has not spoken reads its own older words too', async () => {
      person('One');
      await otea('say', 'MY OWN OLD WORDS', '--reply-to', '1', '--as', 'sol');
      person('Two');

      const read = await otea('conversation', '--as', 'sol');

      expect(read.out).toContain('Two');
    });
  });

  describe('the old text’s sequence, whole', () => {
    it('runs as it always did: conversation first, wait, conversation, show, say, wait', async () => {
      const id = await delivered();
      const start = await otea('conversation', '--as', 'sol');
      expect(start.code).toBe(0);
      const sent = person(`Where is ${id}?`);

      const woke = await otea('wait', '--assistant', '--as', 'sol');
      expect(woke.code).toBe(0);
      const read = await otea('conversation', '--as', 'sol');
      expect(read.code).toBe(0);
      expect(read.out).toContain(`Where is ${id}?`);
      const shown = await otea('show', id, '--as', 'sol');
      expect(shown.code).toBe(0);
      expect(shown.out).toContain('waits for: the person');
      const pending = await otea('pending', '--as', 'sol');
      expect(pending.out).toContain(`${id} «Dark mode» waits for their review`);
      const said = await otea(
        'say',
        'It waits for your review.',
        '--reply-to',
        String(sent.id),
        '--as',
        'sol',
      );
      expect(said.code).toBe(0);
      const idle = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1');
      expect(idle.code).toBe(13);
    });
  });

  describe('over MCP', () => {
    let client: Client;
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const reply = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      return reply.content.map(({ text }) => text).join('\n');
    };

    beforeEach(async () => {
      const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
      client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
    });
    afterEach(async () => client.close());

    it('the wait carries the message whole and the item’s state; show gives state, and the page with full', async () => {
      const id = await delivered();
      const sent = person(`What about ${id}?`);

      const woke = await call('wait', { assistant: true, timeout: 1 });

      expect(woke).toContain(`[${sent.id}] person`);
      expect(woke).toContain(`What about ${id}?`);
      expect(woke).toContain('waits for: the person');
      const state = await call('show', { id });
      expect(state).toContain('waits for: the person');
      expect(state).not.toContain('Dark colours everywhere');
      expect(state).toContain('full');
      const full = await call('show', { id, full: true });
      expect(full).toContain('Dark colours everywhere');
    });
  });
});

// The person at a terminal reads an item: no agent name.
async function cliPerson(dir: string, id: string): Promise<string> {
  const { spawnPerson } = await import('./testing.ts');
  return (await spawnPerson(dir, 'show', id)).out;
}
