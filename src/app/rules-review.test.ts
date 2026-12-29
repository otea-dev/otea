import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMANDS } from '../cli/commands.ts';
import {
  type Cli,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from '../cli/testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { forgetHarness, selectListenerProcesses } from '../store/queries.ts';
import { postPersonMessage } from './conversation.ts';
import { pairDevice } from './devices.ts';
import { openMachine } from './machine.ts';
import { pendingOf } from './pending.ts';
import { hearAgent } from './presence.ts';
import { openProject, type Project } from './project.ts';
import { reviewView } from './review-due.ts';
import { readRuleFiles } from './rule-files.ts';
import { addRule, listRules } from './rules.ts';

// The clash review: when the assistant is handed the rules and the project's rule files, and what a
// tap of the person's on a clash does.
describe('the review of the person’s rules for clashes', () => {
  let repo: TempRepo;
  let otea: Cli;
  let project: Project;
  let server: OteaServer;
  let client: Client;

  const DESK = '192.168.1.24';
  const PHONE = '192.168.1.50';
  const AGENTS = '# Notes\n\nNever write tests for small changes.\nUse spaces.\n';

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'quill');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    writeFileSync(join(repo.dir, 'AGENTS.md'), AGENTS);
    project = openProject(repo.dir);
    server = createServer(project, {
      token: TOKEN,
      machine: openMachine(),
      lan: { addresses: [DESK] },
    });
    hearAgent(project.db, {
      agent: 'sol',
      channel: 'mcp',
      session: process.pid,
      launcher: process.pid,
    });
    const declared = selectListenerProcesses(project.db).get('sol')?.harness;
    if (declared != null) forgetHarness(project.db, 'sol', declared);
    const mcp = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
    client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    server.close();
    server.machine.close();
    withMachine((machine) => machine.exec('DELETE FROM rules; DELETE FROM rule_acts'));
    project.db.close();
    repo.remove();
  });

  function withMachine<T>(use: (machine: ReturnType<typeof openMachine>) => T): T {
    const machine = openMachine();
    try {
      return use(machine);
    } finally {
      machine.close();
    }
  }

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return {
      error: reply.isError === true,
      text: reply.content.map(({ text }) => text).join('\n'),
    };
  };
  const wait = async () => (await call('wait', { assistant: true, timeout: 1 })).text;
  const rule = (text: string, list: 'project' | 'general' = 'project') =>
    withMachine((machine) => addRule(project, machine, { list, text }));
  const lists = () => withMachine((machine) => listRules(project, machine));
  const REVIEW = /Look over the person's rules for clashes/;

  // The lists and files have been still for long enough.
  const still = () =>
    project.db.exec("UPDATE rule_review SET seen_at = '2000-01-01T00:00:00.000Z'");
  // A wait sees the change, then the time passes.
  const due = async () => {
    expect(await wait()).not.toMatch(REVIEW);
    still();
  };

  // This computer's signed-in browser, or a paired phone on the home network.
  const request = (path: string, body?: unknown, from: 'desk' | 'phone' = 'desk') => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    const cookie =
      from === 'desk'
        ? SESSION_COOKIE
        : `otea_device_4400=${pairDevice(server.machine, 'Pixel').token}`;
    return Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api${path}`,
        {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            host,
            origin: `http://${host}`,
            cookie,
            'content-type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };

  const taken = () => call('rules_review', {});
  const answer = (clash: string[]) => call('rules_review', { clash });
  const tap = (message: number, body: Record<string, unknown>) =>
    request(`/conversation/messages/${message}/answer`, body);
  const openCards = () => reviewView(project).open.map(({ message }) => message);
  const ask = async (clash: string) => {
    await taken();
    const done = await answer([clash]);
    expect(done.error, done.text).toBe(false);
    return openCards().at(-1) as number;
  };
  const CLASH = 'p1 || AGENTS.md: Never write tests';

  it('costs nothing with no rule', async () => {
    expect(await wait()).not.toMatch(REVIEW);
    still();
    expect(await wait()).not.toMatch(REVIEW);
    expect(reviewView(project)).toMatchObject({ state: 'none', changed: false, open: [] });
  });

  it('is handed over once, after the lists were still a while, its texts quoted', async () => {
    rule('Always write tests');
    await due();

    const first = await wait();

    expect(first).toMatch(REVIEW);
    expect(first).toContain('> p1 Always write tests');
    expect(first).toContain('> Never write tests for small changes.');
    expect(await wait()).not.toMatch(REVIEW);
    expect(reviewView(project).state).toBe('running');
  });

  it('comes after what the person wrote', async () => {
    rule('Always write tests');
    await due();
    postPersonMessage(project, { text: 'Hola' });

    const first = await wait();

    expect(first).toContain('Hola');
    expect(first).not.toMatch(REVIEW);
  });

  it('is offered again when nobody answered, a few times and no more', async () => {
    rule('Always write tests');
    await due();
    const offered: boolean[] = [];
    for (let n = 0; n < 5; n++) {
      offered.push(REVIEW.test(await wait()));
      project.db.exec("UPDATE rule_review SET offered_at = '2000-01-01T00:00:00.000Z'");
    }

    expect(offered).toEqual([true, true, true, false, false]);
  });

  it('is handed at once when the person asks, from the phone too', async () => {
    rule('Always write tests');

    const response = await request('/rules/review', {}, 'phone');

    expect(response.status, await response.clone().text()).toBeLessThan(300);
    expect(await wait()).toMatch(REVIEW);
  });

  it('is not due again until a list or a file changes', async () => {
    rule('Always write tests');
    await taken();
    expect((await call('rules_review', { none: true })).error).toBe(false);

    expect(reviewView(project)).toMatchObject({
      state: 'none',
      changed: false,
      reviewed: { by: 'sol' },
    });
    await due();
    expect(await wait()).not.toMatch(REVIEW);

    writeFileSync(join(repo.dir, 'AGENTS.md'), `${AGENTS}Use tabs.\n`);
    expect(reviewView(project).changed).toBe(true);
    await due();
    expect(await wait()).toMatch(REVIEW);
  });

  it('asks a clash as a card that waits for the person', async () => {
    rule('Always write tests');

    const card = await ask(CLASH);

    expect(reviewView(project).open).toMatchObject([
      {
        message: card,
        sides: [
          { kind: 'rule', ref: 'p1', text: 'Always write tests' },
          { kind: 'file', path: 'AGENTS.md', text: 'Never write tests for small changes.' },
        ],
      },
    ]);
    expect(pendingOf(project).entries.filter(({ kind }) => kind === 'assistant')).toHaveLength(1);
  });

  it('refuses a clash it cannot verify, more than three, and an agent that is not the assistant', async () => {
    rule('Always write tests');
    await taken();

    for (const clash of [
      ['p1 || AGENTS.md: Always deploy on Friday'],
      ['p9 || AGENTS.md: Use spaces'],
      ['p1 || ../other.md: Use spaces'],
      ['p1'],
      ['p1 || p1'],
    ]) {
      expect((await answer(clash)).error, clash[0]).toBe(true);
    }
    const four = await answer(
      ['Never write tests', 'Use spaces', 'Notes', 'for small changes'].map((words, n) =>
        n === 3 ? 'AGENTS.md: # Notes || AGENTS.md: Use spaces' : `p1 || AGENTS.md: ${words}`,
      ),
    );
    expect(four.error, four.text).toBe(true);
    expect((await otea('rules', 'review', '--none', '--as', 'quill')).code).not.toBe(0);
    expect(openCards()).toEqual([]);
  });

  it('removes the rule that lost, and does not ask that clash again', async () => {
    rule('Always write tests');
    const card = await ask(CLASH);

    const response = await tap(card, { option: 2 });

    expect(response.status, await response.clone().text()).toBeLessThan(300);
    expect(lists().project).toEqual([]);
    expect(reviewView(project).open).toEqual([]);

    rule('Always write tests');
    await taken();
    const again = await answer(['p2 || AGENTS.md: Never write tests']);
    expect(again.text).toContain('already settled');
    expect(openCards()).toEqual([]);
  });

  it('rewords the rule that lost with the note sent with the tap', async () => {
    rule('Always write tests');
    const card = await ask(CLASH);

    await tap(card, { option: 2, note: 'Write tests for what breaks' });

    expect(lists().project.map(({ text }) => text)).toEqual(['Write tests for what breaks']);
  });

  it('takes back a tap: the rule returns and the card waits again', async () => {
    rule('Always write tests');
    const card = await ask(CLASH);
    await tap(card, { option: 2 });

    const response = await request(`/conversation/messages/${card}/unanswer`, {});

    expect(response.status, await response.clone().text()).toBeLessThan(300);
    expect(lists().project.map(({ text }) => text)).toEqual(['Always write tests']);
    expect(openCards()).toEqual([card]);
  });

  it('makes a task of theirs when the file is what must change, and writes no file', async () => {
    await otea('board', 'add', 'Cambios', '--template', 'changes');
    rule('Always write tests');
    const card = await ask(CLASH);

    const response = await tap(card, { option: 1 });

    expect(response.status, await response.clone().text()).toBeLessThan(300);
    const item = project.db.prepare('SELECT item FROM rule_clashes').get() as { item: string };
    expect((await otea('show', item.item)).out).toContain('Never write tests for small changes.');
    expect(lists().project).toHaveLength(1);
    expect(readFileSync(join(repo.dir, 'AGENTS.md'), 'utf8')).toBe(AGENTS);
  });

  it('says there is no board to put the change on, and changes nothing', async () => {
    rule('Always write tests');
    const card = await ask(CLASH);
    // Only the built-in board is left.
    project.db.exec("UPDATE boards SET archived_at = '2026-01-01' WHERE builtin = 0");

    const response = await tap(card, { option: 1 });

    expect(await response.text()).toContain('no board of yours');
    expect(openCards()).toEqual([card]);
  });

  it('changes a rule of all projects from the computer alone', async () => {
    rule('Always write tests', 'general');
    const card = await ask('g1 || AGENTS.md: Never write tests');

    const response = await request(`/conversation/messages/${card}/answer`, { option: 2 }, 'phone');

    expect(response.status).toBe(403);
    expect(lists().general).toHaveLength(1);
    expect(openCards()).toEqual([card]);
  });

  it('reads the project’s rule files alone, and says what it did not read', () => {
    const outside = join(repo.dir, '..', `outside-${process.pid}`);
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.md'), 'secret\n');
    mkdirSync(join(repo.dir, '.claude'), { recursive: true });
    symlinkSync(outside, join(repo.dir, '.claude', 'rules'), 'junction');
    writeFileSync(join(repo.dir, 'CLAUDE.md'), 'x'.repeat(9_000));
    mkdirSync(join(repo.dir, 'GEMINI.md'));

    const files = readRuleFiles([repo.dir]);

    expect(files.map(({ path, cut, problem }) => [path, cut, problem])).toEqual([
      ['AGENTS.md', undefined, undefined],
      ['CLAUDE.md', 9_000, undefined],
      ['GEMINI.md', undefined, 'unreadable'],
      ['.claude/rules', undefined, 'outside'],
    ]);
    expect(files.map(({ text }) => text).join('')).not.toContain('secret');
  });
});
