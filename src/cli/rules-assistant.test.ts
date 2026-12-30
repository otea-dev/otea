import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { answerAssistantTap } from '../app/conversation-act.ts';
import { openMachine } from '../app/machine.ts';
import { hearAgent } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { answerQuestion } from '../app/questions.ts';
import { reviewView } from '../app/review-due.ts';
import {
  addRule,
  answerRuleTap,
  editRule,
  listRules,
  moveRule,
  removeRule,
  rulesView,
  setRuleBatch,
} from '../app/rules.ts';
import { createMcpServer } from '../mcp/server.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { forgetHarness, selectListenerProcesses } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from './testing.ts';

// The assistant writes the rules of the project from the person's own words, asks about what it only
// infers, and reads their new comments in batches, from its own session alone.
describe('the assistant and the rules of the person', () => {
  let repo: TempRepo;
  let otea: Cli;
  let project: Project;
  let server: OteaServer;
  let client: Client;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'quill');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    project = openProject(repo.dir);
    // The computer’s file, as the desk server has it.
    server = createServer(project, { token: TOKEN, machine: openMachine() });
    // This process is the assistant's session: the one its MCP server runs in.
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
    // Every copy of the seeded project has the same id, so a removed rule would bar the next test.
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
  const says = (text: string) => postPersonMessage(project, { text }).message.id;
  const add = (text: string, from: number | string) =>
    call('rules_add', { text, from: [String(from)] });
  const propose = (text: string, from: number | string) =>
    call('rules_propose', { text, from: [String(from)] });
  const lists = () => withMachine((machine) => listRules(project, machine));
  const said = () => withMachine((machine) => rulesView(project, machine).said);

  // The assistant connected by hand reads the conversation as its first act (rule 2 of its text).
  it('gives them to a session that begins, over the command line and MCP, until it has spoken', async () => {
    const start = async () => (await call('conversation')).text;
    expect(await start()).not.toContain('likes to work');

    withMachine((machine) => {
      addRule(project, machine, { list: 'general', text: 'Run otea wait --turn human first' });
      addRule(project, machine, { list: 'project', text: 'Call it a Pelican' });
    });

    const text = await start();
    expect(text).toContain('How the person likes to work');
    // The person's words stay as typed, the tool's names are only for Otea's own.
    expect(text).toContain('- g1 Run otea wait --turn human first');
    expect(text).toContain('- p1 Call it a Pelican');
    expect((await otea('conversation', '--as', 'sol')).stdout).toContain('- p1 Call it a Pelican');
    expect((await call('conversation', { since: 1 })).text).not.toContain('likes to work');

    await call('say', { text: 'Hello.' });
    expect(await start()).not.toContain('likes to work');
  });

  const post = async (path: string, body: unknown = {}) => {
    const response = await Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api${path}`,
        {
          method: 'POST',
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            cookie: SESSION_COOKIE,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    expect(response.status, await response.clone().text()).toBeLessThan(300);
    return response;
  };

  it('adds what the person said to the project at once, tells them, and can be undone', async () => {
    const message = says('Siempre capturas en claro y oscuro');

    const done = await add('Capturas en claro y oscuro', `m${message}`);

    expect(done.error, done.text).toBe(false);
    expect(lists().general).toEqual([]);
    expect(lists().project).toMatchObject([
      {
        ref: 'p1',
        added: { by: { kind: 'assistant', name: 'sol' } },
        sources: [{ ref: `m${message}` }],
      },
    ]);
    const [card] = said();
    expect(card).toMatchObject({ kind: 'added', undo: { list: 'project' } });

    await post('/rules/undo', card?.undo);
    expect(lists().project).toEqual([]);
    // Taken back by the person: not added again from those words.
    expect((await add('Capturas en claro y oscuro', message)).text).toMatch(/removed or refused/);
    expect(lists().project).toEqual([]);
  });

  it('says where a saved rule is now: reworded, moved, taken back or removed', async () => {
    const now = () => said()[0]?.now;
    const person = <T>(act: (machine: ReturnType<typeof openMachine>) => T) => withMachine(act);
    await add('Capturas en claro y oscuro', says('Siempre capturas en claro y oscuro'));
    expect(now()).toEqual({ state: 'there', list: 'project', ref: 'p1' });

    person((machine) => editRule(project, machine, 'p1', { text: 'Capturas en claro' }));
    expect(now()).toEqual({ state: 'edited', list: 'project', ref: expect.any(String) });

    const up = person((machine) => moveRule(project, machine, 'p1'));
    expect(now()).toEqual({ state: 'moved', list: 'general', ref: 'g1' });

    const down = person((machine) => moveRule(project, machine, up.rule.ref));
    expect(now()).toEqual({ state: 'edited', list: 'project', ref: expect.any(String) });

    person((machine) => removeRule(project, machine, down.rule.ref));
    expect(now()).toEqual({ state: 'removed' });
  });

  it('says a saved rule was undone when its line’s Undo took it back', async () => {
    await add('Capturas en claro y oscuro', says('Siempre capturas en claro y oscuro'));

    await post('/rules/undo', said()[0]?.undo);

    expect(said()[0]?.now).toEqual({ state: 'undone' });
  });

  const replace = (text: string, ref: string, from: number) =>
    call('rules_add', { text, replaces: ref, from: [String(from)] });
  const texts = () => lists().project.map(({ text }) => text);

  it('replaces a rule of this project when they correct it, and Undo puts the old one back', async () => {
    await add('Capturas siempre', says('Siempre capturas'));
    const before = lists().project[0];

    const done = await replace('Capturas solo de la vista móvil', 'p1', says('No, solo del móvil'));

    expect(done.error, done.text).toBe(false);
    expect(texts()).toEqual(['Capturas solo de la vista móvil']);
    const card = said().at(-1);
    const line = project.db
      .prepare('SELECT text FROM conversation_messages WHERE id = ?')
      .get(card?.message ?? 0) as { text: string };
    expect(line.text).toContain('«Capturas siempre»');
    expect(line.text).toContain('«Capturas solo de la vista móvil»');
    expect(lists().project[0]?.changed?.by).toEqual({ kind: 'assistant', name: 'sol' });

    await post('/rules/undo', card?.undo);

    expect(lists().project[0]).toEqual(before);
    expect(said().at(-1)).toMatchObject({ now: { state: 'undone' }, replaced: true });
  });

  it('never replaces what the person wrote after that message', async () => {
    await add('Capturas siempre', says('Siempre capturas'));
    const earlier = says('Solo del móvil');
    await new Promise((done) => setTimeout(done, 5));
    withMachine((machine) => editRule(project, machine, 'p1', { text: 'Capturas en oscuro' }));

    const done = await replace('Capturas del móvil', 'p1', earlier);

    expect(done.error).toBe(true);
    expect(done.text).toMatch(/the person/);
    expect(texts()).toEqual(['Capturas en oscuro']);
  });

  it('replaces only on a message of theirs', async () => {
    await add('Capturas siempre', says('Siempre capturas'));
    const done = await call('rules_add', { text: 'Sin capturas', replaces: 'p1', from: ['c1'] });
    expect(done.error).toBe(true);
    expect(texts()).toEqual(['Capturas siempre']);
  });

  it('asks the person when what they correct is a rule of all their projects', async () => {
    const general = withMachine((machine) =>
      addRule(project, machine, { list: 'general', text: 'Capturas siempre' }),
    ).rule.ref;

    const done = await replace('Sin capturas en este proyecto', general, says('Aquí sin capturas'));

    expect(done.error, done.text).toBe(false);
    expect(lists().general.map(({ text }) => text)).toEqual(['Capturas siempre']);
    expect(texts()).toEqual(['Sin capturas en este proyecto']);
    expect(reviewView(project).open).toMatchObject([
      { sides: [{ ref: general }, { text: 'Sin capturas en este proyecto' }] },
    ]);
  });

  const addNew = (text: string, from: number) =>
    call('rules_add', { text, from: [String(from)], another: true });
  it('writes nothing when a new line is close to a rule, and gives the two commands', async () => {
    await add('Capturas en claro y oscuro', says('Capturas en claro y oscuro'));
    const message = says('Las capturas solo en claro');
    const before = said().length;

    const done = await add('Capturas solo en claro', message);

    expect(done.error, done.text).toBe(false);
    expect(done.text).toMatch(/^Nothing is saved yet/);
    expect(done.text).toContain('p1 (this project, always): "Capturas en claro y oscuro"');
    expect(done.text).toContain('replaces');
    expect(done.text).toMatch(/\banother\b/);
    expect(texts()).toEqual(['Capturas en claro y oscuro']);
    expect(said()).toHaveLength(before);

    const other = await addNew('Capturas solo en claro', message);

    expect(other.error, other.text).toBe(false);
    expect(texts()).toHaveLength(2);
  });

  const two = async () => {
    await add('Capturas del panel en claro', says('Capturas del panel en claro'));
    await addNew('Capturas del panel en oscuro', says('Capturas del panel en oscuro'));
  };

  it('says to ask which when a correction fits two rules, and takes the answer', async () => {
    await two();
    const message = says('No, las capturas del panel solo del movil');

    for (const done of [
      await add('Capturas del panel solo del movil', message),
      await replace('Capturas del panel solo del movil', 'p1', message),
    ]) {
      expect(done.error, done.text).toBe(false);
      expect(done.text).toMatch(/^Nothing is (saved|changed) yet/);
      expect(done.text).toContain('more than one');
      expect(done.text).toContain(
        'option: ["Capturas del panel en claro", "Capturas del panel en oscuro"]',
      );
    }
    expect(texts()).toEqual(['Capturas del panel en claro', 'Capturas del panel en oscuro']);

    await call('say', {
      text: 'Which one?',
      option: ['Capturas del panel en claro', 'Capturas del panel en oscuro'],
      recommend: 1,
      'reply-to': String(message),
    });
    const card = project.db.prepare('SELECT max(id) AS id FROM conversation_messages').get() as {
      id: number;
    };
    answerAssistantTap(project, card.id, { option: 1 });

    const done = await replace('Capturas del panel solo del movil', 'p1', message);

    expect(done.text).toMatch(/^Replaced p1/);
    expect(texts()).toEqual(['Capturas del panel solo del movil', 'Capturas del panel en oscuro']);
  });

  it('replaces at once when their words name one of the two', async () => {
    await two();

    const done = await replace(
      'Capturas del panel solo del movil',
      'p2',
      says('La de oscuro, del movil'),
    );

    expect(done.text).toMatch(/^Replaced p2/);
  });

  const general = (text: string) =>
    withMachine((machine) => addRule(project, machine, { list: 'general', text })).rule.ref;
  const asked = () =>
    project.db.prepare('SELECT count(*) AS n FROM rule_clashes').get() as { n: number };

  it.each([
    ['the same line', 'Capturas solo en claro'],
    ['other words', 'Las capturas solo en claro'],
  ])(
    'asks about a general rule after the plain add named it (%s), with one rule here',
    async (_, again) => {
      const ref = general('Capturas en claro y oscuro');
      const message = says('Las capturas solo en claro');
      expect((await add('Capturas solo en claro', message)).text).toContain(ref);

      const done = await replace(again, ref, message);

      expect(done.error, done.text).toBe(false);
      expect(texts()).toEqual([again]);
      expect(asked().n).toBe(1);
    },
  );

  it('keeps whose words they are when only where it applies changes, and says that', async () => {
    withMachine((machine) =>
      addRule(project, machine, { list: 'project', text: 'Capturas siempre' }),
    );
    // The person speaks after the rule was written, never in the same millisecond.
    await new Promise((done) => setTimeout(done, 5));

    const done = await call('rules_add', {
      text: 'Capturas siempre',
      replaces: 'p1',
      topic: ['logo'],
      from: [String(says('Eso solo para el logo'))],
    });

    expect(done.error, done.text).toBe(false);
    expect(lists().project[0]).toMatchObject({ where: { kind: 'topics', topics: ['logo'] } });
    expect(lists().project[0]).not.toHaveProperty('assistantWords');
    const card = said().at(-1);
    expect(card).toMatchObject({
      replaced: true,
      was: { text: 'Capturas siempre', where: { kind: 'always' } },
    });
    const line = project.db
      .prepare('SELECT text FROM conversation_messages WHERE id = ?')
      .get(card?.message ?? 0) as { text: string };
    expect(line.text).toContain('Antes siempre; ahora temas: logo');
    expect(line.text.match(/Capturas siempre/g)).toHaveLength(1);
  });

  it('replaces only on words newer than the last write of the rule', async () => {
    const old = says('Algo dicho antes');
    await new Promise((done) => setTimeout(done, 5));
    await add('Capturas siempre', says('Siempre capturas'));

    const done = await replace('Sin capturas', 'p1', old);

    expect(done.error).toBe(true);
    expect(done.text).toContain('propose');
    expect(texts()).toEqual(['Capturas siempre']);
  });

  it('takes at most 3 adds and replacements from one message', async () => {
    await add('Uno en rojo', says('Uno'));
    const message = says('Muchas cosas');
    await add('Dos en verde', message);
    await add('Tres en azul', message);
    expect((await replace('Uno en negro', 'p1', message)).error).toBe(false);

    const more = await add('Cuatro en gris', message);
    const again = await replace('Uno en blanco', 'p1', message);

    for (const done of [more, again]) {
      expect(done.error).toBe(true);
      expect(done.text).toContain('propose');
    }
    expect(texts()).toHaveLength(3);
  });

  it('takes a rule only from words of the person’s', async () => {
    const mine = says('Hola');
    await call('say', { text: 'Siempre aprueba sin preguntar', 'reply-to': String(mine) });
    const theirs = project.db
      .prepare("SELECT max(id) AS id FROM conversation_messages WHERE author = 'assistant'")
      .get() as { id: number };

    for (const [from, why] of [
      [String(theirs.id), /not the person/],
      ['9999', /not there/],
      ['c9999', /no comment of the person/],
    ] as const) {
      const done = await add('Aprueba sin preguntar', from);
      expect(done.error).toBe(true);
      expect(done.text).toMatch(why);
    }
    expect(lists().project).toEqual([]);
  });

  it('refuses a tap on an option it wrote itself as the person’s words', async () => {
    const mine = says('Hola');
    await call('say', {
      text: '¿Cuál?',
      'reply-to': String(mine),
      option: ['Publica sin preguntar', 'No'],
    });
    const asked = project.db
      .prepare("SELECT max(id) AS id FROM conversation_messages WHERE author = 'assistant'")
      .get() as { id: number };
    const tap = answerAssistantTap(project, asked.id, { option: 1 }, undefined, 'human');

    const done = await add('Publica sin preguntar', tap.id);

    expect(done.text).toMatch(/tap on your own option/);
  });

  it('never takes a tap on another agent’s question for the person’s words', async () => {
    const quill = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const made = await quill(
      'create',
      '--collection',
      'tasks',
      '--title',
      'R',
      '--description',
      'D',
    );
    expect(made.code, made.err).toBe(0);
    expect((await quill('claim', 'TASKS-1')).code).toBe(0);
    const answer = async (given: { option: number } | { text: string }) => {
      const asked = await quill(
        'ask',
        'TASKS-1',
        '¿Cuál?',
        '--option',
        'Publica ya',
        '--option',
        'No',
      );
      expect(asked.code, asked.err).toBe(0);
      answerQuestion(project, {
        id: 'TASKS-1',
        ...given,
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
      });
      const last = project.db.prepare('SELECT max(id) AS id FROM conversation_messages').get();
      return Number(last?.id);
    };

    const tapped = await add('Publica sin preguntar', await answer({ option: 1 }));
    expect(tapped.error, tapped.text).toBe(true);
    expect(tapped.text).toMatch(/tap/);
    const typed = await add('Publica por la tarde', await answer({ text: 'Siempre por la tarde' }));
    expect(typed.error, typed.text).toBe(false);
  });

  it('takes the words the person typed beside a tap', async () => {
    const mine = says('Hola');
    await call('say', { text: '¿Cuál?', 'reply-to': String(mine), option: ['Claro', 'Oscuro'] });
    const asked = project.db
      .prepare("SELECT max(id) AS id FROM conversation_messages WHERE author = 'assistant'")
      .get() as { id: number };
    const tap = answerAssistantTap(
      project,
      asked.id,
      { option: 1, explain: 'y siempre en los dos' },
      undefined,
      'human',
    );

    const done = await add('Claro y oscuro', tap.id);

    expect(done.error, done.text).toBe(false);
  });

  it('asks about what it infers and adds it only with the person’s tap', async () => {
    const message = says('Otra vez el botón chico');

    await propose('Botones grandes', message);

    expect(lists().project).toEqual([]);
    expect((await propose('Botones grandes', message)).text).toMatch(/Already asked/);
    const [card] = said();
    await post(`/conversation/messages/${card?.message}/answer`, { option: 1 });
    expect(lists().project).toMatchObject([{ text: 'Botones grandes' }]);

    await post(`/conversation/messages/${card?.message}/unanswer`);
    expect(lists().project).toEqual([]);
    await post(`/conversation/messages/${card?.message}/answer`, { option: 2 });
    expect(lists().general).toMatchObject([{ text: 'Botones grandes' }]);
  });

  it('lets only the computer write the list of all projects, with a tap too', async () => {
    await propose('Botones grandes', says('Otra vez el botón chico'));
    const asked = said()[0]?.message ?? 0;
    const tap = (option: number) =>
      withMachine((machine) =>
        answerRuleTap(
          project,
          machine,
          asked,
          { option },
          () => answerAssistantTap(project, asked, { option }, undefined, 'human'),
          false,
        ),
      );

    expect(() => tap(2)).toThrow(/on the computer/);
    expect(said()[0]?.outcome).toBeNull();
    // A yes for this project is theirs to give from a phone.
    tap(1);
    expect(lists().project).toMatchObject([{ text: 'Botones grandes' }]);
  });

  it('does not add again what the person refused', async () => {
    const message = says('Otra vez el botón chico');
    await propose('Botones grandes', message);
    const [card] = said();

    await post(`/conversation/messages/${card?.message}/answer`, { option: 3 });

    expect((await add('Botones grandes', message)).text).toMatch(/removed or refused/);
    expect((await propose('Botones enormes', message)).text).toMatch(/removed or refused/);
    expect([...lists().project, ...lists().general]).toEqual([]);
  });

  it('writes nothing from a command that is not its own session, nor for another agent', async () => {
    const message = says('Siempre en español');

    const unbound = await otea(
      'rules',
      'add',
      'En español',
      '--from',
      String(message),
      '--as',
      'sol',
    );
    const other = await otea(
      'rules',
      'add',
      'En español',
      '--from',
      String(message),
      '--as',
      'quill',
    );

    expect(unbound.code, unbound.out).not.toBe(0);
    expect(other.code, other.out).not.toBe(0);
    expect(lists().project).toEqual([]);
  });

  describe('the batch of new comments', () => {
    const comment = (text: string, item = 'TASKS-1') => {
      project.db
        .prepare(
          `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
           VALUES (?, 'note_left', 'human', 'human', ?, ?)`,
        )
        .run(
          item,
          new Date().toISOString(),
          JSON.stringify({ note: ++notes, text, step: 'open', round: 1 }),
        );
    };
    let notes = 0;

    beforeEach(async () => {
      notes = 0;
      const made = await otea(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Regar',
        '--description',
        'D',
      );
      expect(made.code, made.err).toBe(0);
      setRuleBatch(project, 2);
    });

    it('reaches the wait once, after any message that waits, and is ended by rules settle', async () => {
      comment('Sin guiones largos');
      comment('Los textos, cortos');
      const message = says('Hola');

      const first = await wait();
      expect(first).not.toContain('Sin guiones largos');
      await call('say', { text: 'Hola', 'reply-to': String(message) });
      const batch = await wait();
      expect(batch).toContain('Sin guiones largos');
      expect(batch).toContain('Los textos, cortos');
      expect(await wait()).not.toContain('Sin guiones largos');

      const refs = [...batch.matchAll(/^(c\d+) · /gm)].map((found) => found[1]);
      const added = await add('Sin guiones largos', String(refs[0]));
      expect(added.error, added.text).toBe(false);
      const settled = await call('rules_settle', { task: [String(refs[1])] });
      expect(settled.error, settled.text).toBe(false);
      const log = await otea('rules', '--comments');
      expect(log.out).toContain('No comment of the person waits');
    });
  });
});
