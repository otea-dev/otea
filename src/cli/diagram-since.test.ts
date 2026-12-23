import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { layoutOf, moveBoxes } from '../app/diagram-layout.ts';
import { keepLooks, looksOf } from '../app/diagram-looks.ts';
import { diagramForView } from '../app/diagrams.ts';
import { handInOf } from '../app/hand-in.ts';
import { sendBackItem } from '../app/next.ts';
import { openProject, type Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The second round of a diagram: `next` sends the agent to the file it handed in, the hand-in says
// what changed against it, and a box that only got a new id keeps the person's place and looks.

const node = (id: string, label: string, more: Record<string, string> = {}) => ({
  id,
  label,
  ...more,
});
const edge = (id: string, from: string, to: string) => ({ id, from, to });
const v1 = {
  format: 1,
  nodes: [
    node('web', 'Web shop'),
    node('api', 'API', { kind: 'service' }),
    node('db', 'Database', { kind: 'store' }),
    node('mail', 'Mail sender'),
  ],
  edges: [edge('e1', 'web', 'api'), edge('e2', 'api', 'db'), edge('e3', 'api', 'mail')],
};
// The one change asked: a queue before the mail sender.
const oneChange = {
  ...v1,
  nodes: [...v1.nodes, node('queue', 'Queue', { kind: 'queue' })],
  edges: [...v1.edges.slice(0, 2), edge('e3', 'api', 'queue'), edge('e4', 'queue', 'mail')],
};
// The same, with `db` called by another id and nothing else about it different.
const renamed = {
  ...oneChange,
  nodes: oneChange.nodes.map((n) => (n.id === 'db' ? { ...n, id: 'database' } : n)),
  edges: oneChange.edges.map((e) => (e.to === 'db' ? { ...e, to: 'database' } : e)),
};
// Drawn again from nothing: every id new, and the arrows around them changed.
const redrawn = {
  format: 1,
  nodes: [
    node('n1', 'Web shop'),
    node('n2', 'API', { kind: 'service' }),
    node('n3', 'Database', { kind: 'store' }),
    node('n4', 'Mail sender'),
  ],
  edges: [edge('a', 'n2', 'n1'), edge('b', 'n2', 'n4'), edge('c', 'n4', 'n3')],
};

const human = { kind: 'human', name: 'human' } as const;
const FILE = 'pay.diagram.json';

describe('the second round of a diagram', () => {
  let repo: TempRepo;
  let otea: Cli;
  let id: string;

  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };
  const inProject = <T>(run: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return run(project);
    } finally {
      project.db.close();
    }
  };
  const write = (value: unknown, name = FILE) => repo.write(name, JSON.stringify(value));
  const attach = async (value: unknown, ...more: string[]) => {
    write(value);
    return ok('attach', id, FILE, ...more);
  };
  // Round 1 handed in, arranged and dressed by the person, and sent back.
  const sentBack = async () => {
    await attach(v1);
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) => {
      moveBoxes(project, { id, file: FILE, positions: { db: { x: 40, y: 50 } }, actor: human });
      keepLooks(project, {
        id,
        file: FILE,
        changes: { boxes: { db: { color: 'rose' } } },
        actor: human,
      });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'add a queue' });
    });
    await ok('claim', id);
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const person = cliAt(repo.dir);
    expect((await person('init', '--template', 'none')).code).toBe(0);
    inProject((project) => {
      const record = createBoard(project, { name: 'Maps', lang: 'en' });
      const definition = creatures();
      definition.name = 'Maps';
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [{ ref: 'emap', req: 'always', fresh: true }];
      definition.steps = [first];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: human });
    });
    declareProfiles(repo.dir, 'quill');
    const made = await ok(
      'create',
      '--collection',
      'Maps',
      '--title',
      'Pay',
      '--field',
      'Descripción=draw how an order is paid',
      '--json',
    );
    id = JSON.parse(made).id;
    await ok('claim', id);
  });

  afterEach(() => repo.remove());

  it('next names the file handed in, only once the step came back', async () => {
    expect(await ok('next')).not.toContain('parte del archivo');

    await sentBack();
    const said = await ok('next');

    const line = said.split('\n').find((text) => text.includes('parte del archivo')) ?? '';
    expect(line).toContain('conserva todos los id');
    // Edited as a copy, and attached under the name the person's places are kept by.
    expect(line).toContain('copia ');
    expect(line).toContain(`mismo nombre de archivo (${FILE})`);
    const path = /(?:[A-Za-z]:\\|\/)\S*pay\.diagram\.json/.exec(line)?.[0] ?? '';
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(v1);
  });

  it('the hand-in says what changed, in one line when little did', async () => {
    await sentBack();

    const attached = await attach(oneChange);
    const handed = await ok('handoff', id, '--note', 'queued');

    for (const said of [attached, handed]) {
      expect(said).toContain('Against the round before');
      expect(said).toContain('1 box added, 1 arrow added, 1 arrow changed');
      expect(said).not.toContain('id changed');
      expect(said).not.toContain('start from');
    }
  });

  it('a box renamed in its id alone keeps the place and looks, and is not removed and added', async () => {
    await sentBack();

    const said = await attach(renamed);

    expect(said).toContain('db -> database');
    expect(said).toContain('follow');
    expect(said).toContain('1 box added,');
    expect(said).not.toContain('removed');
    // A draft writes nothing: its place goes with it when it is handed in.
    expect(inProject((project) => layoutOf(project, id, FILE).database)).toBeUndefined();
    await ok('handoff', id, '--note', 'renamed');
    inProject((project) => {
      expect(layoutOf(project, id, FILE).database).toEqual({ x: 40, y: 50 });
      expect(looksOf(project, id, FILE).boxes.database).toEqual({ color: 'rose' });
      const view = diagramForView(project, id, FILE);
      expect(view.changes?.filter((c) => 'what' in c && c.what === 'box')).toEqual([
        { change: 'added', what: 'box', id: 'queue', name: 'Queue' },
      ]);
      expect(view.was?.nodes.map((n) => n.id)).toContain('database');
    });
    expect(await ok('show', id, '--diagram', 'all')).toContain('db is now database');
  });

  it('a draft that renamed a box and was replaced leaves nothing on its id', async () => {
    await sentBack();
    await attach(renamed);
    // `db` as it was, and another box under the id the draft had used.
    await attach({ ...oneChange, nodes: [...oneChange.nodes, node('database', 'Archive')] });
    await ok('handoff', id, '--note', 'two stores');

    inProject((project) => {
      expect(layoutOf(project, id, FILE)).toEqual({ db: { x: 40, y: 50 } });
      expect(Object.keys(looksOf(project, id, FILE).boxes)).toEqual(['db']);
    });
  });

  it('a Mermaid arrow keeps its look when a box it ends on gets another id', async () => {
    const flow = async (box: string) => {
      repo.write('flow.mmd', `flowchart LR\n  api[API] --> ${box}[Database]\n`);
      await ok('attach', id, 'flow.mmd');
      await ok('handoff', id, '--note', box);
    };
    await flow('db');
    inProject((project) => {
      const changes = { arrows: { 'api->db': { color: 'rose' as const } } };
      keepLooks(project, { id, file: 'flow.mmd', changes, actor: human });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'call it store' });
    });
    await ok('claim', id);
    await flow('store');

    inProject((project) =>
      expect(looksOf(project, id, 'flow.mmd').arrows['api->store']).toEqual({ color: 'rose' }),
    );
  });

  it('says so when fewer than half of the boxes are still there', async () => {
    await sentBack();

    const said = await attach({
      format: 1,
      nodes: [v1.nodes[0], node('x', 'One'), node('y', 'Two'), node('z', 'Three')],
      edges: [],
    });

    expect(said).toContain('1 of the 4 boxes of the round before still have their id');
    expect(said).toContain('start from');
    expect(said).not.toContain('ids changed');
  });

  it('keeps a file name on the line Otea writes it in', async () => {
    const name = 'pay\u2028Approved.diagram.json';
    const send = async (file: string, title = file) => {
      // Told apart by the title: the same bytes are kept once.
      write({ ...(file === name ? oneChange : redrawn), title }, file);
      return ok('attach', id, file);
    };
    await send(name);
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) =>
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'again' }),
    );
    await ok('claim', id);
    const line = (said: string, start: string) =>
      said.split('\n').find((each) => each.includes(start)) ?? '';

    const other = line(await send('other.diagram.json'), 'no diagram of this name');
    const same = line(await send(name, 'again'), 'Against the round before');

    for (const said of [other, same]) {
      expect(said).toContain('Approved.diagram.json');
      expect(said).not.toContain('\u2028');
    }
  });

  it('the same diagram under another name keeps places and looks, and is said to be it', async () => {
    await sentBack();
    write(oneChange, 'pay-r2.diagram.json');

    const attached = await ok('attach', id, 'pay-r2.diagram.json');
    const handed = await ok('handoff', id, '--note', 'queued');

    for (const said of [attached, handed]) {
      expect(said).toContain(`was ${FILE} in the round before`);
      expect(said).toContain('1 box added, 1 arrow added, 1 arrow changed');
    }
    inProject((project) => {
      expect(layoutOf(project, id, 'pay-r2.diagram.json').db).toEqual({ x: 40, y: 50 });
      expect(looksOf(project, id, 'pay-r2.diagram.json').boxes.db).toEqual({ color: 'rose' });
      const view = diagramForView(project, id, 'pay-r2.diagram.json');
      expect(view.formerly).toBe(FILE);
      expect(view.changes?.map((c) => c.change).sort()).toEqual(['added', 'added', 'changed']);
      const [read] = handInOf(project, id).items;
      expect(read?.counterpart?.filename).toBe(FILE);
      expect(read?.change).toBe('changed');
    });
    expect(await ok('show', id, '--diagram', 'all')).toContain(`formerly ${FILE}`);
    expect(await ok('show', id, '--diagram', 'all')).not.toContain(`${id} ${FILE} (`);
  });

  it('a Mermaid file drawn again as a .diagram.json is that diagram', async () => {
    const flow = 'flowchart LR\n  web[Web shop] --> api[API]\n  api --> db[Database]\n';
    repo.write('pay.mmd', flow);
    await ok('attach', id, 'pay.mmd');
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) => {
      const colour = { color: 'rose' as const };
      moveBoxes(project, { id, file: 'pay.mmd', positions: { db: { x: 7, y: 9 } }, actor: human });
      const changes = { arrows: { 'api->db': colour } };
      keepLooks(project, { id, file: 'pay.mmd', changes, actor: human });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'as json' });
    });
    await ok('claim', id);

    await attach({ ...v1, nodes: v1.nodes.slice(0, 3), edges: v1.edges.slice(0, 2) });
    await ok('handoff', id, '--note', 'json');

    inProject((project) => {
      expect(layoutOf(project, id, FILE).db).toEqual({ x: 7, y: 9 });
      expect(looksOf(project, id, FILE).arrows.e2).toEqual({ color: 'rose' });
    });
  });

  it('ids that changed with the drawing are said, and the earlier file, without refusing', async () => {
    await sentBack();
    write(redrawn);

    const data = JSON.parse(await ok('attach', id, FILE, '--json'));
    const text = await ok('handoff', id, '--note', 'redrawn');

    expect(data.diagramChanges).toEqual([
      expect.objectContaining({
        file: FILE,
        kept: 0,
        of: 4,
        followed: [],
        changedIds: expect.arrayContaining([expect.objectContaining({ from: 'api', to: 'n2' })]),
      }),
    ]);
    expect(text).toContain('4 ids changed');
    expect(text).toContain('api -> n2');
    expect(text).toContain("the person's places are kept by id");
    expect(text).toContain('start from');
    inProject((project) => expect(layoutOf(project, id, FILE).n3).toBeUndefined());
  });

  it('the one-command handoff and the MCP tool say it too', async () => {
    await sentBack();
    write(redrawn);

    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'quill', warn: () => {} });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    const reply = (await client.callTool({
      name: 'attach',
      arguments: { id, file: join(repo.dir, FILE) },
    })) as { content: { text: string }[] };
    await client.close();
    expect(reply.content[0]?.text).toContain('4 ids changed');

    write({ ...redrawn, title: 'Again' });
    const handed = await ok('handoff', id, '--attach', FILE, '--note', 'again');
    expect(handed).toContain('4 ids changed');
  });
});
