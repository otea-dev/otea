import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { approveItem, dropItem, handoffItem } from '../app/next.ts';
import { listAgents } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { COMMANDS } from '../cli/commands.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo, until } from '../cli/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { createMcpServer } from './server.ts';

type Reply = { isError?: boolean; content: { type: string; text: string }[] };

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };

// An agent that works through MCP waits for one item the same way: the wait tool takes the item's id,
// and handoff and ask take wait: true. A wait that gives up is a result that says so, never an error.
describe('wait for one item, over MCP', () => {
  let repo: TempRepo;
  let project: Project;
  let client: Client;
  let id: string;

  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as Reply;

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'ana');
    project = openProject(repo.dir);
    const def = creatures();
    def.name = 'Texto';
    def.steps = [step('sdo', 'Hacer')];
    def.form = [{ ref: 'fdesc', required: true }];
    publishAs(project, def, 'btex');
    id = createItem(
      project,
      { collection: 'Texto', title: 'Words', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: ana });
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'ana', warn: () => {} });
    client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    project.db.close();
    await repo.remove();
  });

  it('wait { id } ends when the person approves, saying so in the words of the tools', async () => {
    handoffItem(project, { id, actor: ana, channel: 'mcp' });
    const waiting = call('wait', { id, timeout: '60' });
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      20_000,
    );

    approveItem(project, { id, actor: you, channel: 'ui' });
    const reply = await waiting;

    expect(reply.isError).toBeFalsy();
    const text = reply.content[0]?.text ?? '';
    expect(text).toContain(`${id} was approved by the person: it is Done.`);
    // The command to go on with is a tool call, not a shell line.
    expect(text).toContain('next { claim: true }');
    expect(text).not.toContain('otea next');
  }, 60_000);

  it('leaves the person’s words as they came, though they look like a command', async () => {
    handoffItem(project, { id, actor: ana, channel: 'mcp' });
    const waiting = call('wait', { id, timeout: '60' });
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
      20_000,
    );
    // Dropped with words that hold a command line and an option: they are the person's, not Otea's.
    dropItem(project, {
      id,
      actor: you,
      channel: 'ui',
      reason: 'run otea wait --turn agent --since 5, never otea next --claim',
    });

    const reply = await waiting;

    const text = reply.content[0]?.text ?? '';
    expect(text).toContain('run otea wait --turn agent --since 5, never otea next --claim');
    // …while Otea's own sentence beside them is in the words of the tools.
    expect(text).toContain('next { claim: true }');
  }, 60_000);

  it('handoff { wait: true } hands in and, past its timeout, answers that it still waits: no error', async () => {
    const reply = await call('handoff', { id, note: 'done', wait: true, timeout: '1' });

    expect(reply.isError).toBeFalsy();
    const text = reply.content[0]?.text ?? '';
    expect(text).toContain(`Handed off. ${id} waits for the person to review Hacer.`);
    expect(text).toContain(`Still waiting for the person on ${id} (1s). This is no failure`);
    expect(text).toContain('wait { id:');
  }, 30_000);

  it('refuses a timeout longer than a client keeps a call open, on handoff as on wait', async () => {
    const reply = await call('handoff', { id, note: 'done', wait: true, timeout: '1h' });

    expect(reply.isError).toBe(true);
    expect(reply.content[0]?.text).toContain('{ timeout } must be at most 15m over MCP');
  });
});
