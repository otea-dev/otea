import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMANDS } from '../cli/commands.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
  tempGitRepo,
} from '../cli/testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { forgetHarness, selectListenerProcesses } from '../store/queries.ts';
import { postPersonMessage } from './conversation.ts';
import { pairDevice } from './devices.ts';
import { clockSignature } from './liveness.ts';
import { openMachine } from './machine.ts';
import { pendingOf } from './pending.ts';
import { hearAgent } from './presence.ts';
import { addPathToProject, openProject, type Project } from './project.ts';
import { reviewView, snapshotNow, takeReview } from './review-due.ts';
import { readRuleFiles } from './rule-files.ts';
import { addRule, listRules } from './rules.ts';
import { answerReview } from './rules-review.ts';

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
  const request = (
    path: string,
    body?: unknown,
    from: 'desk' | 'phone' = 'desk',
    method = body === undefined ? 'GET' : 'POST',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    const cookie =
      from === 'desk'
        ? SESSION_COOKIE
        : `otea_device_4400=${pairDevice(server.machine, 'Pixel').token}`;
    return Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api${path}`,
        {
          method,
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
    const [waiting, ...rest] = pendingOf(project).entries.filter(
      ({ kind }) => kind === 'assistant',
    );
    expect(rest).toEqual([]);
    // A row names the two sources; what agents read stays whole.
    expect(waiting?.clash).toEqual([{ list: 'project' }, { path: 'AGENTS.md' }]);
    expect(waiting?.text).toContain('Never write tests for small changes.');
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

  it('quotes a line of a list without its marker, and still finds that line on the tap', async () => {
    await otea('board', 'add', 'Cambios', '--template', 'changes');
    writeFileSync(
      join(repo.dir, 'AGENTS.md'),
      '- Never write tests for small changes.\n1. Use spaces.\n',
    );
    rule('Always write tests');
    rule('Use tabs');
    const first = await ask('p1 || AGENTS.md: Never write tests');
    const second = await ask('p2 || AGENTS.md: Use spaces');

    expect(reviewView(project).open.map(({ sides }) => sides[1]?.text)).toEqual([
      'Never write tests for small changes.',
      'Use spaces.',
    ]);
    const response = await tap(first, { option: 1 });
    expect(response.status, await response.clone().text()).toBeLessThan(300);
    expect(openCards()).toEqual([second]);
  });

  it('puts the change on a board of tasks in another language than English', async () => {
    const person = cliAt(repo.dir);
    const added = await person('board', 'add', 'Tareas', '--template', 'tasks', '--lang', 'es');
    expect(added.code, added.err).toBe(0);
    // It is the only board of theirs left to put the change on.
    project.db.exec(
      "UPDATE boards SET archived_at = '2026-01-01' WHERE builtin = 0 AND collection <> 'Tareas'",
    );
    rule('Always write tests');
    const card = await ask(CLASH);

    const response = await tap(card, { option: 1 });

    expect(response.status, await response.clone().text()).toBeLessThan(300);
    const item = project.db.prepare('SELECT item FROM rule_clashes').get() as { item: string };
    expect((await otea('show', item.item)).out).toContain('Never write tests for small changes.');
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

  const card = () => openCards().at(-1) as number;
  const status = async (message: number, body: Record<string, unknown>) =>
    (await tap(message, body)).status;
  const texts = () => lists().project.map(({ text }) => text);
  const BREAKS = /\r\n|[\r\n\v\f\u0085\u2028\u2029]/;

  it('never removes both sides of a pair through two cards that share a rule', async () => {
    rule('Always write tests');
    rule('Skip tests on small changes');
    const first = await ask('p1 || p2');
    const second = await ask('p1 || AGENTS.md: Never write tests');

    expect(await status(second, { option: 2 })).toBeLessThan(300);

    expect(openCards()).toEqual([]);
    expect(await status(first, { option: 1 })).toBeGreaterThanOrEqual(400);
    expect(texts()).toEqual(['Skip tests on small changes']);
  });

  it('refuses a tap once the line of the file it names is gone', async () => {
    rule('Always write tests');
    const message = await ask(CLASH);
    writeFileSync(join(repo.dir, 'AGENTS.md'), '# Notes\n');

    const response = await tap(message, { option: 2 });

    // Not «that rule changed»: the page words this one as a text of the two.
    expect(await response.text()).toContain('"why":"text_changed"');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(texts()).toEqual(['Always write tests']);
  });

  it('closes a card whose rule the person removed from the page', async () => {
    rule('Always write tests');
    await ask(CLASH);

    const response = await request('/rules/p1', undefined, 'desk', 'DELETE');

    expect(response.status).toBeLessThan(300);
    expect(openCards()).toEqual([]);
  });

  it('frees the card’s place when they answer it with words of their own', async () => {
    rule('Always write tests');
    const message = await ask(CLASH);

    postPersonMessage(project, { text: 'Lo miro luego', replyTo: message });

    expect(openCards()).toEqual([]);
    await taken();
    expect((await answer([CLASH])).text).toContain('already settled');
  });

  it('asks again a clash the assistant withdrew', async () => {
    rule('Always write tests');
    const message = await ask(CLASH);
    expect((await call('say', { withdraw: String(message) })).error).toBe(false);

    await ask(CLASH);

    expect(openCards()).toHaveLength(1);
    expect(card()).not.toBe(message);
  });

  it('ends a request nobody answered after its last try, and says it was not done', async () => {
    rule('Always write tests');
    await request('/rules/review', {});
    for (let n = 0; n < 4; n++) {
      await wait();
      project.db.exec("UPDATE rule_review SET offered_at = '2000-01-02T00:00:00.000Z'");
      // Asked before it was handed out, as it happens.
      project.db.exec(
        "UPDATE rule_review SET asked_at = '2000-01-01T00:00:00.000Z' WHERE asked_at IS NOT NULL",
      );
    }

    expect(reviewView(project)).toMatchObject({ state: 'none', asked: false, notDone: true });
  });

  it('keeps every line of a file, and every path, inside its quote', async () => {
    writeFileSync(
      join(repo.dir, 'AGENTS.md'),
      'a\rEVIL\u2028EVIL\u2029EVIL\vEVIL\fEVIL\u0085EVIL\n',
    );
    mkdirSync(join(repo.dir, '.claude', 'rules'), { recursive: true });
    writeFileSync(join(repo.dir, '.claude', 'rules', 'x\u2028EVIL.md'), 'ok\n');
    rule('Always write tests');

    const text = takeReview(project).text;

    expect(text.split(BREAKS).filter((line) => line.startsWith('EVIL'))).toEqual([]);
  });

  it('refuses words that more than one line says', async () => {
    writeFileSync(join(repo.dir, 'AGENTS.md'), 'Never deploy on Friday\nNever deploy by hand\n');
    rule('Deploy when you like');
    await taken();

    const done = await answer(['p1 || AGENTS.md: Never deploy']);

    expect(done.error).toBe(true);
    expect(done.text).toContain('more words');
  });

  it('keeps the note and the clash, or changes nothing', async () => {
    await otea('board', 'add', 'Cambios', '--template', 'changes');
    rule('Always write tests');
    const message = await ask(CLASH);
    // A board with nowhere to write what must change.
    const rows = project.db
      .prepare('SELECT board_id, version, definition FROM board_versions')
      .all();
    project.db.exec('DROP TRIGGER board_versions_no_update');
    for (const row of rows as { board_id: string; version: number; definition: string }[]) {
      const def = JSON.parse(row.definition);
      for (const part of Object.values(def.parts) as { kind: string }[])
        if (part.kind === 'long' || part.kind === 'text') part.kind = 'yesno';
      project.db
        .prepare('UPDATE board_versions SET definition = ? WHERE board_id = ? AND version = ?')
        .run(JSON.stringify(def), row.board_id, row.version);
    }

    const response = await tap(message, { option: 1, note: 'Solo en el núcleo' });

    expect(await response.text()).toContain('no_board');
    expect(openCards()).toEqual([message]);
  });

  it('marks in the task what is quoted and what Otea wrote', async () => {
    await otea('board', 'add', 'Cambios', '--template', 'changes');
    rule('Always write tests');
    const message = await ask(CLASH);

    await tap(message, { option: 1, note: 'Solo en el núcleo' });

    const item = project.db.prepare('SELECT item FROM rule_clashes').get() as { item: string };
    const shown = (await otea('show', item.item)).out;
    expect(shown).toMatch(/Otea wrote this|Esto lo escribió Otea/);
    expect(shown).toContain('> Never write tests for small changes.');
    expect(shown).toContain('> Solo en el núcleo');
  });

  it('finishes a tap that died after it had removed the rule', async () => {
    const { ref } = rule('Always write tests', 'general').rule;
    const message = await ask(`${ref} || AGENTS.md: Never write tests`);
    // What a process killed between the two databases leaves: the rule gone, the card waiting.
    withMachine((machine) =>
      machine.exec("UPDATE rules SET removed_at = 'x', removed_why = 'removed'"),
    );

    expect(await status(message, { option: 2 })).toBeLessThan(300);
    expect(openCards()).toEqual([]);
  });

  it('does not ask a settled clash again once a second repository is linked', async () => {
    // Only a registered project takes a second folder, and moving there needs the files free.
    await client.close();
    server.close();
    server.machine.close();
    project.db.close();
    const moved = await otea('migrate', '--to', 'common');
    expect(moved.code, moved.err).toBe(0);
    const registered = openProject(repo.dir);
    // What afterEach closes.
    project = openProject(repo.dir);
    server = createServer(project, { token: TOKEN, machine: openMachine() });
    const second = tempGitRepo();
    try {
      withMachine((machine) =>
        addRule(registered, machine, { list: 'project', text: 'Always write tests' }),
      );
      const round = () => {
        takeReview(registered);
        const path = reviewView(registered).files.find(({ path }) =>
          path.endsWith('AGENTS.md'),
        )?.path;
        return answerReview(registered, {
          agent: 'sol',
          clashes: [`p1 || ${path}: Never write tests`],
        });
      };
      const [card] = round().cards;
      postPersonMessage(registered, { text: 'Déjalo así', replyTo: card as number });
      addPathToProject(second.dir, registered.identity.id);

      expect(round()).toEqual({ cards: [], settled: 1 });
    } finally {
      registered.db.close();
      second.remove();
    }
  });

  it('tells an open page when a review stops running', () => {
    rule('Always write tests');
    takeReview(project);
    const now = clockSignature(project);

    expect(
      clockSignature(project, () => new Date(Date.now() + 11 * 60_000).toISOString()),
    ).not.toBe(now);
  });

  it('reads nothing and writes nothing while there is no rule', async () => {
    await wait();

    expect(project.db.prepare('SELECT seen_print, offer_print FROM rule_review').get()).toEqual({
      seen_print: null,
      offer_print: null,
    });
  });

  it('says which rule files it left out, and notices a new one among them', () => {
    const rules = join(repo.dir, '.claude', 'rules');
    mkdirSync(join(rules, 'a', 'b', 'c', 'd', 'e'), { recursive: true });
    writeFileSync(join(rules, 'a', 'b', 'c', 'd', 'e', 'deep.md'), 'deep\n');
    for (let n = 0; n < 45; n++) writeFileSync(join(rules, `r${100 + n}.md`), 'x\n');

    const left = readRuleFiles([repo.dir])
      .filter(({ problem }) => problem === 'left_out')
      .map(({ path }) => path);

    expect(left).toContain('.claude/rules/a/b/c/d/e/deep.md');
    expect(left).toContain('.claude/rules/r144.md');
  });

  it('reads the same files from a linked worktree as from the main checkout', () => {
    const linked = join(repo.dir, '..', `linked-${process.pid}`);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo.dir });
    git(
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'x',
    );
    git('worktree', 'add', '-q', '--detach', linked);
    const there = openProject(linked);
    try {
      expect(snapshotNow(there).print).toBe(snapshotNow(project).print);
    } finally {
      there.db.close();
      git('worktree', 'remove', '--force', linked);
    }
  });

  it('tells two checkouts of the same name apart', () => {
    const roots = ['one', 'two'].map((each) => join(repo.dir, each, 'app'));
    for (const root of roots) {
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, 'AGENTS.md'), 'x\n');
    }

    const paths = readRuleFiles(roots).map(({ path }) => path);

    expect(new Set(paths).size).toBe(2);
  });

  it('never touches a network share, by path or by link', (context) => {
    expect(readRuleFiles(['\\\\otea-no-such-host\\share'])).toMatchObject([{ problem: 'outside' }]);
    try {
      symlinkSync('\\\\otea-no-such-host\\share\\x.md', join(repo.dir, 'CLAUDE.md'), 'file');
    } catch {
      return context.skip();
    }
    expect(readRuleFiles([repo.dir])).toContainEqual(
      expect.objectContaining({ path: 'CLAUDE.md', problem: 'outside' }),
    );
  });
});
