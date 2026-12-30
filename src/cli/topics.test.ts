import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listConversation } from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import { createServer, type OteaServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, declareProfiles, presetCollection, seedOnce, type TempRepo } from './testing.ts';

// Conversation topics (B10, M1), a day replayed through the assistant's commands and the desk's
// routes: the person says things (their word is final), the assistant groups as it answers, and
// where each topic stands is read, never written.
describe('the conversation by topic', () => {
  let repo: TempRepo;
  let otea: Cli;
  let project: Project;
  let server: OteaServer;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    project = openProject(repo.dir);
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
    repo.remove();
  });

  // The desk, signed in, from the page's own origin.
  const desk = async <T = Record<string, any>>(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
    key?: string,
  ): Promise<T & { status: number; replayed: boolean }> => {
    const response = await Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api${path}`,
        {
          method,
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            cookie: SESSION_COOKIE,
            'content-type': 'application/json',
            ...(key === undefined ? {} : { 'idempotency-key': key }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    return {
      ...((await response.json()) as T),
      status: response.status,
      replayed: response.headers.get('idempotent-replayed') === 'true',
    };
  };

  // The person writes; returns the message number.
  const person = async (text: string, extra: Record<string, unknown> = {}) => {
    const sent = await desk<{ id: number; topics: string[] }>('/conversation/messages', {
      text,
      ...extra,
    });
    expect(sent.status).toBe(201);
    return sent;
  };

  const say = (text: string, ...more: string[]) => otea('say', text, '--as', 'sol', ...more);

  const topics = async () =>
    (await desk<{ topics: any[]; totals: any }>('/conversation/topics')) as {
      topics: { id: string; name: string; turns: number; standing: { key: string } }[];
      totals: { topics: number; turns: number; messages: number; noTopic: number };
    };

  const turnTopics = (id: number) =>
    listConversation(project).messages.find((message) => message.id === id)?.topics;

  const item = async (title: string, ...more: string[]) =>
    /TASKS-\d+/.exec(
      (
        await otea(
          'create',
          '--collection',
          'tasks',
          '--title',
          title,
          '--description',
          'D',
          '--as',
          'sol',
          ...more,
        )
      ).out,
    )?.[0] ?? '';

  // The acts of the person are the desk's alone: signed in, never a command or tool of an agent, and
  // never under the names the removed side topics left in `otea hook remove` (otea topic ..., topic_*).
  it('keeps the person’s acts to the desk’s signed-in routes', async () => {
    expect(COMMANDS.filter(({ name }) => /^topic/.test(name))).toEqual([]);
    const say = COMMANDS.find(({ name }) => name === 'say');
    expect(Object.keys(say?.options ?? {})).not.toEqual(
      expect.arrayContaining(['join', 'move', 'undo']),
    );
    const act = await Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api/conversation/topics/t1/join`,
        {
          method: 'POST',
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ into: 't2' }),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
    expect(act.status).toBe(401);
  });

  // A suggestion the person never took up must not look agreed because what came between is unseen.
  it('says where turns are left out of a topic’s reading, and how many', async () => {
    const said = async (text: string, reply: string, ...topic: string[]) => {
      const turn = await person(text);
      await say(reply, '--reply-to', String(turn.id), ...topic);
      return turn.id;
    };
    await said('Which engine?', 'I suggest Godot.', '--new-topic', 'Engine');
    await said('Lunch?', 'Sure.');
    await said('And the weather?', 'Rain.');
    const last = await said('Back to the engine.', 'Fine.', '--topic', 't1');

    const read = (await otea('conversation', '--topic', 't1', '--as', 'sol')).out;
    const lines = read.split('\n');
    const gap = lines.findIndex((line) => line.includes('left out'));
    expect(lines[gap]).toContain('2 turns');
    // Exactly once, between the two turns it lies between.
    expect(lines.filter((line) => line.includes('left out'))).toHaveLength(1);
    expect(gap).toBeGreaterThan(lines.findIndex((line) => line.includes('I suggest Godot.')));
    expect(gap).toBeLessThan(lines.findIndex((line) => line.startsWith(`[${last}]`)));

    // A look that does not reach the topic's start says so too.
    const short = (await otea('conversation', '--topic', 't1', '--limit', '2', '--as', 'sol')).out;
    expect(short).toContain('2 earlier messages of this topic are left out');

    // The few turns of the topic a wake carries say it too.
    for (let at = 0; at < 8; at++) await said(`Filler ${at}`, 'Ok.');
    await person('Is the engine matter closed?');
    const woken = (await otea('wait', '--assistant', '--timeout', '1s', '--as', 'sol')).out;
    const around = woken.slice(woken.indexOf('its last turns before this'));
    expect(around).toContain('I suggest Godot.');
    expect(around.indexOf('2 turns of the conversation')).toBeGreaterThan(
      around.indexOf('I suggest Godot.'),
    );
  });

  // A phone that sends an act again (its queue) gets the first result and nothing is done twice.
  it('does an act of the person once when it is sent twice under one key', async () => {
    const a = await person('Alpha matter');
    await say('Ok.', '--reply-to', String(a.id), '--new-topic', 'Alpha');
    const b = await person('Beta matter');
    await say('Ok.', '--reply-to', String(b.id), '--new-topic', 'Beta');

    const first = await desk<{ act: { id: number } }>(
      '/conversation/topics/t1/join',
      { into: 't2' },
      'POST',
      'k-1',
    );
    const again = await desk<{ act: { id: number } }>(
      '/conversation/topics/t1/join',
      { into: 't2' },
      'POST',
      'k-1',
    );
    expect(first.status).toBe(200);
    expect(again.replayed).toBe(true);
    expect(again.act.id).toBe(first.act.id);
    const other = await desk('/conversation/topics/t1/join', { into: 't3' }, 'POST', 'k-1');
    expect(other.status).toBe(409);

    const move = await desk<{ act: { id: number } }>(
      `/conversation/messages/${b.id}/topic`,
      { name: 'Gamma' },
      'POST',
      'k-2',
    );
    const moveAgain = await desk<{ act: { id: number } }>(
      `/conversation/messages/${b.id}/topic`,
      { name: 'Gamma' },
      'POST',
      'k-2',
    );
    expect(moveAgain.act.id).toBe(move.act.id);
    expect((await topics()).topics.map(({ name }) => name).sort()).toEqual(['Beta', 'Gamma']);
    const undo = await desk(`/conversation/topic-acts/${move.act.id}/undo`, {}, 'POST', 'k-3');
    const undoAgain = await desk(`/conversation/topic-acts/${move.act.id}/undo`, {}, 'POST', 'k-3');
    expect([undo.status, undoAgain.status, undoAgain.replayed]).toEqual([200, 200, true]);
  });

  it('replays a day: said, created, near-equal, cited, by item, in two, the person final, a join and its undo', async () => {
    // A topic created in the same say; the answer says which topic the turn went to.
    const names = await person('The creature names sound too generic');
    await otea('conversation', '--as', 'sol');
    const created = await say(
      'Six proposals.',
      '--reply-to',
      String(names.id),
      '--new-topic',
      'Creature names',
    );
    expect(created.out).toContain('In topic t1 «Creature names».');

    // A near-equal name is answered with the one that exists; the words are said all the same.
    const cloud = await person('Is cloud save worth it?');
    const near = await say(
      'Two weeks of work.',
      '--reply-to',
      String(cloud.id),
      '--new-topic',
      'names of creatures',
    );
    expect(near.out).toContain('Said as message');
    expect(near.out).toContain('close to t1 «Creature names». Use --topic t1');
    expect(near.out).toContain('No topic:');
    expect(turnTopics(cloud.id)).toEqual([]);
    // Said again in the same turn with a name of its own: the turn gets it (the topic was the part refused).
    const second = await say(
      'Local save covers the demo.',
      '--reply-to',
      String(cloud.id),
      '--new-topic',
      'Cloud saves',
    );
    expect(second.out).toContain('In topic t2 «Cloud saves».');

    // Search finds a topic by its name, the assistant's and the desk's.
    const found = await otea('search', 'creature', '--as', 'sol');
    expect(found.out).toContain('t1 «Creature names»');
    const deskFound = await desk<{ topics: { id: string }[] }>('/conversation/topics?search=cloud');
    expect(deskFound.topics.map(({ id }) => id)).toEqual(['t2']);

    // An id that does not exist is answered with what to use.
    const ghost = await say('Noted.', '--reply-to', String(cloud.id), '--topic', 't9');
    expect(ghost.out).toContain('no such topic');
    expect(ghost.out).toContain('t2');

    // A cite stands where the cited turn stands, and the assistant reads the words cited.
    const cite = await person('Does this still hold?', { cites: names.id });
    expect(cite.topics).toEqual(['t1']);
    const read = await otea('conversation', '--as', 'sol');
    expect(read.out).toContain(`cites [${names.id}] person`);
    expect(read.out).toContain('The creature names sound too generic');
    expect(read.out).toContain('in topic t1 «Creature names»');
    expect(read.out).toContain('Topics (reuse one');

    // The assistant's news about the one item a topic holds joins that topic; news that names
    // several items joins nothing by itself.
    const first = await item('Cloud save task', '--from-message', String(cloud.id));
    const other = await item('Boss fight task');
    const news = await say('Cloud save task is ready.', '--links', first);
    expect(news.out).toContain('In topic t2 «Cloud saves».');
    const several = await say('Two tasks ready.', '--links', `${first},${other}`);
    expect(several.out).toContain('No topic:');

    // A turn in two topics counts once in any total.
    const both = await person('Both matters at once');
    await say('On it.', '--reply-to', String(both.id), '--topic', 't1', '--topic', 't2');
    expect(turnTopics(both.id)).toEqual(['t1', 't2']);
    const all = await topics();
    const inTopics = new Set(
      listConversation(project, { limit: 100 })
        .messages.filter(({ topics: t }) => t.length > 0)
        .map(({ root }) => root),
    );
    expect(all.totals.turns).toBe(inTopics.size);
    expect(all.topics.reduce((sum, { turns }) => sum + turns, 0)).toBeGreaterThan(all.totals.turns);

    // The person's move is final, also against a later say; so is their name.
    const moved = await desk<{ act: { id: number; by: string }; undo: { act: number } }>(
      `/conversation/messages/${both.id}/topic`,
      { to: 't2', from: 't1' },
    );
    expect(moved.act.by).toBe('human');
    expect(turnTopics(both.id)).toEqual(['t2']);
    const again = await say('Back to the names.', '--reply-to', String(both.id), '--topic', 't1');
    expect(again.out).toContain('final');
    expect(turnTopics(both.id)).toEqual(['t2']);
    await desk('/conversation/topics/t2/name', { name: 'Saves in the cloud' });
    const rename = await say(
      'Better name.',
      '--reply-to',
      String(both.id),
      '--topic',
      't2',
      '--topic-name',
      'Cloud',
    );
    expect(rename.out).toContain('the person named it');
    expect((await topics()).topics.find(({ id }) => id === 't2')?.name).toBe('Saves in the cloud');

    // A join, the assistant's turns added meanwhile, and its undo.
    const before = (await topics()).topics.find(({ id }) => id === 't2')?.turns ?? 0;
    const joined = await desk<{ undo: { act: number } }>('/conversation/topics/t2/join', {
      into: 't1',
    });
    expect((await topics()).topics.map(({ id }) => id)).not.toContain('t2');
    const stale = await say('Still there?', '--reply-to', String(both.id), '--topic', 't2');
    expect(stale.out).toContain('joined it into t1');
    const later = await person('After the join');
    await say('Yes.', '--reply-to', String(later.id), '--topic', 't1');
    const undone = await desk<{ undone: { id: number } }>(
      `/conversation/topic-acts/${joined.undo.act}/undo`,
      {},
    );
    expect(undone.status).toBe(200);
    const restored = await topics();
    expect(restored.topics.find(({ id }) => id === 't2')?.turns).toBe(before);
    expect(turnTopics(later.id)).toEqual(['t1']);
    expect(turnTopics(both.id)).toEqual(['t2']);
    // An act cannot be undone twice.
    expect((await desk(`/conversation/topic-acts/${joined.undo.act}/undo`, {})).status).toBe(409);
  });
});
