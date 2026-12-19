import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { openProject } from '../app/project.ts';
import { askQuestion } from '../app/questions.ts';
import { COMMANDS } from '../cli/commands.ts';
import {
  type Cli,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from '../cli/testing.ts';
import { createMcpServer } from './server.ts';

const NOTICE = 'the assistant asked the person a question for you';

// The holder of an item is told that the assistant asked the person a question for it: in the
// answer of the command or the tool it ran, where an agent reads it (over MCP there is no stderr
// it reads), and as told only when the answer carried it.
describe('the holder is told that a question is open', () => {
  let repo: TempRepo;
  let otea: Cli;
  const clients: Client[] = [];

  const seeded = seedOnce(async (seed, dir) => {
    declareProfiles(dir, 'ana', 'sol');
    presetCollection(dir, 'tasks');
    await seed('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
    await seed('claim', 'TASKS-1', '--as', 'ana');
    const project = openProject(dir);
    try {
      declareAssistant(project.db, 'sol');
      askQuestion(project, {
        id: 'TASKS-1',
        text: 'Which one?',
        options: ['This', 'That'],
        actor: { kind: 'agent', name: 'sol' },
        channel: 'cli',
        provenAssistant: true,
      });
    } finally {
      project.db.close();
    }
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close();
    repo.remove();
  });

  const connect = async (json: boolean): Promise<Client> => {
    const server = createMcpServer(COMMANDS, {
      cwd: repo.dir,
      agent: 'ana',
      ...(json ? { json: true } : {}),
      warn: () => {},
    });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    clients.push(client);
    return client;
  };

  const tool = async (client: Client, name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };

  it('on the command line, in what the command prints, once', async () => {
    const first = await otea('show', 'TASKS-1', '--as', 'ana');
    const second = await otea('show', 'TASKS-1', '--as', 'ana');

    expect(first.out).toContain(NOTICE);
    expect(second.out).not.toContain(NOTICE);
  }, 60_000);

  it('over MCP, in the text of the tool’s answer, once', async () => {
    const client = await connect(false);

    const first = await tool(client, 'show', { id: 'TASKS-1' });
    const second = await tool(client, 'show', { id: 'TASKS-1' });

    expect(first.content[0]?.text).toContain(NOTICE);
    expect(second.content[0]?.text).not.toContain(NOTICE);
  }, 60_000);

  it('over MCP with data, in the data of the answer', async () => {
    const client = await connect(true);

    const first = await tool(client, 'show', { id: 'TASKS-1' });

    expect(JSON.parse(first.content[0]?.text ?? '')).toMatchObject({
      notice: expect.stringContaining(NOTICE),
    });
  }, 60_000);

  it('is not counted as told by a command that failed: the next one tells it', async () => {
    const client = await connect(false);

    const failed = await tool(client, 'show', { id: 'TASKS-99' });
    const next = await tool(client, 'show', { id: 'TASKS-1' });

    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).not.toContain(NOTICE);
    expect(next.content[0]?.text).toContain(NOTICE);
  }, 60_000);
});
