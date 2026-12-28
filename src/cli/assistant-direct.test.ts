import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantStatus, holdPost, releasePost } from '../app/assistant.ts';
import { setAssistantAgents } from '../app/assistant-agents.ts';
import { recordDirectChoice } from '../app/assistant-consent.ts';
import { changeLink } from '../app/assistant-link.ts';
import { listConversation, postPersonMessage } from '../app/conversation.ts';
import { withMachine } from '../app/machine.ts';
import { beatProcess } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// The command line in a project whose assistant Otea holds
// (docs/specs/2026-12-23-assistant-connection.md): the held program is handed the messages and its
// words are the answer, and a pasted session takes the post back once the person switches.
describe('the command line of an assistant Otea holds', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol');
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

  // What the signed-in desk records on this computer when the person connects it.
  const chose = (dataDir?: string) =>
    inProject((project) =>
      withMachine(process.env, (machine) =>
        recordDirectChoice(
          machine,
          { identity: project.identity, dataDir: dataDir ?? project.dataDir },
          { harness: 'claude', command: null, permission: null, on: true },
        ),
      ),
    );
  // The person connects it directly; this process stands for the server, and the one above it for
  // the program the commands run under.
  const connect = (running = true, chosen = true) => {
    if (chosen) chose();
    inProject((project) => {
      beatProcess(project.db, process.pid);
      changeLink(project.db, {
        mode: 'direct',
        harness: 'claude',
        state: 'ready',
        server: process.pid,
        program: running ? { pid: process.ppid, started: null } : null,
      });
      holdPost(project.db);
    });
  };
  const person = (text: string) =>
    inProject((project) => postPersonMessage(project, { text }).message);

  it('lets the assistant Otea holds in each project of one home write, under one name', async () => {
    const repos = [tempGitRepo(), tempGitRepo(), tempGitRepo()];
    try {
      const [one, two, byHand] = await Promise.all(
        repos.map(async ({ dir }) => {
          const cli = cliAt(dir);
          await cli('init', '--local');
          return { dir, cli };
        }),
      );
      if (!one || !two || !byHand) throw new Error('three projects');
      for (const { dir } of [one, two]) {
        const project = openProject(dir);
        withMachine(process.env, (machine) =>
          recordDirectChoice(machine, project, {
            harness: 'claude',
            command: null,
            permission: null,
            on: true,
          }),
        );
        beatProcess(project.db, process.pid);
        changeLink(project.db, {
          mode: 'direct',
          harness: 'claude',
          state: 'ready',
          server: process.pid,
          program: { pid: process.ppid, started: null },
        });
        expect(holdPost(project.db)).toBe('assistant');
        project.db.close();
      }
      const say = async (cli: Cli) => (await cli('say', 'News', '--as', 'assistant')).code;

      expect(await say(one.cli)).toBe(0);
      expect(await say(two.cli)).toBe(0);
      // One of the same name connected by hand elsewhere is neither bound nor refused by them.
      await byHand.cli('profile', '--role', 'assistant', '--as', 'assistant');
      expect(await say(byHand.cli)).toBe(0);
      expect(await say(one.cli)).toBe(0);
    } finally {
      for (const each of repos) each.remove();
    }
  });

  it('takes a database that says direct with nothing chosen on this computer as connected by hand', async () => {
    const sent = person('Is it ready?');
    connect(true, false);
    const reply = () => otea('say', 'Yes', '--reply-to', String(sent.id), '--as', 'sol');

    expect((await reply()).code).toBe(0);
  });

  it('takes a choice made for another folder as none', async () => {
    const sent = person('Is it ready?');
    chose(join(repo.dir, 'moved', 'from'));
    connect(true, false);

    const reply = await otea('say', 'Yes', '--reply-to', String(sent.id), '--as', 'sol');

    expect(reply.code).toBe(0);
  });

  it('refuses to wait for messages and to reply to them, and still sends cards and news', async () => {
    const sent = person('Is it ready?');
    connect();

    for (const argv of [
      ['wait', '--assistant', '--as', 'sol'],
      ['say', 'Yes', '--reply-to', String(sent.id), '--as', 'sol'],
    ]) {
      const refused = await otea(...argv);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('Otea hands you my messages here');
    }

    const news = await otea('say', 'Something landed', '--as', 'sol');
    expect(news.code).toBe(0);
    // Nothing tells it to answer with a say.
    expect(news.out + news.err).not.toContain('--reply-to');
    const card = await otea('say', 'Which one?', '--option', 'A', '--option', 'B', '--as', 'sol');
    expect(card.code).toBe(0);
    const read = await otea('conversation', '--as', 'sol');
    expect(read.out).not.toMatch(/--reply-to|otea wait/);
  });

  // What the program writes between commands does not reach the person whole: where an item is
  // made, and read last, it is told to answer whole now and ask for the start, which Otea hands after.
  it('says after an item made from a message that the answer comes now and asks for the start', async () => {
    const make = async (title: string, ...more: string[]) =>
      (await otea('create', '--collection', 'tasks', '--title', title, ...more)).out;
    const asked = person('Add a search, and sort the list');
    // By hand it says nothing of the kind.
    const manual = await make('Search', '--from-message', String(asked.id), '--as', 'sol');
    expect(manual).not.toContain('Next,');

    connect();
    // Whole at the first item of a message, short after it.
    const more = person('Sort the list, and the pages');
    const made = await make('Sort the list', '--from-message', String(more.id), '--as', 'sol');
    const next = made.trim().split('\n').at(-1);
    expect(next).toMatch(/once every item of this message is made/);
    expect(next).toMatch(/start no agent now.*write your whole answer/);
    expect(next).toMatch(/joined or left out.*check.*@otea start <ids>/);
    expect(next).not.toMatch(/before any other command|only after that|whether an agent started/);
    const second = await make('Sort the pages', '--from-message', String(more.id), '--as', 'sol');
    expect(second).toMatch(/write your whole answer last.*as said at its first/);
    expect(second).not.toContain('start no agent now');
    // Where they are asked first, the start is not Otea's to hand: it is said as before.
    inProject((project) => setAssistantAgents(project, 'ask'));
    const last = person('And a filter');
    const asks = await make('Filter', '--from-message', String(last.id), '--as', 'sol');
    expect(asks).toMatch(/start an agent if one is to start.*then write your whole answer last/);
    expect(asks).not.toContain('@otea start');
    // Only for what it makes from their message: nobody else is told, and no item of its own.
    expect(await make('Another', '--as', 'sol')).not.toContain('Next,');
    expect(await make('One of a worker', '--as', 'vega')).not.toContain('Next,');
  });

  it('refuses anyone the post while Otea holds it and runs no program', async () => {
    connect(false);
    const refused = await otea('say', 'Me too', '--as', 'sol');

    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('connected to Otea directly');
    expect(inProject((project) => listConversation(project).messages)).toEqual([]);
  });

  it('tells a session that waits that it is no longer the assistant, and hands it back what is owed', async () => {
    const waiting = otea('wait', '--assistant', '--as', 'sol', '--timeout', '60s');
    await until(
      () => inProject((project) => assistantStatus(project.db)?.state) === 'listening',
      20_000,
    );
    connect();
    const gone = await waiting;
    expect(gone.code).not.toBe(0);
    expect(gone.err).toContain('sol');

    const sent = person('Still there?');
    inProject((project) => {
      changeLink(project.db, { mode: 'manual', state: null, program: null, server: null });
      releasePost(project.db);
    });
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    const woke = await otea('wait', '--assistant', '--as', 'sol', '--json', '--timeout', '30s');
    expect(JSON.parse(woke.out)).toMatchObject({ kind: 'person_message', ref: String(sent.id) });
  }, 60_000);
});
