import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { clockSignature } from '../app/liveness.ts';
import { pendingOf } from '../app/pending.ts';
import { hearAgent } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { forgetHarness, selectListenerProcesses } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, declareProfiles, presetCollection, seedOnce, type TempRepo } from './testing.ts';

// The line over the list of topics that says the older conversation is being sorted: the server's one
// reading beside the topics' answer (`sorting`), from talk_older and talk_tidy by the judgements that
// decide what is offered, and in nothing the person counts.
describe('the sorting line of the list of topics', () => {
  let repo: TempRepo;
  let otea: Cli;
  let project: Project;
  let server: OteaServer;
  let client: Client | undefined;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    project = openProject(repo.dir);
    server = createServer(project, { token: TOKEN });
    client = undefined;
  });

  afterEach(async () => {
    await client?.close();
    server.close();
    project.db.close();
    repo.remove();
  });

  // The assistant's own session: this process, as in the older-turns tests.
  const connect = async () => {
    hearAgent(project.db, {
      agent: 'sol',
      channel: 'mcp',
      session: process.pid,
      launcher: process.pid,
    });
    const declared = selectListenerProcesses(project.db).get('sol')?.harness;
    if (declared != null) forgetHarness(project.db, 'sol', declared);
    const mcp = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'sol', warn: () => {} });
    const side = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    await side.connect(clientSide);
    client = side;
  };

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = (await client?.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return reply.content.map(({ text }) => text).join('\n');
  };
  const wait = () => call('wait', { assistant: true, timeout: 1 });
  const offered = (text: string) =>
    [...text.matchAll(/^\[(\d+)\] /gm)].map((found) => Number(found[1]));

  // What the desk reads: the sorting beside the list, plain and searched.
  const sorting = async (search = '') => {
    const response = await Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api/conversation/topics${search === '' ? '' : `?search=${search}`}`,
        { headers: { host: LOCAL_HOST, origin: `http://${LOCAL_HOST}`, cookie: SESSION_COOKIE } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    const body = (await response.json()) as { sorting?: string | null };
    return body.sorting;
  };

  const older = (count: number): number[] => {
    const ids = Array.from(
      { length: count },
      (_, n) =>
        postPersonMessage(
          project,
          { text: `Older matter number ${n + 1}` },
          () => `2026-03-0${1 + (n % 9)}T10:00:00.000Z`,
        ).message.id,
    );
    project.db.exec('UPDATE conversation_messages SET read_at = at, heard_at = at');
    project.db.exec(
      `INSERT INTO talk_older (root) SELECT id FROM conversation_messages
       WHERE id = root AND id NOT IN (SELECT root FROM talk_topic_turns)`,
    );
    return ids;
  };

  it('says nothing in a project with nothing older, assistant or not', async () => {
    expect(await sorting()).toBeNull();
    await connect();
    expect(await sorting()).toBeNull();
  });

  it('asks to connect an assistant while there is older conversation and none is connected', async () => {
    older(3);
    // The assistant was declared a while ago and is gone: nobody is connected.
    project.db.exec("DELETE FROM agents WHERE name = 'sol'");
    expect(await sorting()).toBe('connect');
    // The search answer carries it too: one reading.
    expect(await sorting('matter')).toBe('connect');
  });

  it('waits while the assistant is connected and has taken nothing, works while a batch is taken, and says nothing when done', async () => {
    const ids = older(3);
    await connect();
    expect(await sorting()).toBe('waiting');

    // Its wait takes the batch: taken and not answered.
    expect(offered(await wait())).toEqual(ids);
    expect(await sorting()).toBe('working');

    // Answered: all sorted into one topic, nothing left, no step worth taking.
    await call('sort_older', { place: ids.map((id) => `${id} | new: One matter`) });
    expect(await sorting()).toBeNull();
  });

  it('is waiting again between batches, and working when the last step is taken, until it is answered', async () => {
    const [a = 0, b = 0, c = 0, d = 0] = older(4);
    await connect();
    await wait();
    await call('sort_older', { place: [`${a} | new: Alpha`, `${b} | new: Beta`] });
    // Two turns are left and nothing is taken: it will come.
    expect(await sorting()).toBe('waiting');
    await wait();
    await call('sort_older', { place: [`${c} | none`, `${d} | none`] });
    // Every turn is sorted, and two topics of the older conversation are worth the last step.
    expect(await sorting()).toBe('waiting');

    expect(await wait()).toContain('one last step');
    expect(await sorting()).toBe('working');

    await call('sort_older', { join: ['none'] });
    expect(await sorting()).toBeNull();
  }, 30_000);

  it('says nothing when the limits are used up: what is left will not be offered again', async () => {
    older(2);
    await connect();
    for (let round = 0; round < 3; round += 1) {
      expect(offered(await wait()).length).toBe(2);
      // The batch was not answered and the time it is held passed.
      project.db.exec(
        "UPDATE talk_older SET offered_at = '2026-01-01T00:00:00.000Z', taken_by = NULL",
      );
    }
    expect(await sorting()).toBeNull();
  }, 30_000);

  it('says nothing of a batch whose session ended', async () => {
    older(2);
    await connect();
    await wait();
    expect(await sorting()).toBe('working');
    project.db.exec('UPDATE talk_older SET taken_by = 2000000000');
    // Not taken any more (nobody holds it) but it still will be offered.
    expect(await sorting()).toBe('waiting');
  });

  it('counts for nothing the person has: pending, the assistant status and the topics totals are the same', async () => {
    older(3);
    await connect();
    const before = JSON.stringify(pendingOf(project));
    const states: (string | null | undefined)[] = [await sorting()];
    await wait();
    states.push(await sorting());
    expect(states).toEqual(['waiting', 'working']);
    expect(JSON.stringify(pendingOf(project))).toBe(before);
  });

  it('moves the clock signature when it changes with time alone, so an open desk hears of it', async () => {
    older(2);
    await connect();
    await wait();
    const at = (ms: number) => () => new Date(Date.now() + ms).toISOString();
    const taken = clockSignature(project, at(0));
    // The batch is held ten minutes; past them it is not taken any more.
    const later = clockSignature(project, at(11 * 60_000));
    expect(taken.endsWith('|working')).toBe(true);
    // No longer taken: the signature says so, whatever the assistant is by then.
    expect(later.endsWith('|working')).toBe(false);
    expect(later).toMatch(/\|(waiting|connect)$/);
  });
});
