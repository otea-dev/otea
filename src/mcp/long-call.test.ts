import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { COMMANDS } from '../cli/commands.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { createMcpServer } from './server.ts';

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };

// A tool call that waits holds the client's call open for as long as it lasts: the server notes it as
// open (`calling`, a long call) so a newer server of the same harness does not take its agent's name
// from it. That is the `wait` tool, and `handoff` and `ask` with wait: true as much.
describe('a call that waits is a long call, whichever tool makes it', () => {
  let repo: TempRepo;
  let project: Project;
  let client: Client;
  let id: string;
  let opened: { command: string; long: boolean | undefined }[] = [];
  let closed = 0;

  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });

  beforeEach(async () => {
    opened = [];
    closed = 0;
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
    const server = createMcpServer(COMMANDS, {
      cwd: repo.dir,
      agent: 'ana',
      warn: () => {},
      calling: (command, long) => {
        opened.push({ command, long });
        return () => {
          closed += 1;
        };
      },
    });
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

  it('the wait tool, handoff with wait: true and ask with wait: true are long; handoff alone is not', async () => {
    await call('ask', {
      id,
      question: 'Blue or red?',
      option: ['Blue', 'Red'],
      wait: true,
      timeout: '1',
    });
    await call('handoff', { id, note: 'done', wait: true, timeout: '1' });
    await call('wait', { id, timeout: '1' });

    expect(opened.map(({ command, long }) => [command, long === true])).toEqual([
      ['ask', true],
      ['handoff', true],
      ['wait', true],
    ]);
    expect(closed).toBe(3);
  }, 30_000);

  it('a handoff that does not wait is a short call', async () => {
    await call('handoff', { id, note: 'done' });

    expect(opened.map(({ command, long }) => [command, long === true])).toEqual([
      ['handoff', false],
    ]);
  }, 30_000);
});
