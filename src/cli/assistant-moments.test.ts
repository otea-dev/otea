import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import { projectLanguage } from '../app/project-language.ts';
import { greetingLine } from '../core/agent-prompts.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// The assistant's text no longer carries what is needed at one moment only: Otea says it when the
// moment comes. Each moved rule is checked at its command (the wake's are in
// app/assistant-wake-words.test.ts).
describe('what the assistant is told at its moment', () => {
  let repo: TempRepo;
  let otea: Cli;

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
  const ok = async (...args: string[]) => {
    const run = await otea(...args);
    expect(run.code, run.err).toBe(0);
    return run.out;
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    await ok('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'sol', 'luna');
    await ok('profile', '--role', 'assistant', '--as', 'sol');
  });

  afterEach(() => repo.remove());

  it('greets first in the conversation, only while nothing was said, on a project with boards', async () => {
    presetCollection(repo.dir, 'tasks');
    const greeting = greetingLine(inProject(projectLanguage), 'sol');

    expect(await ok('conversation', '--as', 'sol')).toContain(greeting);
    await ok('say', 'Hello, I listen here.', '--as', 'sol');
    expect(await ok('conversation', '--as', 'sol')).not.toContain(greeting);
  });

  it('says to offer a board when none fits, while a message of the person’s waits', async () => {
    presetCollection(repo.dir, 'tasks');
    person('book me a flight to Lisbon');

    expect(await ok('conversation', '--as', 'sol')).toContain('offer a board that would');
    await ok('say', 'Nothing here books flights.', '--reply-to', '1', '--as', 'sol');
    expect(await ok('conversation', '--as', 'sol')).not.toContain('offer a board that would');
  });

  it('says it in the wait too, for a later message and for one still unanswered, once', async () => {
    presetCollection(repo.dir, 'tasks');
    const offers = (text: string) => text.split('offer a board that would').length - 1;
    person('hello');
    await ok('say', 'Hello.', '--reply-to', '1', '--as', 'sol');
    person('book me a flight to Lisbon');

    expect(offers(await ok('wait', '--assistant', '--as', 'sol'))).toBe(1);
    // Read and left unanswered: the next wait brings it back, with the same rule.
    expect(offers(await ok('wait', '--assistant', '--as', 'sol'))).toBe(1);
  });

  it('says that no start is to be told before the agent is launched, once a request is answered', async () => {
    presetCollection(repo.dir, 'tasks');
    const sent = person('add the login page');
    const made = JSON.parse(
      await ok(
        ...['create', '--collection', 'tasks', '--title', 'Login page'],
        ...['--from-message', String(sent.id), '--as', 'sol', '--json'],
      ),
    ) as { id: string };

    const said = await ok(
      ...['say', `Queued as ${made.id}.`, '--reply-to', String(sent.id)],
      ...['--request', '--links', made.id, '--as', 'sol'],
    );
    expect(said).toContain('only after you launched one');

    const other = person('what time is it?');
    const chat = await ok(
      ...['say', 'Noon.', '--reply-to', String(other.id), '--consultation', '--as', 'sol'],
    );
    expect(chat).not.toContain('only after you launched one');
  });

  it('says how to answer a request when its item is made, to the assistant only', async () => {
    presetCollection(repo.dir, 'tasks');
    const sent = person('add the login page');
    const make = (as: string, from: string[]) =>
      ok('create', '--collection', 'tasks', '--title', 'Login page', ...from, '--as', as);

    const made = await make('sol', ['--from-message', String(sent.id)]);
    expect(made).toContain(`--reply-to ${sent.id} --request --links <ids> --as sol`);
    expect(made).toContain('«How I check it» lines');
    expect(made).toContain('no figure you did not compute');
    // A second item of the same message is told in one short line: the whole was just read.
    const second = await make('sol', ['--from-message', String(sent.id)]);
    expect(second).toContain(`Reply once for all the items of message ${sent.id}`);
    expect(second).not.toContain('«How I check it» lines');
    expect(await make('luna', [])).not.toContain('--request');
  });

  it('says what to tell the person once an edit is passed to the worker', async () => {
    presetCollection(repo.dir, 'tasks');
    await ok('create', '--collection', 'tasks', '--title', 'Login page', '--as', 'sol', '--json');
    const [item] = JSON.parse(await ok('list', '--json')) as { id: string }[];

    const told = await ok(
      ...['update', item?.id ?? '', '--title', 'Sign-in page'],
      ...['--tell', 'it is called sign in now', '--as', 'sol'],
    );
    expect(told).toContain('never that the work itself changed before it is handed in');
    expect(told).toContain('their approval was of the earlier request');
  });

  it('says where the first board waits, and how to say it, at its hand-in', async () => {
    const made = await ok(
      ...['board', 'draft', '--new', 'Changes', '--why', 'Add a login', '--template', 'todos'],
      ...['--as', 'sol', '--json'],
    );
    const { item } = JSON.parse(made) as { item: string };
    const definition = await ok('board', 'draft', item, '--as', 'sol');

    const handed = await ok(...['board', 'draft', item, '--definition', definition, '--as', 'sol']);
    expect(handed).toContain('it waits in Your turn');
    expect(handed).toContain('tap Publish');
    expect(handed).toContain(`--reply-to <message id> --links ${item}`);
    expect(handed).toContain('the first item comes next');
  });
});
