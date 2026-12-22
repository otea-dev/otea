import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../../../src/app/boards.ts';
import { newestRound } from '../../../src/app/hand-in-rounds.ts';
import { requireItem, showItem } from '../../../src/app/items.ts';
import { changeProposal, leaveNote, notesView, withdrawNote } from '../../../src/app/notes.ts';
import { openProject, type Project } from '../../../src/app/project.ts';
import { sendBackWithNotes } from '../../../src/app/send-back.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  type TempRepo,
  tempGitRepo,
} from '../../../src/cli/testing.ts';
import type { ItemNote } from '../../../src/core/board/notes.ts';
import { creatures } from '../../../src/core/board/testing.ts';
import { readDiagramDoc } from '../../../src/core/diagram.ts';
import { type AnyPlace, type Proposal, placeText } from '../../../src/core/note-place.ts';
import { HUMAN_IN_UI } from '../../../src/server/writes.ts';
import { selectEvidence } from '../../../src/store/queries.ts';
import { diagramNotes } from '../components/review/diagram-notes.ts';
import type { ReviewItem } from '../components/review/model.ts';
import { noteFrom } from '../components/review/notes.ts';
import { threadOf } from '../views/detail/notes.ts';
import { drawn } from './model.ts';

// What the person asks of a diagram, through everything that can happen to it before the agent
// reads it: what the drawing shows as proposed is exactly what the agent is sent. The real server
// and the page's own functions, so it stands with the page (vitest.processes.ts: it spawns git).

const file = {
  format: 1,
  zones: [
    { id: 'back', label: 'Backend' },
    { id: 'data', label: 'Data' },
  ],
  nodes: [
    { id: 'api', label: 'API', kind: 'service', zone: 'back' },
    { id: 'db', label: 'Postgres', kind: 'store', zone: 'data' },
    // A box nothing is proposed on: what is said of it is its own.
    { id: 'cdn', label: 'CDN', kind: 'service', zone: 'back' },
  ],
  edges: [{ id: 'e1', from: 'api', to: 'db', label: 'writes' }],
};

const you = { kind: 'human' as const, name: 'human' };

type Case = {
  leave: Proposal[];
  // A note of the person's words on the thing proposed.
  pinned?: AnyPlace;
  drawn: string[];
  sent: string[];
  // The first of `leave` as the person changes it, and what then stands.
  renamed?: { to: Proposal; drawn: string[]; sent: string[] };
};

const CASES: Record<string, Case> = {
  'a new box with its arrow': {
    leave: [
      { op: 'add-node', id: 'cache', label: 'Cache' },
      { op: 'add-edge', from: 'api', to: 'cache' },
    ],
    pinned: { kind: 'node', node: 'cache' },
    drawn: ['arrow api->cache new -', 'box cache new Cache -'],
    sent: ['New box "Cache"', 'New connection: «API» → «Cache»'],
    renamed: {
      to: { op: 'add-node', id: 'cache', label: 'Store' },
      drawn: ['arrow api->cache new -', 'box cache new Store -'],
      sent: ['New box "Store" [id cache]', 'New connection: «API» → «Store» [cache]'],
    },
  },
  'a new arrow': {
    leave: [{ op: 'add-edge', from: 'db', to: 'api', label: 'reads' }],
    pinned: { kind: 'edge', edge: 'new:db->api' },
    drawn: ['arrow db->api new reads'],
    sent: ['New connection: «Postgres» [db] → «API», labelled "reads"'],
    renamed: {
      to: { op: 'add-edge', from: 'db', to: 'api', label: 'feeds' },
      drawn: ['arrow db->api new feeds'],
      sent: ['New connection: «Postgres» [db] → «API», labelled "feeds"'],
    },
  },
  'a box taken out': {
    leave: [{ op: 'remove', node: 'db' }],
    drawn: ['box db removed Postgres data'],
    sent: ['Remove box «Postgres» [db]'],
  },
  'an arrow taken out': {
    leave: [{ op: 'remove', edge: 'e1' }],
    drawn: ['arrow api->db removed writes'],
    sent: ['Remove connection «API» → «Postgres» [db] «writes» (id e1)'],
  },
  'a box renamed': {
    leave: [{ op: 'rename', node: 'api', to: 'Gateway' }],
    drawn: ['box api renamed Gateway back'],
    sent: ['Rename box «API» to "Gateway"'],
    renamed: {
      to: { op: 'rename', node: 'api', to: 'Front' },
      drawn: ['box api renamed Front back'],
      sent: ['Rename box «API» to "Front"'],
    },
  },
  'an arrow relabelled': {
    leave: [{ op: 'rename', edge: 'e1', to: 'saves' }],
    drawn: ['arrow api->db renamed saves'],
    sent: ['Relabel connection «API» → «Postgres» [db] «writes» (id e1) from «writes» to "saves"'],
    renamed: {
      to: { op: 'rename', edge: 'e1', to: 'stores' },
      drawn: ['arrow api->db renamed stores'],
      sent: [
        'Relabel connection «API» → «Postgres» [db] «writes» (id e1) from «writes» to "stores"',
      ],
    },
  },
  'a box moved to another zone': {
    leave: [{ op: 'move-zone', node: 'db', zone: 'back' }],
    drawn: ['box db moved Postgres back'],
    sent: ['Move box «Postgres» [db] from zone «Data» to zone «Backend» [back]'],
    renamed: {
      to: { op: 'move-zone', node: 'db' },
      drawn: ['box db moved Postgres -'],
      sent: ['Move box «Postgres» [db] out of zone «Data»'],
    },
  },
};

describe('a change asked for on a diagram', () => {
  let repo: TempRepo;
  let otea: Cli;
  let person: Cli;
  let id: string;

  const ok = async (cli: Cli, ...argv: string[]) => {
    const done = await cli(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };

  const on = <T>(run: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return run(project);
    } finally {
      project.db.close();
    }
  };

  const evidence = () =>
    on((project) => selectEvidence(project.db, id).findLast((e) => e.kind === 'diagram')?.id ?? 0);

  const leave = (proposal: Proposal | AnyPlace, text = '') =>
    on(
      (project) =>
        leaveNote(project, {
          id,
          text,
          anchor: {
            evidence: evidence(),
            place: 'op' in proposal ? { kind: 'proposal', ...proposal } : proposal,
          },
          actor: you,
          channel: 'ui',
        }).note,
    );

  const change = (note: number, proposal: Proposal) =>
    on((project) =>
      changeProposal(project, {
        id,
        note,
        place: { kind: 'proposal', ...proposal },
        actor: you,
        channel: 'ui',
      }),
    );

  const withdraw = (note: number) =>
    on((project) => withdrawNote(project, { id, note, actor: you, channel: 'ui' }));

  const thread = () => on((project) => notesView(project, id).notes);

  // What the page holds once it is loaded again: the item as the server sends it, its notes read as
  // the page reads them.
  const reloaded = (): ItemNote[] =>
    on((project) => {
      const item = showItem(project, id, HUMAN_IN_UI) as ReturnType<typeof showItem> & {
        board?: { thread?: ItemNote[] };
      };
      return threadOf(item.board, item.events);
    });

  const document = () => {
    const read = readDiagramDoc(JSON.stringify(file), 'orders.diagram.json');
    if (!read.ok) throw new Error(read.why);
    return read.doc;
  };

  // The notes as the review hands them to the canvas of one version of the file, by the page's own
  // rule: what is proposed on it, and the rest.
  const onCanvas = (version: number, notes = thread()) => {
    const all = notes.map((n) => noteFrom(n, () => undefined, n.review !== undefined));
    const item = { after: { id: version }, change: 'changed', round: 2 } as ReviewItem;
    return diagramNotes(all, {
      item,
      doc: document(),
      was: undefined,
      changes: [],
      held: all.map(() => false),
    });
  };

  // What the drawing of a version shows as the person's proposals.
  const shown = (of = evidence(), notes = thread()): string[] => {
    const proposals = onCanvas(of, notes).mine.map((m) => m.proposal);
    const { nodes, edges } = drawn(document(), undefined, [], proposals);
    const ids = new Set(nodes.map((n) => n.id));
    return [
      ...nodes
        .filter((n) => n.mine.length)
        .map((n) => `box ${n.id} ${n.mine.join('+')} ${n.label} ${n.zone ?? '-'}`),
      ...edges
        .filter((e) => e.mine.length)
        .map((e) => `arrow ${e.from}->${e.to} ${e.mine.join('+')} ${e.label ?? '-'}`),
      ...edges.filter((e) => !ids.has(e.from) || !ids.has(e.to)).map((e) => `loose ${e.id}`),
    ].sort();
  };

  // What the agent is sent: each proposal in the words its note reads as.
  const sent = () =>
    thread()
      .flatMap(({ anchor }) =>
        anchor?.place?.kind === 'proposal' ? [placeText(anchor.place)] : [],
      )
      .sort();

  const nextRound = async () => {
    on((project) =>
      sendBackWithNotes(project, {
        id,
        round: newestRound(project, requireItem(project.db, id)),
        notes: [],
        reason: 'again',
        verdicts: [],
        actor: you,
        channel: 'ui',
      }),
    );
    await ok(otea, 'claim', id);
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    person = cliAt(repo.dir);
    await ok(person, 'init', '--template', 'none');
    on((project) => {
      const record = createBoard(project, { name: 'Mapas', lang: 'en' });
      const definition = creatures();
      definition.name = 'Mapas';
      definition.parts.emap = { id: 'emap', name: 'Map', kind: 'diagram', hint: '', options: [] };
      const [first] = definition.steps;
      if (!first) throw new Error('no step');
      first.hand = [{ ref: 'emap', req: 'always', fresh: true }];
      first.instructions = { take: 'Draw it.', before: '', review: '' };
      definition.steps = [first];
      saveDraft(project, record.id, { definition, baseVersion: null });
      publishBoard(project, record.id, { moves: {}, by: you });
    });
    declareProfiles(repo.dir, 'quill');
    const fields = ['--title', 'Orders', '--field', 'Descripción=draw it', '--json'];
    id = JSON.parse(await ok(otea, 'create', '--collection', 'Mapas', ...fields)).id;
    await ok(otea, 'claim', id);
    repo.write('orders.diagram.json', JSON.stringify(file));
    await ok(otea, 'attach', id, 'orders.diagram.json');
    await ok(otea, 'handoff', id, '--note', 'drawn');
  });

  afterEach(() => repo.remove());

  describe.each(Object.entries(CASES))('%s', (_, each) => {
    const left = () => {
      const notes = each.leave.map((proposal) => leave(proposal));
      if (each.pinned) leave(each.pinned, 'keep it small');
      return notes[0] as number;
    };

    it('is sent as it is drawn, and reads the same after a reload', async () => {
      left();

      expect(shown()).toEqual(each.drawn);
      expect(sent()).toEqual([...each.sent].sort());
      expect(shown(evidence(), reloaded())).toEqual(each.drawn);
    });

    it.runIf(each.renamed)('is sent as renamed, under its number', async () => {
      const first = left();
      const { to, drawn: after, sent: lines } = each.renamed as NonNullable<Case['renamed']>;

      change(first, to);

      expect(shown()).toEqual(after);
      expect(shown(evidence(), reloaded())).toEqual(after);
      expect(sent()).toEqual([...lines].sort());
      expect(thread().map((n) => n.note)).toContain(first);
    });

    it('is neither drawn nor sent once withdrawn, with all that hung from it and no more', async () => {
      const first = left();
      const other = leave({ kind: 'node', node: 'cdn' }, 'keep this one');

      withdraw(first);

      expect(shown()).toEqual([]);
      expect(sent()).toEqual([]);
      expect(thread().map((n) => [n.note, n.text])).toEqual([[other, 'keep this one']]);
    });

    it('stays what was sent once an agent works on it, and is not drawn on the new round', async () => {
      const first = left();
      const was = evidence();
      await nextRound();

      expect(() => withdraw(first)).toThrow(/already went/);
      expect(() => change(first, each.renamed?.to ?? (each.leave[0] as Proposal))).toThrow(
        /already went/,
      );
      expect(shown(was)).toEqual(each.drawn);
      expect(sent()).toEqual([...each.sent].sort());
      const read = await ok(otea, 'show', id);
      for (const line of each.sent) expect(read).toContain(line);

      repo.write('orders.diagram.json', JSON.stringify({ ...file, title: 'Orders 2' }));
      await ok(otea, 'attach', id, 'orders.diagram.json');
      for (const { note } of thread()) await ok(otea, 'reply', id, 'done', '--note', `${note}`);
      await ok(otea, 'handoff', id, '--note', 'again');

      // The page reads the notes still, as what the round before asked: none is a proposal of this one.
      expect(evidence()).not.toBe(was);
      const later = onCanvas(evidence(), reloaded());
      expect(later.mine).toEqual([]);
      expect(later.notes.length).toBeGreaterThan(0);
      expect(later.notes.filter((n) => n.earlier === undefined)).toEqual([]);
      expect(shown(evidence(), reloaded())).toEqual([]);
    });
  });

  it('is refused while the item is not in the person’s review, where a note with words still goes', async () => {
    await nextRound();

    expect(() => leave({ op: 'remove', node: 'db' })).toThrow(/waiting for your review/);
    expect(thread()).toEqual([]);

    leave({ kind: 'node', node: 'db' }, 'back this up');
    expect(thread()).toHaveLength(1);
  });

  it('refuses a change that is not of the same thing', () => {
    const note = leave({ op: 'rename', node: 'api', to: 'Gateway' });

    for (const other of [
      { op: 'rename', node: 'db', to: 'Gateway' },
      { op: 'remove', node: 'api' },
    ] as Proposal[])
      expect(() => change(note, other)).toThrow(/same/);
    const words = leave({ kind: 'node', node: 'api' }, 'why?');
    expect(() => change(words, { op: 'remove', node: 'api' })).toThrow(/proposed change/);
  });
});
