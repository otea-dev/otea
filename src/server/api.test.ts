import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant, emitAssistantSignal } from '../app/assistant.ts';
import { setAssistantAgentsMax } from '../app/assistant-agents.ts';
import { ensureRequestsBoard } from '../app/boards.ts';
import { addCollection, setCollectionIcon } from '../app/collections.ts';
import { initBoards } from '../app/init-boards.ts';
import { createItem, getItem, moveItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { CLI_HARNESS, seeAgent, waitBeat } from '../app/presence.ts';
import { type Project, setProjectIcon } from '../app/project.ts';
import { REVIEWS } from '../app/testing.ts';
import type { Actor } from '../core/item.ts';
import { parsePreset } from '../core/preset.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { anonymous, LOCAL_HOST, memoryProject, request, SESSION_COOKIE, TOKEN } from './testing.ts';

const ana: Actor = { kind: 'human', name: 'ana' };
const bot: Actor = { kind: 'agent', name: 'claude' };

const T0 = '2026-01-01T00:00:00.000Z';

describe('api', () => {
  let project: Project;
  let server: OteaServer;

  const get = (path: string) => request(server, path);
  const ids = async (path: string) =>
    ((await (await get(path)).json()) as Array<{ id: string }>).map((item) => item.id);

  beforeEach(() => {
    project = memoryProject();
    addCollection(project, { name: 'tasks' });
    addCollection(project, { name: 'bugs' });
    createItem(project, {
      collection: 'tasks',
      title: 'Write docs',
      fields: { description: 'For v1' },
      actor: ana,
    });
    createItem(project, {
      collection: 'bugs',
      title: 'Fix login',
      fields: { description: 'Steps' },
      actor: bot,
    });
    moveItem(project, { id: 'BUGS-1', to: 'in_progress', actor: bot, channel: 'cli' });
    moveItem(project, { id: 'BUGS-1', to: 'review', actor: bot, channel: 'cli' });
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('GET /api/project returns the project identity without a session', async () => {
    const response = await get('/p/memory-aaaaaa/api/project');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...project.identity, icon: null });
  });

  // The page that shows the version asks the server what it runs: the number is the package's own,
  // read from its package.json, and it is shown only to a signed-in browser or a paired device.
  it('GET /api/version says the version of the running package, to a signed-in browser only', async () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

    for (const path of ['/api/version', '/p/memory-aaaaaa/api/version']) {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ version, platform: process.platform });
      expect((await anonymous(server, path)).status).toBe(401);
    }
  });

  // The installed app's cache keeps one project's answers at a time: every answer says whose it is.
  it('says on every answer of the API the project that answered', async () => {
    for (const path of [
      '/p/memory-aaaaaa/api/project',
      '/p/memory-aaaaaa/api/items',
      '/p/memory-aaaaaa/api/items/BUGS-1',
      '/p/memory-aaaaaa/api/nothing-here',
    ])
      expect((await get(path)).headers.get('x-otea-project')).toBe(project.identity.id);
  });

  it('refuses a write meant for another project served on this address before', async () => {
    const guarded = createServer(project, { token: TOKEN });
    const post = (meant: string) =>
      guarded.app.request('/p/memory-aaaaaa/api/items', {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          'content-type': 'application/json',
          'x-otea-project': meant,
        },
        body: JSON.stringify({ collection: 'tasks', fields: { title: 'From the queue' } }),
      });
    const other = await post('another-project');
    expect(other.status).toBe(409);
    expect(((await other.json()) as { error: { code: string } }).error.code).toBe('other_project');
    expect((await post(project.identity.id)).status).not.toBe(409);
    guarded.close();
  });

  it('GET /api/project carries the icon the project was given', async () => {
    insertProjectIdentity(project.db, project.identity);
    setProjectIcon(project, 'rocket');

    expect(await (await get('/p/memory-aaaaaa/api/project')).json()).toEqual({
      ...project.identity,
      icon: 'rocket',
    });
  });

  describe('GET /api/agents', () => {
    it('lists the agents seen, live first, with their harness and holds, without a session', async () => {
      const recently = new Date(Date.now() - 60_000).toISOString();
      seeAgent(project.db, { agent: 'codex', channel: 'cli', harness: CLI_HARNESS }, () => T0);
      seeAgent(
        project.db,
        { agent: 'claude', channel: 'mcp', harness: { name: 'claude-code', version: '2.1.0' } },
        () => recently,
      );
      claimItem(project, { id: 'TASKS-1', actor: bot });

      const response = await get('/p/memory-aaaaaa/api/agents');

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        agents: [
          expect.objectContaining({
            name: 'claude',
            harness: 'claude-code',
            harnessVersion: '2.1.0',
            holding: ['TASKS-1'],
            lastSeen: recently,
            live: true,
            profile: null,
          }),
          expect.objectContaining({
            name: 'codex',
            harness: 'cli',
            holding: [],
            lastSeen: T0,
            live: false,
          }),
        ],
      });
    });

    it('gives one agent with the profiles it declared, and 404 for one never seen', async () => {
      seeAgent(project.db, { agent: 'codex', channel: 'cli', harness: CLI_HARNESS }, () => T0);

      const response = await get('/p/memory-aaaaaa/api/agents/codex');

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        agent: { name: 'codex' },
        profiles: [],
        steps: [],
      });
      expect((await get('/p/memory-aaaaaa/api/agents/ghost')).status).toBe(404);
    });
  });

  describe('GET /api/assistant', () => {
    const read = async () => {
      const { now, ...rest } = (await (await get('/p/memory-aaaaaa/api/assistant')).json()) as {
        now: string;
      };
      // The PC's clock as the answer was made, for a device whose own is off.
      expect(Math.abs(Date.parse(now) - Date.now())).toBeLessThan(5_000);
      return rest;
    };
    // No phone is paired here, no agent took a task and notices have no way out (phone-offer.ts).
    const phone = { paired: false, taken: false, notices: false };
    // The person never chose how it is connected, nor limited its agents (core/assistant-link.ts).
    const connection = {
      link: { mode: 'manual', chosen: false },
      agents: { mode: 'yes', max: null },
    };
    it('says the maximum of agents is reached, only while it is', async () => {
      seeAgent(project.db, { agent: 'claude', channel: 'cli', call: true });
      claimItem(project, { id: 'TASKS-1', actor: bot });
      setAssistantAgentsMax(project, 2);
      expect(await read()).toMatchObject({ agents: { mode: 'yes', max: 2 } });
      expect((await read()) as unknown).not.toHaveProperty('agents.full');

      setAssistantAgentsMax(project, 1);
      expect(await read()).toMatchObject({ agents: { mode: 'yes', max: 1, full: true } });
    });

    it('is null while the project has none, then says where its assistant stands', async () => {
      // No board of its own (the collections above sit on none) and no assistant: the first open.
      expect(await read()).toEqual({
        ...connection,
        assistant: null,
        firstOpen: true,
        ownBoards: false,
        phone,
      });
      initBoards(project, 'todos', 'en');
      expect(await read()).toEqual({
        ...connection,
        assistant: null,
        firstOpen: false,
        ownBoards: true,
        phone,
      });

      const now = () => new Date().toISOString();
      declareAssistant(project.db, 'sol', now);
      waitBeat(project.db, { agent: 'sol', channel: 'cli', waiter: process.pid }, now).run();
      emitAssistantSignal(project.db, { kind: 'person_message', ref: 'm-1' }, now);

      expect(await read()).toEqual({
        ...connection,
        assistant: {
          name: 'sol',
          state: 'listening',
          since: null,
          pending: 1,
          waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
        },
        firstOpen: false,
        ownBoards: true,
        phone,
      });
      // The agents list carries its role, and it is no listener on the boards.
      const { agents } = (await (await get('/p/memory-aaaaaa/api/agents')).json()) as {
        agents: { name: string; role: string | null; status: string }[];
      };
      expect(agents.find(({ name }) => name === 'sol')).toMatchObject({
        role: 'assistant',
        status: 'connected',
      });
    });

    it('says offline since the last time it was heard once it went quiet', async () => {
      const long = new Date(Date.now() - 60 * 60_000).toISOString();
      declareAssistant(project.db, 'sol', () => long);
      seeAgent(project.db, { agent: 'sol', channel: 'cli', harness: CLI_HARNESS }, () => long);

      expect(await read()).toEqual({
        ...connection,
        assistant: {
          name: 'sol',
          state: 'offline',
          since: long,
          pending: 0,
          waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
        },
        firstOpen: false,
        ownBoards: false,
        phone,
      });
    });
  });

  describe('GET /api/collections', () => {
    it('lists every collection with the preset types a form needs, without a session', async () => {
      const response = await get('/p/memory-aaaaaa/api/collections');

      expect(response.status).toBe(200);
      const collections = (await response.json()) as Array<{ name: string; types: unknown[] }>;
      expect(collections.map(({ name }) => name)).toEqual(['tasks', 'bugs']);
      expect(collections[0]).toMatchObject({
        name: 'tasks',
        prefix: 'TASKS',
        preset: 'tasks',
        view: { kind: 'list', groupBy: 'turn' },
      });
      expect(collections[0]?.types).toEqual([
        expect.objectContaining({
          name: 'task',
          label: 'Task',
          initial: 'todo',
          incomplete: 'incomplete',
          layout: expect.objectContaining({ body: expect.any(Array) }),
          fields: [
            { name: 'title', module: 'text', required: 'create' },
            { name: 'description', module: 'markdown', required: 'complete' },
            {
              name: 'priority',
              module: 'enum',
              values: ['low', 'medium', 'high'],
              default: 'medium',
            },
          ],
          // The preset's words in Spanish ride along; the keys above stay as they are.
          labels: expect.objectContaining({
            es: expect.objectContaining({
              label: 'Tarea',
              states: expect.objectContaining({ in_progress: 'En curso' }),
              fields: expect.objectContaining({ priority: 'Prioridad' }),
            }),
          }),
        }),
      ]);
    });
  });

  describe('GET /api/collections and Pedidos', () => {
    it('leaves the built-in Pedidos out until it holds an item', async () => {
      ensureRequestsBoard(project, 'es');
      const names = async () =>
        (
          (await (await get('/p/memory-aaaaaa/api/collections')).json()) as Array<{ name: string }>
        ).map(({ name }) => name);

      expect(await names()).toEqual(['tasks', 'bugs']);
      createItem(project, {
        collection: 'Pedidos',
        title: 'Ordenar las texturas',
        fields: { 'Qué necesitas': 'Por nombre' },
        actor: ana,
      });
      expect(await names()).toContain('Pedidos');
    });
  });

  describe('GET /api/collections icons', () => {
    it("gives each collection its own icon, or else its preset's", async () => {
      addCollection(project, { name: 'triage', preset: 'bug-triage' });
      addCollection(project, { name: 'roadmap', preset: 'tasks', icon: 'map' });
      setCollectionIcon(project, 'bugs', 'rocket');

      const collections = (await (await get('/p/memory-aaaaaa/api/collections')).json()) as Array<{
        name: string;
        icon: string | null;
      }>;

      expect(collections.map(({ name, icon }) => [name, icon])).toEqual([
        ['tasks', 'checklist'],
        ['bugs', 'rocket'],
        ['triage', 'bug'],
        ['roadmap', 'map'],
      ]);
    });

    it('gives no icon to a collection whose preset has none', async () => {
      const reviews = memoryProject(REVIEWS);
      addCollection(reviews, { name: 'reviews', preset: 'reviews' });
      const withReviews = createServer(reviews, { token: TOKEN });

      const [collection] = (await (
        await request(withReviews, '/p/memory-aaaaaa/api/collections')
      ).json()) as {
        icon: string | null;
      }[];

      expect(collection?.icon).toBeNull();
      withReviews.close();
    });
  });

  describe('GET /api/presets', () => {
    it('lists every loaded preset with its fields and collections, without a session', async () => {
      const response = await get('/p/memory-aaaaaa/api/presets');

      expect(response.status).toBe(200);
      const presets = (await response.json()) as Array<{ name: string; fields: unknown[] }>;
      expect(presets.map(({ name }) => name)).toEqual([
        'architecture',
        'bug-triage',
        'change',
        'review',
        'tasks',
      ]);
      expect(presets[1]?.fields).toContainEqual({
        name: 'severity',
        module: 'severity',
        required: 'complete',
        values: ['low', 'medium', 'high', 'critical'],
      });
      expect(presets[4]).toMatchObject({
        types: [
          expect.objectContaining({
            name: 'task',
            layout: expect.any(Object),
            labels: expect.objectContaining({ es: expect.objectContaining({ label: 'Tarea' }) }),
          }),
        ],
        view: { kind: 'list', groupBy: 'turn' },
      });
      expect({ ...presets[4], types: undefined, view: undefined }).toEqual({
        types: undefined,
        view: undefined,
        name: 'tasks',
        names: { en: 'Tasks', es: 'Tareas' },
        version: 2,
        origin: 'official',
        icon: 'checklist',
        fields: [
          { name: 'title', module: 'text', required: 'create' },
          { name: 'description', module: 'markdown', required: 'complete' },
          {
            name: 'priority',
            module: 'enum',
            values: ['low', 'medium', 'high'],
            default: 'medium',
          },
        ],
        collections: ['tasks', 'bugs'],
      });
    });

    it('includes project presets with their origin', async () => {
      const reviews = memoryProject(REVIEWS);
      const withReviews = createServer(reviews, { token: TOKEN });

      const presets = (await (
        await request(withReviews, '/p/memory-aaaaaa/api/presets')
      ).json()) as Array<{
        name: string;
        origin: string;
      }>;

      expect(presets.map(({ name, origin }) => ({ name, origin }))).toEqual([
        { name: 'architecture', origin: 'official' },
        { name: 'bug-triage', origin: 'official' },
        { name: 'change', origin: 'official' },
        { name: 'review', origin: 'official' },
        { name: 'tasks', origin: 'official' },
        { name: 'reviews', origin: 'project' },
      ]);
      withReviews.close();
      reviews.db.close();
    });

    it('sends the icon of each type that has one, and none for a type without', async () => {
      const icons = parsePreset(`
preset: icons
preset_version: 1
fields: { title: { module: text, required: create } }
workflow:
  initial: open
  states: { open: { turn: human }, closed: { turn: none, closes: done } }
  transitions: [{ from: open, to: closed, by: human }]
types:
  bug: { label: Bug, icon: bug }
  note: { label: Note }
`);
      const withIcons = memoryProject(icons);
      addCollection(withIcons, { name: 'mixed', preset: 'icons' });
      const app = createServer(withIcons, { token: TOKEN });
      const typesOf = async (path: string, name: string) =>
        (
          (await (await request(app, path)).json()) as Array<{ name: string; types: object[] }>
        ).find((each) => each.name === name)?.types;

      for (const [path, name] of [
        ['/p/memory-aaaaaa/api/presets', 'icons'],
        ['/p/memory-aaaaaa/api/collections', 'mixed'],
      ] as const) {
        const [bug, note] = (await typesOf(path, name)) ?? [];
        expect(bug).toMatchObject({ name: 'bug', label: 'Bug', icon: 'bug' });
        expect(note).toMatchObject({ name: 'note', label: 'Note' });
        expect(note).not.toHaveProperty('icon');
      }
      app.close();
      withIcons.db.close();
    });
  });

  describe('GET /api/items', () => {
    it('lists every item with its turn', async () => {
      const response = await get('/p/memory-aaaaaa/api/items');

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject([
        { id: 'TASKS-1', title: 'Write docs', state: 'todo', turn: 'agent' },
        { id: 'BUGS-1', title: 'Fix login', state: 'review', turn: 'human' },
      ]);
    });

    it('says when each item entered its state, for the turn to count from it, not from edits', async () => {
      const items = (await (await get('/p/memory-aaaaaa/api/items')).json()) as {
        id: string;
        enteredAt?: string;
        updatedAt: string;
      }[];
      const bug = items.find(({ id }) => id === 'BUGS-1');
      const moved = getItem(project, 'BUGS-1').events.findLast(({ type }) =>
        ['created', 'transitioned'].includes(type),
      );
      expect(bug?.enteredAt).toBe(moved?.at);
    });

    it('includes the active lease of each item', async () => {
      const { lease } = claimItem(project, { id: 'TASKS-1', actor: bot });

      expect(await (await get('/p/memory-aaaaaa/api/items')).json()).toMatchObject([
        { id: 'TASKS-1', lease: { holder: 'claude', expiresAt: lease?.expiresAt } },
        { id: 'BUGS-1', lease: null },
      ]);
    });

    it.each([
      ['?collection=tasks', ['TASKS-1']],
      ['?state=review', ['BUGS-1']],
      ['?turn=human', ['BUGS-1']],
      ['?collection=tasks&turn=human', []],
      ['?type=task', ['TASKS-1', 'BUGS-1']],
      ['?type=bug', []],
      ['?field=priority=medium', ['TASKS-1', 'BUGS-1']],
      ['?field=priority=medium&field=title=Fix%20login', ['BUGS-1']],
      ['?field=priority=high&field=title=Fix%20login', []],
    ])('filters with %s', async (query, expected) => {
      expect(await ids(`/p/memory-aaaaaa/api/items${query}`)).toEqual(expected);
    });

    it('rejects a field that is not key=value with 400', async () => {
      const response = await get('/p/memory-aaaaaa/api/items?field=priority');

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: 'invalid_query', message: 'field expects key=value, got "priority"' },
      });
    });

    it('rejects an unknown turn with 400', async () => {
      const response = await get('/p/memory-aaaaaa/api/items?turn=robot');

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: 'invalid_query', message: 'turn must be one of human, agent, none' },
      });
    });
  });

  describe('GET /api/items/:id', () => {
    it('answers which gated actions the item allows, only when its workflow has gates', async () => {
      addCollection(project, { name: 'changes', preset: 'change' });
      const change = { collection: 'changes', type: 'change', title: 'Rotate keys', actor: ana };
      const { id } = createItem(project, change);
      createItem(project, {
        collection: 'changes',
        type: 'repo_task',
        parent: id,
        title: 'Rotate keys in api',
        fields: { repo: 'api', branch: 'chg-1/rotate-keys' },
        actor: bot,
      });

      expect(await (await get('/p/memory-aaaaaa/api/items/CHANGES-2')).json()).toMatchObject({
        gates: { push: false, merge: false },
      });
      expect(await (await get('/p/memory-aaaaaa/api/items/CHANGES-1')).json()).not.toHaveProperty(
        'gates',
      );
      expect(await (await get('/p/memory-aaaaaa/api/items/TASKS-1')).json()).not.toHaveProperty(
        'gates',
      );
    });

    it('returns the item with its events', async () => {
      const response = await get('/p/memory-aaaaaa/api/items/BUGS-1');
      const item = (await response.json()) as { events: Array<{ type: string }> };

      expect(response.status).toBe(200);
      expect(item).toMatchObject({ id: 'BUGS-1', state: 'review', turn: 'human' });
      expect(item.events.map((event) => event.type)).toEqual([
        'created',
        'transitioned',
        'transitioned',
      ]);
    });

    it('returns the active lease of the item', async () => {
      claimItem(project, { id: 'TASKS-1', actor: bot });

      expect(await (await get('/p/memory-aaaaaa/api/items/TASKS-1')).json()).toMatchObject({
        lease: { holder: 'claude' },
        events: [{ type: 'created' }, { type: 'claimed', data: { holder: 'claude' } }],
      });
      expect(await (await get('/p/memory-aaaaaa/api/items/BUGS-1')).json()).toMatchObject({
        lease: null,
      });
    });

    it('returns the moves available to the human in the ui', async () => {
      const item = await (await get('/p/memory-aaaaaa/api/items/BUGS-1')).json();

      expect(item).toMatchObject({
        transitions: [
          { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
          { to: 'todo', by: 'human-ui', reasonRequired: true, turn: 'agent' },
          { to: 'discarded', by: 'human', reasonRequired: true, turn: 'none', closes: 'discarded' },
        ],
        missing: [],
      });
    });

    it('returns the fields still missing to complete the item', async () => {
      createItem(project, { collection: 'tasks', title: 'Vague', actor: bot });

      const item = await (await get('/p/memory-aaaaaa/api/items/TASKS-2')).json();

      expect(item).toMatchObject({ state: 'incomplete', missing: ['description'] });
    });

    it('returns the preset fields of the item', async () => {
      const item = await (await get('/p/memory-aaaaaa/api/items/TASKS-1')).json();

      expect(item).toMatchObject({
        fields: { description: 'For v1', priority: 'medium' },
        presetVersion: 2,
      });
    });

    it('returns 404 with the error code for an unknown id', async () => {
      const response = await get('/p/memory-aaaaaa/api/items/TASKS-9');

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: {
          code: 'not_found',
          message: 'Item "TASKS-9" not found',
          details: { kind: 'item_missing', item: 'TASKS-9' },
        },
      });
    });

    it('answers null for an unknown id the page asks for with missing=null, not a 404', async () => {
      const response = await get('/p/memory-aaaaaa/api/items/TASKS-9?missing=null');

      expect(response.status).toBe(200);
      expect(await response.json()).toBeNull();
      expect((await get('/p/memory-aaaaaa/api/items/BUGS-1?missing=null')).status).toBe(200);
      expect(
        await (await get('/p/memory-aaaaaa/api/items/BUGS-1?missing=null')).json(),
      ).toMatchObject({
        id: 'BUGS-1',
      });
    });
  });

  describe('GET /api/events', () => {
    const summary = async (path: string) =>
      ((await (await get(path)).json()) as Array<{ id: number; itemId: string; type: string }>).map(
        ({ id, itemId, type }) => `${id} ${itemId} ${type}`,
      );

    it('lists the event log across items in commit order, without a session', async () => {
      expect(await summary('/p/memory-aaaaaa/api/events')).toEqual([
        '1 TASKS-1 created',
        '2 BUGS-1 created',
        '3 BUGS-1 transitioned',
        '4 BUGS-1 transitioned',
      ]);
    });

    it('reads after a cursor, by item or collection, and the newest with latest', async () => {
      expect(await summary('/p/memory-aaaaaa/api/events?since=3')).toEqual([
        '4 BUGS-1 transitioned',
      ]);
      expect(await summary('/p/memory-aaaaaa/api/events?collection=tasks')).toEqual([
        '1 TASKS-1 created',
      ]);
      expect(await summary('/p/memory-aaaaaa/api/events?item=BUGS-1&limit=1')).toEqual([
        '2 BUGS-1 created',
      ]);
      expect(await summary('/p/memory-aaaaaa/api/events?latest=2')).toEqual([
        '3 BUGS-1 transitioned',
        '4 BUGS-1 transitioned',
      ]);
    });

    it('rejects a cursor or a count that is not a whole number with 400', async () => {
      for (const query of ['since=-1', 'limit=0', 'latest=ten', 'limit=2&latest=2']) {
        const response = await get(`/p/memory-aaaaaa/api/events?${query}`);

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: { code: 'invalid_query' } });
      }
    });

    it('returns 404 for an unknown collection', async () => {
      expect((await get('/p/memory-aaaaaa/api/events?collection=nope')).status).toBe(404);
    });
  });
});
