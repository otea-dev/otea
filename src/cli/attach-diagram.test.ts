import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { evidenceFile } from '../app/evidence.ts';
import { sendBackItem } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { openProject } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { selectEvidence } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// A diagram handed in on an item: what Otea takes and what it refuses, how an agent reads it as
// text (and what changed since the round before), and how the person's notes on its boxes and arrows
// reach the agent.

const v1 = {
  format: 1,
  title: 'Orders',
  zones: [
    { id: 'back', label: 'Backend' },
    { id: 'data', label: 'Data' },
  ],
  nodes: [
    { id: 'api', label: 'API', kind: 'service', zone: 'back', description: 'Takes the orders' },
    { id: 'db', label: 'Postgres', kind: 'store', zone: 'data', files: ['src/db.ts'] },
    { id: 'worker', label: 'Worker' },
  ],
  edges: [
    { id: 'e1', from: 'api', to: 'db', label: 'writes' },
    { id: 'e2', from: 'api', to: 'worker', style: 'async' },
  ],
};

const v2 = {
  ...v1,
  nodes: [
    v1.nodes[0],
    { id: 'db', label: 'Postgres', kind: 'store', zone: 'back', files: ['src/db.ts'] },
    v1.nodes[2],
    { id: 'queue', label: 'Queue', kind: 'queue' },
  ],
  edges: [v1.edges[0], { id: 'e3', from: 'worker', to: 'queue' }],
};

describe('a diagram as evidence', () => {
  let repo: TempRepo;
  let otea: Cli;
  let person: Cli;
  let id: string;

  const ok = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };

  const evidence = () => {
    const project = openProject(repo.dir);
    try {
      return selectEvidence(project.db, id);
    } finally {
      project.db.close();
    }
  };

  const write = (name: string, value: unknown) =>
    repo.write(name, typeof value === 'string' ? value : JSON.stringify(value, null, 2));

  const note = (place: Record<string, unknown> | undefined, text = '', file?: number) => {
    const project = openProject(repo.dir);
    try {
      return leaveNote(project, {
        id,
        text,
        anchor: {
          evidence: file ?? evidence()[0]?.id ?? 0,
          ...(place === undefined ? {} : { place }),
        },
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    person = cliAt(repo.dir);
    await ok(person, 'init', '--template', 'none');
    const project = openProject(repo.dir);
    try {
      const record = createBoard(project, { name: 'Mapas', lang: 'en' });
      const definition = creatures();
      definition.name = 'Mapas';
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      definition.parts.efile = { id: 'efile', name: 'Other', kind: 'file', hint: '', options: [] };
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [
        { ref: 'emap', req: 'always', fresh: true },
        { ref: 'efile', req: 'no', fresh: false },
      ];
      first.instructions = { take: 'Draw it.', before: '', review: '' };
      definition.steps = [first];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
    } finally {
      project.db.close();
    }
    declareProfiles(repo.dir, 'quill');
    const made = await ok(
      otea,
      'create',
      '--collection',
      'Mapas',
      '--title',
      'Orders',
      '--field',
      'Descripción=draw the orders service',
      '--json',
    );
    id = JSON.parse(made).id;
    await ok(otea, 'claim', id);
  });

  afterEach(() => repo.remove());

  it('refuses one it cannot draw, with the reason and what to fix, and stores nothing', async () => {
    write('orders.diagram.json', { ...v1, zones: [] });

    const { code, err } = await otea('attach', id, 'orders.diagram.json', '--json');

    expect(code).not.toBe(0);
    const { error } = JSON.parse(err);
    expect(error.code).toBe('evidence_not_accepted');
    expect(error.message).toContain('orders.diagram.json');
    expect(error.message).toContain('node api: zone back does not exist');
    expect(error.message).toContain('"format": 1');
    expect(evidence()).toEqual([]);
  });

  it('takes a good one into the diagram part, and leaves any other JSON as it was', async () => {
    write('orders.diagram.json', v1);
    write('report.json', '{ broken');

    const taken = await ok(otea, 'attach', id, 'orders.diagram.json');
    await ok(otea, 'attach', id, 'report.json');

    expect(taken).not.toContain('cannot draw');
    expect(evidence()).toMatchObject([
      { kind: 'diagram', module: 'emap' },
      { kind: 'file', module: 'efile' },
    ]);
  });

  it('keeps a Mermaid file it cannot draw, saying so, as before', async () => {
    write('flow.mmd', 'sequenceDiagram\n  a->>b: hi\n');

    const out = await ok(otea, 'attach', id, 'flow.mmd');

    expect(out).toContain('Otea cannot draw flow.mmd (line 1');
    expect(evidence()).toHaveLength(1);
  });

  it('keeps one PowerShell 5 saved as UTF-16 as UTF-8 text', async () => {
    writeFileSync(
      join(repo.dir, 'ps.diagram.json'),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(v1), 'utf16le')]),
    );

    const out = await ok(otea, 'attach', id, 'ps.diagram.json');

    expect(out).not.toContain('cannot draw');
    const project = openProject(repo.dir);
    try {
      const file = evidenceFile(project.dataDir, evidence()[0]?.sha256 ?? '');
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(v1);
    } finally {
      project.db.close();
    }
  });

  it('reads it as short text, and says what changed since the round before', async () => {
    write('orders.diagram.json', v1);
    await ok(otea, 'attach', id, 'orders.diagram.json');

    const first = await ok(otea, 'show', id, '--diagram', 'all');

    expect(first).toContain('orders.diagram.json');
    expect(first).toContain('back "Backend"');
    expect(first).toContain('api "API" [service] in back: Takes the orders');
    expect(first).toContain('db "Postgres" [store] in data · files: src/db.ts');
    expect(first).toContain('e2 api -> worker (async)');
    expect(first).not.toContain('Changed since');

    await ok(otea, 'handoff', id, '--note', 'drawn');
    const project = openProject(repo.dir);
    try {
      sendBackItem(project, {
        id,
        actor: { kind: 'human', name: 'human' },
        channel: 'ui',
        reason: 'add the queue',
      });
    } finally {
      project.db.close();
    }
    await ok(otea, 'claim', id);
    write('orders.diagram.json', v2);
    await ok(otea, 'attach', id, 'orders.diagram.json');

    const second = await ok(otea, 'show', id, '--diagram', 'orders.diagram.json');

    expect(second).toContain('Changed since the round before');
    expect(second).toContain('added box queue "Queue"');
    expect(second).toContain('moved box db "Postgres": zone data -> zone back');
    expect(second).toContain('removed connection e2 (API -> Worker)');
    expect(second).toContain('added connection e3 (Worker -> Queue)');
    const data = JSON.parse(await ok(otea, 'show', id, '--diagram', 'all', '--json'));
    expect(data.diagrams[0].model.nodes).toHaveLength(4);
    expect(data.diagrams[0].changes).toHaveLength(4);
  });

  it('refuses to read a diagram the item does not have', async () => {
    write('orders.diagram.json', v1);
    await ok(otea, 'attach', id, 'orders.diagram.json');

    const { code, err } = await otea('show', id, '--diagram', 'none.diagram.json');

    expect(code).not.toBe(0);
    expect(err).toContain('none.diagram.json');
  });

  it('says how to hand one in only where the board asks for a diagram', async () => {
    const asked = await ok(otea, 'next', '--collection', 'Mapas');
    expect(asked).toContain('.diagram.json');
    expect(asked).toContain(`otea show ${id} --diagram all`);

    await ok(person, 'board', 'add', 'Cambios', '--template', 'changes');
    await ok(otea, 'create', '--collection', 'Cambios', '--title', 'x', '--field', 'Qué quiero=x');
    const other = await ok(otea, 'next', '--collection', 'Cambios');
    expect(other).not.toContain('diagram');
  });

  it('reads the person’s notes on boxes and arrows as sentences, in show and in the wait', async () => {
    write('orders.diagram.json', v1);
    await ok(otea, 'attach', id, 'orders.diagram.json');
    note({ kind: 'proposal', op: 'add-edge', from: 'worker', to: 'db', style: 'async' });
    note({ kind: 'edge', edge: 'e1' }, 'why does it write here?');
    note({ kind: 'node', node: 'db' }, 'back this up');
    note({ kind: 'proposal', op: 'remove', edge: 'e2' });
    note({ kind: 'proposal', op: 'rename', node: 'api', to: 'Gateway' });
    note({ kind: 'proposal', op: 'move-zone', node: 'db', zone: 'back' });
    note({ kind: 'proposal', op: 'add-node', id: 'cache', label: 'Cache', nodeKind: 'store' });
    note({ kind: 'proposal', op: 'add-edge', from: 'api', to: 'cache' });

    const shown = await ok(otea, 'show', id);

    expect(shown).toContain('New connection: Worker → Postgres [db] (async)');
    expect(shown).toContain('connection API → Postgres [db] (id e1) · "why does it write here?"');
    expect(shown).toContain('box Postgres [db] · "back this up"');
    expect(shown).toContain('Remove connection API → Worker (id e2)');
    expect(shown).toContain('Rename box API to "Gateway"');
    expect(shown).toContain('Move box Postgres [db] from zone Data to zone Backend [back]');
    expect(shown).toContain('New box "Cache" (store)');
    expect(shown).toContain('New connection: API → Cache');
    expect(shown).not.toContain('""');

    const woken = await ok(otea, 'wait', id, '--timeout', '5s');

    expect(woken).toContain('New connection: Worker → Postgres [db] (async)');
    expect(woken).toContain('why does it write here?');
    expect(woken).not.toContain('""');

    // The board's wait tells a worker the same of the notes on what it holds.
    const board = await ok(otea, 'wait', '--turn', 'agent', '--timeout', '5s');

    expect(board).toContain('New connection: Worker → Postgres [db] (async)');
    expect(board).not.toContain('""');
  });

  it('refuses a proposal the diagram cannot take, and words only where they are due', async () => {
    write('orders.diagram.json', v1);
    repo.write('art.log', 'nothing\n');
    await ok(otea, 'attach', id, 'orders.diagram.json');

    expect(() => note({ kind: 'proposal', op: 'remove', node: 'ghost' })).toThrow(
      /node ghost is not in orders\.diagram\.json/,
    );
    expect(() => note({ kind: 'proposal', op: 'add-edge', from: 'api', to: 'ghost' })).toThrow(
      /node ghost/,
    );
    expect(() => note({ kind: 'edge', edge: 'e9' }, 'why?')).toThrow(/edge e9 is not in/);
    expect(() => note({ kind: 'proposal', op: 'move-zone', node: 'db', zone: 'data' })).toThrow(
      /already/,
    );
    // Only a proposal says something without words.
    expect(() => note({ kind: 'node', node: 'api' })).toThrow(/no text/);
  });

  it('reads an older note on a node as it did', async () => {
    write('flow.mmd', 'flowchart LR\n  a[Auth] --> b[Base]\n');
    await ok(otea, 'attach', id, 'flow.mmd');
    note({ kind: 'node', node: 'Auth' }, 'old pin');

    expect(await ok(otea, 'show', id)).toContain('flow.mmd (Map) · node "Auth" · "old pin"');
  });

  it('refuses and reads it over MCP too', async () => {
    write('bad.diagram.json', { format: 9, nodes: [] });
    write('orders.diagram.json', v1);
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, warn: () => {}, agent: 'quill' });
    const client = new Client({ name: 'test', version: '1.0.0' });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await server.connect(far);
    await client.connect(near);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      const [content] = result.content as { type: string; text: string }[];
      return { error: result.isError === true, text: content?.text ?? '' };
    };
    try {
      const refused = await call('attach', { id, file: 'bad.diagram.json' });
      expect(refused.error).toBe(true);
      expect(refused.text).toContain('format 9');

      await call('attach', { id, file: 'orders.diagram.json' });
      const read = await call('show', { id, diagram: 'all' });
      expect(read.error).toBe(false);
      expect(read.text).toContain('e1 api -> db "writes"');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
