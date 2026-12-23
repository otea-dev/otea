import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { layoutOf, moveBoxes } from '../app/diagram-layout.ts';
import { keepLooks, looksOf } from '../app/diagram-looks.ts';
import { carryToHanded } from '../app/diagram-since.ts';
import { diagramForView } from '../app/diagrams.ts';
import { attachEvidence, evidenceFile } from '../app/evidence.ts';
import { handInOf } from '../app/hand-in.ts';
import { handoffItem, sendBackItem } from '../app/next.ts';
import { openProject, type Project } from '../app/project.ts';
import { creatures, step } from '../core/board/testing.ts';
import type { KeptHand } from '../core/diagram-hand.ts';
import { createMcpServer } from '../mcp/server.ts';
import { selectEvidence } from '../store/queries.ts';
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
// Where the boxes stand, without the arrows shaped.
const placesOf = (...args: Parameters<typeof layoutOf>) => layoutOf(...args).positions;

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
    expect(inProject((project) => placesOf(project, id, FILE).database)).toBeUndefined();
    await ok('handoff', id, '--note', 'renamed');
    inProject((project) => {
      expect(placesOf(project, id, FILE).database).toEqual({ x: 40, y: 50 });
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
      expect(placesOf(project, id, FILE)).toEqual({ db: { x: 40, y: 50 } });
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
      expect(looksOf(project, id, 'flow.mmd').arrows['api->store']).toEqual({
        color: 'rose',
        words: '',
        among: 1,
      }),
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
      expect(placesOf(project, id, 'pay-r2.diagram.json').db).toEqual({ x: 40, y: 50 });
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
      expect(placesOf(project, id, FILE).db).toEqual({ x: 7, y: 9 });
      expect(looksOf(project, id, FILE).arrows.e2).toEqual({ color: 'rose' });
    });
  });

  it('a draft that renamed a box takes nothing from the person while they arrange it', async () => {
    await sentBack();
    await attach(renamed);

    inProject((project) => {
      moveBoxes(project, { id, file: FILE, positions: { api: { x: 1, y: 1 } }, actor: human });
      keepLooks(project, {
        id,
        file: FILE,
        changes: { boxes: { api: { color: 'amber' } } },
        actor: human,
      });
    });
    await ok('handoff', id, '--note', 'renamed');

    inProject((project) => {
      expect(placesOf(project, id, FILE).database).toEqual({ x: 40, y: 50 });
      expect(looksOf(project, id, FILE).boxes.database).toEqual({ color: 'rose' });
    });
  });

  // The page saves every box in sight as one is dragged, the ones with a new id or file name where
  // Otea drew them.
  const saveOnDraft = (file: string, positions: Record<string, { x: number; y: number }>) =>
    inProject((project) => void moveBoxes(project, { id, file, positions, actor: human }));

  it('a box with a new id takes its earlier place over the one a draft saved', async () => {
    await sentBack();
    await attach(renamed);
    saveOnDraft(FILE, { api: { x: 1, y: 1 }, database: { x: 300, y: 300 } });
    // Also over one saved on a draft another has replaced.
    await attach({ ...renamed, title: 'Payments' });
    await ok('handoff', id, '--note', 'renamed');

    inProject((project) => {
      expect(placesOf(project, id, FILE).database).toEqual({ x: 40, y: 50 });
      expect(placesOf(project, id, FILE).api).toEqual({ x: 1, y: 1 });
      // Moved once handed in, it stays there, also if the carry runs again.
      const later = () => new Date(Date.now() + 1000).toISOString();
      const positions = { database: { x: 9, y: 9 } };
      moveBoxes(project, { id, file: FILE, positions, actor: human }, later);
      carryToHanded(project, id);
      expect(placesOf(project, id, FILE).database).toEqual({ x: 9, y: 9 });
    });
  });

  it('a box of a renamed file takes its earlier place over the one a draft saved', async () => {
    await sentBack();
    write(oneChange, 'pay-r2.diagram.json');
    await ok('attach', id, 'pay-r2.diagram.json');
    saveOnDraft('pay-r2.diagram.json', { db: { x: 300, y: 300 } });
    await ok('handoff', id, '--note', 'queued');

    inProject((project) =>
      expect(placesOf(project, id, 'pay-r2.diagram.json').db).toEqual({ x: 40, y: 50 }),
    );
  });

  it('drops no place while the version handed in cannot be read', async () => {
    await sentBack();
    inProject((project) => {
      const [first] = selectEvidence(project.db, id).filter(({ filename }) => filename === FILE);
      const stored = evidenceFile(project.dataDir, first?.sha256 ?? '');
      rmSync(stored, { force: true });
      mkdirSync(stored);
    });
    await attach(renamed);

    inProject((project) => {
      moveBoxes(project, { id, file: FILE, positions: { api: { x: 1, y: 1 } }, actor: human });
      expect(placesOf(project, id, FILE).db).toEqual({ x: 40, y: 50 });
    });
  });

  const twoArrows = async (first: string, second: string) => {
    repo.write(
      'flow.mmd',
      `flowchart LR\n  api[API] -->|${first}| db[Database]\n  api -->|${second}| db\n`,
    );
    await ok('attach', id, 'flow.mmd');
  };
  const dress = (
    project: Project,
    arrows: Record<string, { color: 'rose' | 'amber' }>,
    later = 0,
  ) =>
    keepLooks(project, { id, file: 'flow.mmd', changes: { arrows }, actor: human }, () =>
      new Date(Date.now() + later).toISOString(),
    );
  const swappedBack = async () => {
    await twoArrows('reads', 'writes');
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) => {
      dress(project, { 'api->db': { color: 'rose' }, 'api->db#2': { color: 'amber' } });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'writes first' });
    });
    await ok('claim', id);
    await twoArrows('writes', 'reads');
  };

  it('two arrows that swapped their lines swap their looks', async () => {
    await swappedBack();
    await ok('handoff', id, '--note', 'swapped');

    inProject((project) =>
      expect(looksOf(project, id, 'flow.mmd').arrows).toEqual({
        'api->db': { color: 'amber', words: 'writes', among: 2 },
        'api->db#2': { color: 'rose', words: 'reads', among: 2 },
      }),
    );
  });

  it('a look follows its arrow’s words when another between the same boxes leaves', async () => {
    await reArrowed(
      ['reads', 'writes'],
      (project) => dress(project, { 'api->db#2': { color: 'amber' } }),
      ['writes'],
    );

    inProject((project) =>
      expect(looksOf(project, id, 'flow.mmd').arrows['api->db']).toEqual({
        color: 'amber',
        words: 'writes',
        among: 1,
      }),
    );
  });

  it('a look kept without its arrow’s words is not given to the arrow that takes its place', async () => {
    await reArrowed(['reads', 'writes'], (project) => dress(project, {}), ['reads', 'writes']);
    inProject((project) => {
      dress(project, { 'api->db': { color: 'rose' } });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'delete, not read' });
    });
    await ok('claim', id);
    await twoArrows('deletes', 'writes');
    await ok('handoff', id, '--note', 'deletes');

    // Kept, with the words it was chosen for, so the page gives it to no other.
    inProject((project) =>
      expect(looksOf(project, id, 'flow.mmd').arrows).toEqual({
        'api->db': { color: 'rose', words: 'reads', among: 2 },
      }),
    );
  });

  it('a look chosen on the swapped drawing is not written over', async () => {
    await swappedBack();
    inProject((project) => dress(project, { 'api->db': { color: 'rose' } }, 1000));
    await ok('handoff', id, '--note', 'swapped');

    inProject((project) =>
      expect(looksOf(project, id, 'flow.mmd').arrows['api->db']).toEqual({ color: 'rose' }),
    );
  });

  it.each([
    ['is reworded', ['reads'], 'api->db', ['deletes']],
    ['cannot be told from another', ['calls', 'calls'], 'api->db#2', ['calls']],
  ])(
    'the look of an arrow that %s goes with a renamed file, kept for its words',
    async (_, before, dressed, after) => {
      const flow = async (name: string, said: string[]) => {
        const arrows = said.map((words) => `  api -->|${words}| db\n`).join('');
        repo.write(name, `flowchart LR\n  web[Web] --> api[API]\n  db[Database]\n${arrows}`);
        await ok('attach', id, name);
        await ok('handoff', id, '--note', name);
      };
      await flow('flow.mmd', before);
      inProject((project) => {
        dress(project, { [dressed]: { color: 'rose' } });
        sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'again' });
      });
      await ok('claim', id);
      await flow('flow-r2.mmd', after);

      inProject((project) => {
        expect(looksOf(project, id, 'flow-r2.mmd').arrows).toEqual({
          [dressed]: { color: 'rose', words: before[0], among: before.length },
        });
        expect(looksOf(project, id, 'flow.mmd').arrows).toEqual({});
      });
    },
  );

  // An arrow the person shaped by hand: its path, made for these boxes where they stand.
  const bent: Pick<KeptHand, 'path'> = {
    path: { from: { side: 'r', at: 0 }, to: { side: 'l', at: 0 }, via: [10] },
  };
  const places: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: 1, y: 2 },
    { x: 40, y: 50 },
  ];
  const shape = (
    project: Project,
    file: string,
    paths: Record<string, [from: string, to: string, words?: string, among?: number]>,
    label = 0.5,
  ) =>
    moveBoxes(project, {
      id,
      file,
      positions: {},
      paths: Object.fromEntries(
        Object.entries(paths).map(([arrow, [from, to, words = '', among = 1]]) => [
          arrow,
          { path: structuredClone(bent.path), label, ends: [from, to], words, among, places },
        ]),
      ),
      actor: human,
    });
  const shapesOf = (project: Project, file: string) => layoutOf(project, id, file).paths;
  const kept = (ends: [string, string], label = 0.5, words = '', among = 1) => ({
    ...bent,
    label,
    ends,
    words,
    among,
    places,
  });

  it('an arrow shaped by hand keeps its shape between boxes that only got another id', async () => {
    await sentBack();
    inProject((project) => shape(project, FILE, { e2: ['api', 'db'] }));
    await attach(renamed);
    // A draft writes nothing.
    expect(inProject((project) => shapesOf(project, FILE).e2)).toEqual(kept(['api', 'db']));

    await ok('handoff', id, '--note', 'renamed');

    inProject((project) =>
      expect(shapesOf(project, FILE)).toEqual({ e2: kept(['api', 'database']) }),
    );
  });

  it('the shapes move to the new file name, and one whose arrow joins another box is not remade', async () => {
    await sentBack();
    inProject((project) => shape(project, FILE, { e2: ['api', 'db'], e3: ['api', 'mail'] }));
    rmSync(join(repo.dir, FILE));
    write(oneChange, 'pay-r2.diagram.json');
    await ok('attach', id, 'pay-r2.diagram.json');
    await ok('handoff', id, '--note', 'renamed');

    inProject((project) => {
      expect(shapesOf(project, 'pay-r2.diagram.json')).toEqual({
        e2: kept(['api', 'db']),
        // e3 goes to the queue now: kept as it was made, so the page leaves it out.
        e3: kept(['api', 'mail']),
      });
      // The old name used again starts clean.
      expect(shapesOf(project, FILE)).toEqual({});
    });
  });

  // Two arrows between the same two boxes, whose ids only count them, handed in and then changed.
  const reArrowed = async (
    before: [string, string],
    person: (project: Project) => void,
    after: string[],
  ) => {
    await twoArrows(...before);
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) => {
      person(project);
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'again' });
    });
    await ok('claim', id);
    const lines = after.map((words) => `  api -->|${words}| db\n`).join('');
    repo.write('flow.mmd', `flowchart LR\n  api[API]\n  db[Database]\n${lines}`);
    await ok('attach', id, 'flow.mmd');
    await ok('handoff', id, '--note', 'changed');
  };
  const shapeBoth = (project: Project) => {
    shape(project, 'flow.mmd', { 'api->db': ['api', 'db', 'reads', 2] }, 0.2);
    shape(project, 'flow.mmd', { 'api->db#2': ['api', 'db', 'writes', 2] }, 0.8);
  };

  it('the shapes of two arrows that swapped their lines swap with them', async () => {
    await reArrowed(['reads', 'writes'], shapeBoth, ['writes', 'reads']);

    inProject((project) =>
      expect(shapesOf(project, 'flow.mmd')).toEqual({
        'api->db': kept(['api', 'db'], 0.8, 'writes', 2),
        'api->db#2': kept(['api', 'db'], 0.2, 'reads', 2),
      }),
    );
  });

  it('a shape follows its arrow’s words when another between the same boxes leaves', async () => {
    await reArrowed(['reads', 'writes'], shapeBoth, ['writes']);

    inProject((project) =>
      expect(shapesOf(project, 'flow.mmd')).toEqual({
        'api->db': kept(['api', 'db'], 0.8, 'writes', 1),
        // No arrow has this id now: what it was stays for the version before.
        'api->db#2': kept(['api', 'db'], 0.8, 'writes', 2),
      }),
    );
  });

  it('a shape is not given to another arrow when its words cannot tell which stayed', async () => {
    await reArrowed(
      ['calls', 'calls'],
      (project) => shape(project, 'flow.mmd', { 'api->db#2': ['api', 'db', 'calls', 2] }),
      ['calls'],
    );

    inProject((project) =>
      expect(shapesOf(project, 'flow.mmd')).toEqual({
        'api->db#2': kept(['api', 'db'], 0.5, 'calls', 2),
      }),
    );
  });

  it('the places have moved already if the process ends as soon as the hand-in is written', async () => {
    await sentBack();
    await attach(renamed);
    const exec = DatabaseSync.prototype.exec;
    // The moves of the item, in the database that has them.
    const moves = (db: DatabaseSync) => {
      try {
        const sql = "SELECT count(*) AS n FROM events WHERE type = 'transitioned'";
        return Number(db.prepare(sql).get()?.n);
      } catch {
        return undefined;
      }
    };
    const before = inProject((project) => moves(project.db));
    let ended = false;
    const spy = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (
      this: DatabaseSync,
      sql: string,
    ) {
      exec.call(this, sql);
      if (ended || sql !== 'COMMIT' || (moves(this) ?? before) === before) return;
      ended = true;
      throw new Error('the process ended');
    });
    try {
      await otea('handoff', id, '--note', 'renamed');
    } finally {
      spy.mockRestore();
    }

    expect(ended).toBe(true);
    inProject((project) => expect(placesOf(project, id, FILE).database).toEqual({ x: 40, y: 50 }));
  });

  it('a diagram the person attached is never taken for the agent’s under another name', async () => {
    await sentBack();
    write(oneChange, 'mine.diagram.json');
    inProject((project) =>
      attachEvidence(project, {
        id,
        path: join(repo.dir, 'mine.diagram.json'),
        actor: human,
        channel: 'ui',
      }),
    );

    const shown = await ok('show', id, '--diagram', 'all');

    expect(shown).not.toContain('formerly');
    expect(shown).toContain(`${id} ${FILE} (`);
  });

  it('two views of the same boxes handed in in different rounds stay two diagrams', async () => {
    const view = async (name: string, arrows: string) => {
      repo.write(name, `flowchart LR\n  a[Web]\n  b[API]\n  c[Database]\n${arrows}`);
      await ok('attach', id, name);
      await ok('handoff', id, '--note', name);
    };
    await view('current.mmd', '  a --> b\n  b --> c\n');
    inProject((project) => {
      moveBoxes(project, {
        id,
        file: 'current.mmd',
        positions: { a: { x: 3, y: 4 } },
        actor: human,
      });
      sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'the target now' });
    });
    await ok('claim', id);
    await view('target.mmd', '  c --> a\n  c --> b\n');

    expect(await ok('show', id, '--diagram', 'all')).not.toContain('formerly');
    inProject((project) => expect(placesOf(project, id, 'target.mmd')).toEqual({}));
  });

  it('a new diagram of another name is not asked to take the earlier one’s', async () => {
    await sentBack();
    write({ format: 1, nodes: [node('r', 'Refunds')], edges: [] }, 'refunds.diagram.json');

    const said = await ok('attach', id, 'refunds.diagram.json');

    expect(said).toContain('Only if this is that diagram drawn again');
  });

  // Round 1 is `a.mmd`; round 2 is the same diagram as `b.mmd`, places and all.
  const renamedToB = async () => {
    const drawn = '  api[API] --> db[Database]\n  db --> mail[Mail sender]\n';
    const draw = async (name: string, text: string) => {
      repo.write(name, `flowchart LR\n${text}`);
      await ok('attach', id, name);
    };
    const back = async () => {
      inProject((project) =>
        sendBackItem(project, { id, actor: human, channel: 'ui', reason: 'again' }),
      );
      await ok('claim', id);
    };
    await draw('a.mmd', drawn);
    await ok('handoff', id, '--note', 'a');
    inProject((project) =>
      moveBoxes(project, { id, file: 'a.mmd', positions: { db: { x: 7, y: 9 } }, actor: human }),
    );
    await back();
    await draw('b.mmd', `${drawn}  mail --> log[Log]\n`);
    await ok('handoff', id, '--note', 'b');
    await back();
    return { draw, drawn };
  };

  it.each([
    ['alone', false],
    ['beside the renamed one', true],
  ])('an old name used again for another diagram, %s, is that diagram', async (_, both) => {
    const { draw, drawn } = await renamedToB();
    if (both) await draw('b.mmd', `${drawn}  mail --> log[Log]\n  log --> api\n`);
    // Another diagram, which happens to call one box `db` too.
    await draw('a.mmd', '  web[Web shop] --> db[Warehouse]\n  web --> cdn[CDN]\n');
    await ok('handoff', id, '--note', 'a again');

    const shown = await ok('show', id, '--diagram', 'all');

    expect(shown).not.toContain('formerly b.mmd');
    inProject((project) => {
      expect(placesOf(project, id, 'a.mmd')).toEqual({});
      expect(placesOf(project, id, 'b.mmd').db).toEqual({ x: 7, y: 9 });
    });
  });

  // A board where the drawing goes straight to a step of the person's own.
  const toOwnStep = async () => {
    inProject((project) => {
      const record = createBoard(project, { name: 'Flows', lang: 'en' });
      const definition = creatures();
      definition.name = 'Flows';
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      definition.steps = [
        step('sdraw', 'Draw', {
          reviewer: 'none',
          hand: [{ ref: 'emap', req: 'always', fresh: true }],
        }),
        step('sown', 'Look', { doer: 'you', reviewer: 'none', ways: ['sdraw'] }),
      ];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: human });
    });
    const made = await ok(
      'create',
      '--collection',
      'Flows',
      '--title',
      'Flow',
      '--field',
      'Descripción=draw it',
      '--json',
    );
    id = JSON.parse(made).id;
    await ok('claim', id);
    await attach(v1);
    await ok('handoff', id, '--note', 'drawn');
    inProject((project) =>
      moveBoxes(project, { id, file: FILE, positions: { db: { x: 40, y: 50 } }, actor: human }),
    );
  };

  it('places move when the hand-in goes straight to the person’s own step', async () => {
    await toOwnStep();
    inProject((project) =>
      handoffItem(project, { id, actor: human, channel: 'ui', way: 'sdraw', reason: 'queue it' }),
    );
    await ok('claim', id);
    await attach(renamed);
    await ok('handoff', id, '--note', 'renamed');

    inProject((project) => expect(placesOf(project, id, FILE).database).toEqual({ x: 40, y: 50 }));
  });

  it('keeps the place of a box the last hand-in has, from a later step', async () => {
    await toOwnStep();
    write(renamed);
    inProject((project) => {
      attachEvidence(project, { id, path: join(repo.dir, FILE), actor: human, channel: 'ui' });
      moveBoxes(project, { id, file: FILE, positions: { api: { x: 1, y: 1 } }, actor: human });
      expect(placesOf(project, id, FILE).db).toEqual({ x: 40, y: 50 });
    });
  });

  it('a database error half way through the move leaves nothing of it, and hands in', async () => {
    await sentBack();
    await attach(renamed);
    // The places are written before the looks.
    inProject((project) =>
      project.db.exec(
        "CREATE TRIGGER no_looks BEFORE INSERT ON diagram_look BEGIN SELECT RAISE(ABORT, 'no'); END",
      ),
    );

    await ok('handoff', id, '--note', 'renamed');

    inProject((project) => expect(placesOf(project, id, FILE).database).toBeUndefined());
  });

  it('forgets the look of an arrow only when the draft and the hand-in both lack it', async () => {
    await sentBack();
    const look = (part: 'arrows' | 'boxes', target: string) =>
      inProject((project) => {
        const changes = { [part]: { [target]: { color: 'rose' as const } } };
        keepLooks(project, { id, file: FILE, changes, actor: human });
        return Object.keys(looksOf(project, id, FILE).arrows).sort();
      });
    look('arrows', 'e2');
    await attach({ ...v1, edges: [edge('other', 'web', 'api'), edge('draft', 'api', 'db')] });
    expect(look('arrows', 'draft')).toEqual(['draft', 'e2']);
    await attach({ ...v1, edges: [edge('e1', 'web', 'api')] });

    expect(look('boxes', 'api')).toEqual(['e2']);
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
    inProject((project) => expect(placesOf(project, id, FILE).n3).toBeUndefined());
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
