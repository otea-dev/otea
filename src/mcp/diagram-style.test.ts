import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { listConversation } from '../app/conversation.ts';
import { withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
import { COMMANDS } from '../cli/commands.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { createMcpServer } from './server.ts';

// An assistant whose harness reaches Otea over MCP alone asks about diagrams too: the tool that
// makes the item names the parameter it asks with, and the say tool takes it.

describe('the diagram style question, over MCP', () => {
  let repo: TempRepo;
  let client: Client;

  beforeEach(async () => {
    withMachine(process.env, (machine) => {
      machine.exec("DELETE FROM preferences WHERE key LIKE 'diagram_style%'");
    });
    repo = tempGitRepo();
    const otea = cliAt(repo.dir);
    expect((await otea('init', '--template', 'none')).code).toBe(0);
    const project = openProject(repo.dir);
    try {
      const record = createBoard(project, { name: 'Maps', lang: 'en' });
      const definition = creatures();
      definition.name = 'Maps';
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [{ ref: 'emap', req: 'always', fresh: true }];
      definition.steps = [first];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    } finally {
      project.db.close();
    }
    declareProfiles(repo.dir, 'sol');
    expect((await otea('profile', '--role', 'assistant', '--as', 'sol')).code).toBe(0);
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
    client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    repo.remove();
  });

  const tool = async (name: string, args: Record<string, unknown>) => {
    const done = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const said = done.content.map(({ text }) => text).join('\n');
    expect(done.isError ?? false, said).toBe(false);
    return said;
  };

  it('tells the assistant which parameter asks, and asks with it', async () => {
    const made = await tool('create', {
      collection: 'Maps',
      title: 'Orders',
      field: ['Descripción=x'],
    });

    expect(made).toContain('diagram_style');

    await tool('say', { text: 'How do you like your diagrams?', diagram_style: true });

    const project = openProject(repo.dir);
    try {
      const asked = listConversation(project).messages.filter(
        ({ asks }) => asks === 'diagram_style',
      );
      expect(asked).toHaveLength(1);
      expect(asked[0]?.options).toHaveLength(4);
    } finally {
      project.db.close();
    }
  });
});
