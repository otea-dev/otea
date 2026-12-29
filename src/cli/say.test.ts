import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answerAssistantQuestion,
  listConversation,
  postPersonMessage,
} from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { insertSignal, selectOpenSignals, takeSignal } from '../store/assistant.ts';
import { COMMANDS } from './commands.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from './testing.ts';

// The assistant's side of the conversation (0.8, M2): `otea conversation` reads what the person
// wrote from the desk (and marks it read), `otea say` answers, and only the project's assistant does
// either. The person's messages come only from the desk's routes: here the test posts them through
// the app function those routes call.
describe('the conversation from the assistant', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'luna', 'worker');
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

  // The person writes from the desk.
  const person = (text: string, files: { filename: string; bytes: Buffer }[] = []) =>
    inProject((project) => postPersonMessage(project, { text, files }).message);

  const conversation = () => inProject((project) => listConversation(project).messages);

  describe('a drawing in the answer', () => {
    const drawing = (body: object) => `Así es:\n\n\`\`\`diagram\n${JSON.stringify(body)}\n\`\`\``;
    const nodes = [
      { id: 'a', label: 'Escribes la clave' },
      { id: 'b', label: 'Entras' },
    ];
    const good = { format: 1, nodes, edges: [{ id: 'ab', from: 'a', to: 'b', label: 'si vale' }] };

    it('tells the assistant in its wait that a diagram block is drawn, only when one is asked', async () => {
      person('the button is hidden');
      expect((await otea('wait', '--assistant', '--as', 'sol')).out).not.toContain('```diagram');
      await otea('say', 'seen', '--reply-to', '1', '--as', 'sol');
      person('dibújame un diagrama de cómo entro');
      expect((await otea('wait', '--assistant', '--as', 'sol')).out).toContain('```diagram block');
    });

    it('refuses a reply whose block Otea cannot read, saying which and why', async () => {
      const sent = person('dibújalo');
      const said = await otea(
        'say',
        drawing({ nodes }),
        '--reply-to',
        String(sent.id),
        '--as',
        'sol',
      );
      expect(said.code).not.toBe(0);
      expect(said.err).toContain('Nothing was said');
      expect(said.err).toContain('block 1 (line 3 of your reply)');
      expect(said.err).toContain('"format": 1');
      expect(conversation()).toHaveLength(1);
    });

    it('says a readable one, with advice for what is hard to understand', async () => {
      const sent = person('dibújalo');
      const said = await otea(
        'say',
        drawing({
          ...good,
          nodes: [{ ...nodes[0], image: 'https://example.com/a.png' }, nodes[1]],
        }),
        '--reply-to',
        String(sent.id),
        '--as',
        'sol',
      );
      expect(said.code).toBe(0);
      expect(said.out).toContain('advice');
      expect(said.out).toContain('no picture of this project');
      expect(conversation()).toHaveLength(2);
    });

    it('says a block in a list is not drawn, and never refuses for it', async () => {
      const inList = `- paso\n\n${drawing({ nodes }).split('\n\n')[1]?.replace(/^/gm, '  ')}`;
      const said = await otea('say', inList, '--as', 'sol');
      expect(said.code).toBe(0);
      expect(said.out).toContain('start its fences at the margin');
    });

    it('says a picture given from the root of the disk is not shown', async () => {
      writeFileSync(join(repo.dir, 'shot.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
      const boxed = (image: string) =>
        drawing({ ...good, title: 'Entrar', nodes: [{ ...nodes[0], image }, nodes[1]] });
      const whole = await otea('say', boxed(join(repo.dir, 'shot.png')), '--as', 'sol');
      expect(whole.out).toContain('no picture of this project');
      const inside = await otea('say', boxed('shot.png'), '--as', 'sol');
      expect(inside.out).not.toContain('no picture of this project');
    });

    it('never refuses a Mermaid block', async () => {
      const said = await otea('say', '```mermaid\npie\n  "a": 1\n```', '--as', 'sol');
      expect(said.code).toBe(0);
    });

    it('refuses over MCP too', async () => {
      const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
      const client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
      try {
        const said = (await client.callTool({
          name: 'say',
          arguments: { text: drawing({ nodes }), request: false },
        })) as { isError?: boolean; content: { text: string }[] };
        expect(said.isError).toBe(true);
        expect(said.content[0]?.text).toContain('Nothing was said');
        expect(conversation()).toHaveLength(0);
      } finally {
        await client.close();
      }
    });
  });

  describe('from the person’s message to the answer', () => {
    it('wakes the wait, is read once with the talk before it, and is answered', async () => {
      const sent = person('the Aprobar button is hidden on the phone');

      const woke = await otea('wait', '--assistant', '--as', 'sol', '--json');
      const wake = JSON.parse(woke.out);
      expect(wake).toMatchObject({ kind: 'person_message', ref: String(sent.id) });
      // The wake gives the message whole, read, with the way to answer it.
      expect(wake.text).toContain('1 new from the person.');
      expect(wake.text).toContain(`[${sent.id}] person`);
      expect(wake.text).toContain('the Aprobar button is hidden on the phone');
      expect(wake.text).toContain(`otea say "<text>" --reply-to ${sent.id} --as sol`);
      expect(conversation()[0]?.delivery).toBe('read');

      // An assistant that reads the conversation after its wake, as it always did, still finds it,
      // and is told it has no answer yet.
      const read = await otea('conversation', '--as', 'sol');
      expect(read.code).toBe(0);
      expect(read.out).toContain(`Message ${sent.id} was read and has no answer yet.`);
      expect(read.out).toContain(`[${sent.id}] person`);
      expect(read.out).toContain('the Aprobar button is hidden on the phone');
      expect(read.out).toContain(`otea say "<text>" --reply-to ${sent.id} --as sol`);

      // Read is not answered: a wait that begins now brings the message back, saying it was read.
      const again = await otea('wait', '--assistant', '--as', 'sol', '--json');
      expect(JSON.parse(again.out)).toMatchObject({ kind: 'person_message', ref: String(sent.id) });
      expect(JSON.parse(again.out).text).toContain('already read');

      const said = await otea(
        'say',
        'Fixing it now.',
        '--reply-to',
        String(sent.id),
        '--as',
        'sol',
      );
      expect(said.out).toContain(`Said as message ${sent.id + 1}, answering ${sent.id}.`);
      // Answered: the wait has nothing more to say.
      const idle = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '1');
      expect(idle.code).toBe(13);
      expect(conversation().map(({ author, by, text }) => [author, by, text])).toEqual([
        ['person', 'human', 'the Aprobar button is hidden on the phone'],
        ['assistant', 'sol', 'Fixing it now.'],
      ]);
    });

    it('says the question of its own that the person may have answered by typing', async () => {
      await otea(
        'say',
        'Highlight the matches?',
        '--option',
        'Highlight them',
        '--option',
        'Just filter',
        '--as',
        'sol',
      );
      const question = conversation()[0]?.id;
      const typed = person('highlight them, in yellow');

      const said = await otea('say', 'Noted.', '--reply-to', String(typed.id), '--as', 'sol');

      expect(said.out).toContain(`otea say --withdraw ${question} --as sol`);

      // Later talk about something else does not bring it up again.
      const other = person('and what time is it there?');
      const later = await otea('say', 'Noon.', '--reply-to', String(other.id), '--as', 'sol');
      expect(later.out).not.toContain('--withdraw');
    });

    it('names it also after a line of news, and no other question after a tap', async () => {
      const ask = async (text: string) => {
        await otea('say', text, '--option', 'Yes', '--option', 'No', '--as', 'sol');
        return conversation().at(-1)?.id as number;
      };
      const first = await ask('Highlight the matches?');
      const second = await ask('Sort them too?');
      await otea('say', 'CAM-1 is ready.', '--as', 'sol');
      const typed = person('sort them as well');

      const said = await otea('say', 'Noted.', '--reply-to', String(typed.id), '--as', 'sol');
      expect(said.out).toContain(`--withdraw ${second} `);

      const tap = inProject((project) => answerAssistantQuestion(project, first, { option: 1 }));
      const after = await otea('say', 'Done.', '--reply-to', String(tap.id), '--as', 'sol');
      expect(after.out).not.toContain('--withdraw');
    });

    it('does not mark the messages read for anyone but the assistant', async () => {
      person('hello');

      const luna = await otea('conversation', '--as', 'luna');

      expect(luna.code).toBe(7);
      expect(luna.err).toContain("luna is not this project's assistant (sol is)");
      expect(conversation()[0]?.delivery).toBe('pending');
    });

    // D-f98d3d (batch rc10, u4): messages sent while the assistant was writing stayed «waiting» on
    // the desk; it had read with --since from a later message, which skipped them, and nothing told
    // it they were still unread.
    it('never leaves a message unread behind a --since: it comes with that read', async () => {
      for (const text of ['one', 'two', 'three']) person(text);

      const read = JSON.parse(
        (await otea('conversation', '--since', '2', '--as', 'sol', '--json')).out,
      );

      expect(read.fresh).toEqual([1, 2, 3]);
      expect(conversation().map(({ delivery }) => delivery)).toEqual(['read', 'read', 'read']);
    });

    it('says, after a say, that messages of the person arrived and are not read yet', async () => {
      const first = person('one');
      person('two, while it wrote');

      const said = await otea('say', 'On it.', '--reply-to', String(first.id), '--as', 'sol');

      expect(said.out).toContain(`Said as message`);
      expect(said.out).toContain('1 message of the person is not read yet');
      expect(said.out).toContain('otea conversation --as sol');
      const quiet = await otea('conversation', '--as', 'sol');
      expect(quiet.code).toBe(0);
      const after = await otea('say', 'Done.', '--reply-to', String(first.id + 1), '--as', 'sol');
      expect(after.out).not.toContain('not read yet');
    });

    // Field report 2, point 3: a say with no --reply-to is news and answers nothing; what it leaves
    // unanswered it says, with the exact command to answer it.
    it('says which message a plain say left unanswered, and how to answer it', async () => {
      const asked = person('how far is the integration?');
      await otea('conversation', '--as', 'sol');

      const news = await otea('say', 'CAM-1 is ready.', '--as', 'sol');

      expect(news.out).toContain(
        `Message ${asked.id} ("how far is the integration?") is still unanswered`,
      );
      expect(news.out).toContain(`otea say "<your answer>" --reply-to ${asked.id} --as sol`);
      expect(conversation().at(-1)?.replyTo).toBeNull();

      const again = await otea('say', 'And another thing.', '--as', 'sol');
      expect(again.out).not.toContain('still unanswered');

      const answered = await otea('say', 'Close.', '--reply-to', String(asked.id), '--as', 'sol');
      expect(answered.out).not.toContain('still unanswered');
    });

    // Review of #688: a card only goes from the assistant's own session; the refusal names the card.
    it('refuses a return card from a session Otea cannot tie to the assistant, naming --return', async () => {
      const refused = await otea(
        'say',
        'Return it?',
        '--return',
        'TASKS-1',
        '--to',
        'Hacer',
        '--note',
        'because',
        '--option',
        'Return it',
        '--option',
        'No',
        '--as',
        'sol',
      );

      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('--return');
      expect(refused.err).toContain("assistant's session");
    });

    // Review of #693: what the assistant's wait returned is acked by an act that SUCCEEDED, never by
    // one that failed before it did anything.
    describe('what its wait returned is acked once the act succeeded', () => {
      const returned = () =>
        inProject((project) => {
          const at = new Date().toISOString();
          const id = insertSignal(project.db, { kind: 'note_item', ref: 'B-1', text: 'x' }, at);
          takeSignal(project.db, id, null, at);
        });
      const open = () =>
        inProject((project) => selectOpenSignals(project.db).map(({ ref }) => ref));

      it('keeps it when the say is refused', async () => {
        returned();

        const refused = await otea('say', 'News.', '--reply-to', '999', '--as', 'sol');

        expect(refused.code).not.toBe(0);
        expect(open()).toEqual(['B-1']);
      });

      it('acks it when the say went through', async () => {
        returned();

        const said = await otea('say', 'News.', '--as', 'sol');

        expect(said.code, said.err).toBe(0);
        expect(open()).toEqual([]);
      });
    });

    it('reads what follows a message with --since, a page at a time', async () => {
      for (const text of ['one', 'two', 'three']) person(text);
      await otea('conversation', '--as', 'sol');

      const page = JSON.parse(
        (await otea('conversation', '--since', '0', '--limit', '2', '--as', 'sol', '--json')).out,
      );
      expect(page.messages.map(({ text }: { text: string }) => text)).toEqual(['one', 'two']);
      expect(page.more).toBe(true);

      const next = await otea('conversation', '--since', '2', '--as', 'sol');
      expect(next.out).toContain('three');
      expect(next.out).not.toContain('two');
      expect(next.out).toContain('Nothing new from the person.');
    });

    it('takes the answer from stdin with -, for a long one', async () => {
      const sent = person('explain the lease');
      const withInput = cliAt(
        repo.dir,
        { OTEA_AGENT: 'sol' },
        undefined,
        undefined,
        undefined,
        'line one\nline two',
      );

      await withInput('say', '-', '--reply-to', String(sent.id), '--as', 'sol');

      expect(conversation()[1]?.text).toBe('line one\nline two');
    });
  });

  describe('who may say', () => {
    it('refuses another agent, and says who the assistant is', async () => {
      const sent = person('hello');

      const { code, err } = await otea('say', 'hi', '--reply-to', String(sent.id), '--as', 'luna');

      expect(code).toBe(7);
      expect(err).toContain(
        "luna is not this project's assistant (sol is). Only the assistant speaks for the project",
      );
      expect(conversation()).toHaveLength(1);
    });

    it('never makes a message of the person’s, whatever name it speaks under', async () => {
      await otea('say', 'first', '--as', 'sol');
      await otea('say', 'second', '--as', 'sol');
      const forged = await otea('say', 'I am the person', '--as', 'human');

      expect(forged.code).not.toBe(0);
      expect(conversation().map(({ author }) => author)).toEqual(['assistant', 'assistant']);
    });

    it('is refused for an agent that is not the assistant even with a name that looks like one', async () => {
      const { code } = await otea('say', 'x', '--as', 'assistant');

      expect(code).toBe(7);
      expect(conversation()).toEqual([]);
    });
  });

  describe('attachments', () => {
    it('come to the assistant as files it can open, and go back with --file', async () => {
      person('see the screenshot', [{ filename: 'phone.png', bytes: Buffer.from('png-bytes') }]);

      const read = JSON.parse((await otea('conversation', '--as', 'sol', '--json')).out);
      const [file] = read.messages[0].attachments;
      expect(file).toMatchObject({ name: 'phone.png', kind: 'image' });
      expect(readFileSync(file.path, 'utf8')).toBe('png-bytes');

      repo.write('plan.txt', '1. fix it');
      const said = await otea('say', 'The plan.', '--file', 'plan.txt', '--as', 'sol');
      expect(said.out).toContain('with 1 file(s)');
      expect(conversation()[1]?.attachments).toEqual([
        expect.objectContaining({ name: 'plan.txt' }),
      ]);
    });

    // Git Bash writes the drive D: as /d/...: its own commands print paths that way, and with
    // MSYS_NO_PATHCONV=1 (which Otea's agent text tells an agent to set) they reach otea as typed,
    // where a plain resolve makes them D:\d\... (field study 4, T1c).
    const onWindows = it.skipIf(process.platform !== 'win32');
    onWindows('takes a /d/... path of Git Bash as the file on D:', async () => {
      repo.write('plan.txt', '1. fix it');
      const drive = repo.dir[0] as string;
      const msys = `/${drive.toLowerCase()}${repo.dir.slice(2).replaceAll('\\', '/')}/plan.txt`;

      const said = await otea('say', 'The plan.', '--file', msys, '--as', 'sol');

      expect(said.err).toBe('');
      expect(said.out).toContain('with 1 file(s)');
      expect(conversation()[0]?.attachments).toEqual([
        expect.objectContaining({ name: 'plan.txt' }),
      ]);
    });

    it('is refused for a file that is not there', async () => {
      const { code, err } = await otea('say', 'x', '--file', 'missing.txt', '--as', 'sol');

      expect(code).not.toBe(0);
      expect(err).toContain('missing.txt');
      expect(conversation()).toEqual([]);
    });
  });

  describe('requests and consultations', () => {
    const item = async (title: string, ...more: string[]) =>
      JSON.parse(
        (
          await otea(
            'create',
            '--collection',
            'tasks',
            '--title',
            title,
            '--description',
            'D',
            '--as',
            'sol',
            '--json',
            ...more,
          )
        ).out,
      ).id as string;

    // Field study 7: the photo the person sent never reached the worker.
    it('carry the photo the person sent to the item made from the message, and say where to open it', async () => {
      const sent = person('the button looks wrong, see the photo', [
        { filename: 'phone.png', bytes: Buffer.from('png-bytes') },
      ]);
      const fix = await item('Show the button', '--from-message', String(sent.id));

      const shown = await otea('show', fix, '--as', 'worker');
      expect(shown.out).toContain(
        '1 file the person sent is attached to this item as evidence: open it from the paths listed under Evidence.',
      );
      const json = JSON.parse((await otea('show', fix, '--as', 'worker', '--json')).out);
      const [file] = json.evidence;
      expect(file).toMatchObject({ filename: 'phone.png', kind: 'image' });
      expect(readFileSync(file.path, 'utf8')).toBe('png-bytes');
    });

    // Owner decision (D-808a25, D-75bba5): one screenshot, two things asked: the first item made
    // from the message takes it, the second does not and the answer says to attach.
    it('leave the photo off a second item made from the same message, and tell the assistant to attach it', async () => {
      const sent = person('the button looks wrong (photo), and add dark mode', [
        { filename: 'phone.png', bytes: Buffer.from('png-bytes') },
      ]);
      const fix = await item('Show the button', '--from-message', String(sent.id));
      const second = await otea(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Dark mode',
        '--description',
        'D',
        '--from-message',
        String(sent.id),
        '--as',
        'sol',
      );
      const dark = /TASKS-\d+/.exec(second.out)?.[0] ?? '';

      expect(second.out).toMatch(
        new RegExp(`Warning: ${dark} did not take the file.*otea attach ${dark}`),
      );
      const withPhoto = JSON.parse((await otea('show', fix, '--as', 'worker', '--json')).out);
      const without = JSON.parse((await otea('show', dark, '--as', 'worker', '--json')).out);
      expect(withPhoto.evidence).toHaveLength(1);
      expect(without.evidence ?? []).toHaveLength(0);
    });

    it('link the items they produced, and the item says where it came from', async () => {
      const sent = person('the Aprobar button is hidden on the phone');
      const fix = await item('Show the button', '--from-message', String(sent.id));
      const test = await item('Test on a phone');

      const said = await otea(
        'say',
        `Made ${fix} and ${test}.`,
        '--reply-to',
        String(sent.id),
        '--request',
        '--links',
        `${fix}, ${test}`,
        '--as',
        'sol',
      );

      expect(said.out).toContain(`as a request -> ${fix}, ${test}`);
      const turn = conversation();
      expect(turn.map(({ kind, links }) => [kind, links])).toEqual([
        ['request', [fix, test]],
        ['request', [fix, test]],
      ]);
      const shown = await otea('show', test, '--as', 'worker');
      expect(shown.out).toContain(
        `Asked in the conversation, message ${sent.id} (request): "the Aprobar button is hidden on the phone"`,
      );
      // The assistant, who reads where an item stands and not its page, is told where it came from.
      expect((await otea('show', test, '--as', 'sol')).out).toContain(
        `Asked in the conversation, message ${sent.id} (request): "the Aprobar button is hidden on the phone"`,
      );
      const json = JSON.parse((await otea('show', fix, '--as', 'worker', '--json')).out);
      expect(json.fromMessages).toEqual([
        expect.objectContaining({ id: sent.id, kind: 'request' }),
      ]);
      expect(
        JSON.parse((await otea('show', await item('Unrelated'), '--as', 'worker', '--json')).out)
          .fromMessages,
      ).toBeUndefined();
    });

    it('show on the next item a worker is offered', async () => {
      const sent = person('add dark mode');
      const dark = await item('Dark mode', '--from-message', String(sent.id));

      const next = await otea('next', '--as', 'worker');

      expect(next.out).toContain(dark);
      expect(next.out).toContain(`Asked in the conversation, message ${sent.id} (request)`);
    });

    it('make a consultation of a question the assistant answers', async () => {
      const sent = person('why is the lease 15 minutes?');
      // Unread, it is no sure target: the assistant reads it first.
      const refused = await otea('say', 'It covers a long build.', '--consultation', '--as', 'sol');
      expect(refused.code).toBe(8);
      expect(refused.err).toContain('--reply-to');
      await otea('conversation', '--as', 'sol');

      const said = await otea('say', 'It covers a long build.', '--consultation', '--as', 'sol');

      expect(said.out).toContain('as a consultation');
      expect(conversation().map(({ kind, root }) => [kind, root])).toEqual([
        ['consultation', sent.id],
        ['consultation', sent.id],
      ]);
    });

    it('are one or the other, never both, and need a message to classify', async () => {
      person('hi');
      const both = await otea('say', 'x', '--request', '--consultation', '--as', 'sol');
      expect(both.code).toBe(2);

      repo.remove();
      ({ repo, otea } = seeded.fresh());
      await otea('profile', '--role', 'assistant', '--as', 'sol');
      const none = await otea('say', 'x', '--request', '--as', 'sol');
      expect(none.code).not.toBe(0);
      expect(none.err).toContain('There is no message of the person to classify');
    });

    it('keep the person’s correction when the assistant says the turn again', async () => {
      const sent = person('what about dark mode?');
      await otea('conversation', '--as', 'sol');
      await otea('say', 'Filed.', '--request', '--as', 'sol');
      // The person taps "consulta" on the desk.
      inProject((project) =>
        project.db
          .prepare(
            "UPDATE conversation_messages SET kind = 'consultation', kind_by = 'person' WHERE id = ?",
          )
          .run(sent.id),
      );

      const again = await otea('say', 'Still a request.', '--request', '--as', 'sol');

      expect(again.out).toContain('The person set this turn as consultation: that stays.');
    });

    it('a say with no --reply-to is a notice: its --links are its own and the person’s turns keep their kind and links', async () => {
      const sent = person('retries with backoff?');
      await otea('conversation', '--as', 'sol');
      await otea(
        'say',
        'A design question.',
        '--reply-to',
        String(sent.id),
        '--consultation',
        '--as',
        'sol',
      );
      const fix = await item('Retry with backoff');

      const notice = await otea(
        'say',
        `${fix} is ready for your review.`,
        '--links',
        fix,
        '--as',
        'sol',
      );

      expect(notice.code).toBe(0);
      expect(
        conversation().map(({ author, kind, links, replyTo }) => [author, kind, links, replyTo]),
      ).toEqual([
        ['person', 'consultation', [], null],
        ['assistant', 'consultation', [], sent.id],
        ['assistant', null, [fix], null],
      ]);
      const shown = JSON.parse((await otea('show', fix, '--as', 'worker', '--json')).out);
      expect(shown.fromMessages).toBeUndefined();
    });

    it('a question with --option and --recommend comes with buttons, and is refused with a bad count', async () => {
      person('is a boss on floor 3 a good idea?');
      await otea('conversation', '--as', 'sol');

      const asked = await otea(
        'say',
        'What do I do with it?',
        '--option',
        'Note it',
        '--option',
        'Leave it as an idea',
        '--recommend',
        '1',
        '--as',
        'sol',
      );

      expect(asked.code).toBe(0);
      expect(conversation().at(-1)).toMatchObject({
        options: ['Note it', 'Leave it as an idea'],
        recommended: 1,
      });
      const one = await otea('say', 'x?', '--option', 'only one', '--as', 'sol');
      expect(one.code).not.toBe(0);
      expect(one.err).toContain('2 to 4');
    });

    it('a card that sends an item back needs its note and an item in the person’s review: nothing is said otherwise', async () => {
      const half = await otea('say', 'Back?', '--send-back', 'CAM-1', '--as', 'sol');
      expect(half.code).toBe(2);
      expect(half.err).toContain('--send-back <id> and --note');

      const none = await otea(
        'say',
        'Send it back?',
        '--send-back',
        'CAM-1',
        '--note',
        'less green',
        '--option',
        'Send it back',
        '--option',
        'No',
        '--as',
        'sol',
      );
      expect(none.code).not.toBe(0);
      expect(conversation()).toEqual([]);
    });

    it('an item comes from a message or from a Bandeja note, not both', async () => {
      const sent = person('add dark mode');

      const { code, err } = await otea(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Dark mode',
        '--description',
        'D',
        '--from-message',
        String(sent.id),
        '--from-note',
        'B-1',
        '--as',
        'sol',
      );

      expect(code).not.toBe(0);
      expect(err).toContain('a message or a note, not both');
      expect(JSON.parse((await otea('list', '--as', 'sol', '--json')).out)).toEqual([]);
    });

    it('--from-message of a message that is no turn of the person’s is refused before the item is made', async () => {
      const hi = person('hi');
      await otea('conversation', '--as', 'sol');
      // Answered first, so the notice of its own that follows leaves nothing unanswered.
      await otea('say', 'Hello.', '--reply-to', String(hi.id), '--as', 'sol');
      await otea('say', 'A notice.', '--as', 'sol');
      const notice = conversation().at(-1)?.id;

      const { code, err } = await otea(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Orphan',
        '--description',
        'D',
        '--from-message',
        String(notice),
        '--as',
        'sol',
      );

      expect(code).not.toBe(0);
      expect(err).toContain('notice');
      expect(JSON.parse((await otea('list', '--as', 'sol', '--json')).out)).toEqual([]);
    });

    it('--from-message is the assistant’s alone, and refused before the item is made', async () => {
      const sent = person('add dark mode');

      const { code, err } = await otea(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Dark mode',
        '--description',
        'D',
        '--from-message',
        String(sent.id),
        '--as',
        'worker',
      );

      expect(code).toBe(7);
      expect(err).toContain('Only the assistant links the conversation to items');
      const list = JSON.parse((await otea('list', '--as', 'worker', '--json')).out);
      expect(list).toEqual([]);
    });
  });

  describe('as MCP tools', () => {
    it('serves conversation and say, which say as the assistant only', async () => {
      const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
      const client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
      try {
        const { tools } = await client.listTools();
        expect(tools.map(({ name }) => name)).toEqual(
          expect.arrayContaining(['conversation', 'say']),
        );
        // No tool posts as the person: the tools that touch the conversation are these two.
        expect(
          tools
            .map(({ name }) => name)
            .filter((name) => /conversation|say|message|post/.test(name))
            .sort(),
        ).toEqual(['conversation', 'say']);
        person('hello from the desk');

        const read = (await client.callTool({ name: 'conversation', arguments: {} })) as {
          content: { text: string }[];
        };
        expect(read.content[0]?.text).toContain('hello from the desk');
        await client.callTool({
          name: 'say',
          arguments: { text: 'hi', reply_to: '1', request: false },
        });

        expect(conversation().map(({ author }) => author)).toEqual(['person', 'assistant']);
      } finally {
        await client.close();
      }
    });
  });
});
