import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { setProjectLanguage } from '../app/project-language.ts';
import { setTurns } from '../app/turns.ts';
import { stateOf } from '../core/board/engine.ts';
import { ASSISTANT_TURNS, nextTurnsLines } from '../core/turns-words.ts';
import { createMcpServer } from '../mcp/server.ts';
import { updateItemState } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// What an agent reads of the turns of the computer: with the person's switch off, byte for byte what
// it read before there was a switch; with it on, one addition and nothing else.
describe.each(['en', 'es'] as const)('what an agent reads of the turns (%s)', (lang) => {
  let repo: TempRepo;
  let agent: Cli;
  let person: Cli;
  // Never the machine's own home: the tests' OTEA_HOME (test-setup).
  const turns = (enabled: boolean) => setTurns(process.env, { enabled });
  const out = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };
  const read = async () => ({
    next: await out(agent, 'next', '--collection', 'Cambios'),
    worker: await out(person, 'prompt', '--role', 'worker', '--board', 'Cambios'),
    assistant: await out(person, 'prompt', '--role', 'assistant'),
  });

  beforeEach(async () => {
    repo = tempGitRepo();
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    person = cliAt(repo.dir);
    await person('init', '--local', '--template', 'none');
    const project = openProject(repo.dir);
    try {
      setProjectLanguage(project, lang);
    } finally {
      project.db.close();
    }
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
  }, 120_000);

  afterEach(() => {
    turns(false);
    repo.remove();
  });

  // An item at the step where an agent does the work (the first ones are the person's to clear).
  async function anItem() {
    const project = openProject(repo.dir);
    let made: string;
    try {
      const def = liveBoardOf(project, 'Cambios')?.def;
      made = await out(
        agent,
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Make it two',
        '--field',
        // The fields' names are in the language the board was made in.
        `${lang === 'es' ? 'Qué quiero' : 'What I want'}=two`,
        '--json',
      );
      const step = def?.steps.find(({ doer }) => doer === 'any');
      if (!step) throw new Error('no step for an agent');
      updateItemState(
        project.db,
        JSON.parse(made).id as string,
        stateOf({ step: step.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  }

  it('adds the lines to next and the sentence to the assistant’s text, and nothing anywhere else', async () => {
    const idle = await out(agent, 'next', '--collection', 'Cambios');
    turns(true);
    // Nothing to do: nothing heavy to run.
    expect(await out(agent, 'next', '--collection', 'Cambios')).toBe(idle);
    turns(false);
    await anItem();
    const never = await read();
    turns(true);
    const on = await read();
    turns(false);
    const off = await read();

    expect(off).toEqual(never);
    expect(on.worker).toBe(never.worker);
    const lines = nextTurnsLines(lang, 'quill');
    expect(never.next).not.toContain('otea run');
    expect(on.next).toContain(lines);
    expect(on.next.replace(`${lines}\n\n`, '')).toBe(never.next);
    expect(never.assistant).not.toContain('otea run');
    expect(on.assistant.replace(ASSISTANT_TURNS[lang], '')).toBe(never.assistant);
    expect(on.assistant).toContain(ASSISTANT_TURNS[lang]);
    // It is read on every next: kept short.
    expect(Math.ceil(lines.length / 4)).toBeLessThanOrEqual(170);
    expect(lines.split('\n')).toHaveLength(2);
    expect(lines).not.toMatch(/claude|codex|cursor|gemini|opencode|copilot|aider|windsurf/i);

    // A brief read is of an item already read: said once.
    turns(true);
    expect(await out(agent, 'next', '--collection', 'Cambios', '--brief')).not.toContain(
      'otea run',
    );

    // Over MCP the command stays a command line: there is no tool for it.
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'quill', warn: () => {} });
    const client = new Client({ name: 'agent', version: '0' });
    const [client_, server_] = InMemoryTransport.createLinkedPair();
    await server.connect(server_);
    await client.connect(client_);
    try {
      const reply = (await client.callTool({
        name: 'next',
        arguments: { collection: 'Cambios', model: 'a-model', effort: 'high' },
      })) as { content: { text: string }[] };
      expect(reply.content.map(({ text }) => text).join('\n')).toContain(lines);
    } finally {
      await client.close();
    }
  }, 120_000);
});
