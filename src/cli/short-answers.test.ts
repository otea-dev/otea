import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { checksNotesText } from '../app/checks-notes.ts';
import { approveItem, sendBackItem } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { pendingText } from '../app/pending.ts';
import { openProject } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  dropItemDirectly,
  seedOnce,
  type TempRepo,
} from './testing.ts';

// Otea's answers to agents say each thing once: what these leave out is printed elsewhere in the
// same answer, or says nothing the reader needs at that moment.
function board(dir: string): void {
  declareProfiles(dir, 'claude', 'quill', 'kiln');
  const def = creatures();
  def.parts.fplan = { id: 'fplan', name: 'Plan', kind: 'long', hint: '', options: [] };
  def.steps[0]?.hand.push(
    { ref: 'fdesc', req: 'always', fresh: false },
    { ref: 'fplan', req: 'no', fresh: false },
  );
  const project = openProject(dir);
  try {
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: def, baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'fede' } });
  } finally {
    project.db.close();
  }
}

describe('short answers', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (seed, dir) => {
    board(dir);
    await seed(
      'create',
      '--collection',
      'Criaturas',
      '--title',
      'Tortuga',
      '--field',
      'fdesc=Lenta y con caparazón de musgo',
    );
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });

  afterEach(() => repo.remove());

  const json = async (...argv: string[]) => JSON.parse((await otea(...argv, '--json')).out);

  const art = () => {
    const path = join(repo.dir, 'art.png');
    writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return path;
  };

  const note = (text: string) => {
    const project = openProject(repo.dir);
    try {
      leaveNote(project, {
        id: 'CRI-1',
        text,
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }
  };

  // The person's decision on a handoff, as the desk makes it.
  const decide = (
    move: typeof approveItem | typeof sendBackItem,
    how: { way?: string; reason?: string },
  ) => {
    const project = openProject(repo.dir);
    try {
      move(project, {
        id: 'CRI-1',
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
        ...how,
      });
    } finally {
      project.db.close();
    }
  };

  // Quill did Concepto and the person approved it: CRI-1 stands in Animar.
  const toAnimate = async () => {
    await otea('update', 'CRI-1', '--field', 'Plan=Tres poses', '--as', 'quill');
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    await otea('handoff', 'CRI-1', '--as', 'quill');
    decide(approveItem, { way: 'Animar' });
  };

  it('gives the fields once in show, each with the step that filled it, and keeps the files', async () => {
    await toAnimate();

    const { out } = await otea('show', 'CRI-1', '--as', 'kiln');

    expect(out.match(/Lenta y con caparazón de musgo/g)).toHaveLength(1);
    expect(out).toContain('\nPlan (from Concepto): Tres poses\n');
    expect(out).toContain('\n  Starts with\n    Arte conceptual (from Concepto): 1 file\n');
    // next has no field list below it: it keeps them.
    const next = await otea('next', '--as', 'kiln');
    expect(next.out).toContain('Plan (from Concepto): Tres poses');
    expect(next.out).toContain('Descripción: Lenta');
    expect((await otea('show', 'CRI-1', '--as', 'kiln', '--json')).out).toContain(
      'Plan (from Concepto): Tres poses',
    );
  });

  it('writes the date once a day in show and drops only what another line says', async () => {
    await otea('claim', 'CRI-1', '--as', 'quill');
    await otea('release', 'CRI-1', '--as', 'quill');
    await otea('claim', 'CRI-1', '--as', 'quill');
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    await otea('handoff', 'CRI-1', '--as', 'quill');
    decide(sendBackItem, { reason: 'Más barro en las patas\ny en la cola' });
    await otea('claim', 'CRI-1', '--as', 'kiln');

    const { out } = await otea('show', 'CRI-1', '--as', 'kiln');
    const events = out.slice(out.indexOf('\nEvents:\n'));

    expect(events).toMatch(/\n {2}\d{4}-\d\d-\d\d UTC\n {2}\d\d:\d\d {2}agent:claude +created/);
    expect(events.match(/\d{4}-\d\d-\d\d UTC$/gm)).toHaveLength(1);
    // The reason is above, in Next:, whole; the send-back itself stays, with who and where.
    expect(out.match(/Más barro en las patas/g)).toHaveLength(1);
    expect(events).toMatch(/human:fede +transitioned +.* -> Concepto \(sent back: above\)/);
    // The handoff's release says nothing the move does not; one its holder chose stays.
    expect(events).not.toContain('(handed off)');
    expect(events).toContain('quill (released)');
    // Only the latest claim.
    expect(events.match(/ claimed /g)).toHaveLength(1);
    expect(events).toContain('kiln until ');
    // The log keeps all of it.
    const log = (await otea('events')).out;
    expect(log).toContain('(handed off)');
    expect(log).toContain('(Más barro en las patas');
  });

  it('names the empty parts of the evidence on one line', async () => {
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');

    const { out } = await otea('show', 'CRI-1', '--as', 'quill');

    expect(out).toMatch(/\n {2}Arte conceptual \([^)]*\)\n {4}#1 /);
    expect(out).toContain('\n  Nothing yet: Animación, Cambios de código, Barro\n');
  });

  it('keeps the small lines of next and show short', async () => {
    const { out } = await otea('next', '--as', 'quill');
    // The profile in one short line.
    expect(out).toMatch(
      /\nProfile: claude-opus-5-5 · high \(changed\? otea profile --model <id> --effort <level> --as quill\)\n/,
    );

    // A part still to hand in says what goes there; a met one does not.
    expect(out).toContain('what goes here: 3 vistas');
    expect(out).toContain('✓ Descripción: required\n');
    expect(out).not.toContain('what goes here: cómo es');
    await otea('claim', 'CRI-1', '--as', 'quill');
    await otea('update', 'CRI-1', '--field', 'Plan=Tres poses', '--as', 'quill');
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    await otea('handoff', 'CRI-1', '--as', 'quill');
    decide(approveItem, { way: 'Animar' });
    const animate = (await otea('next', '--as', 'kiln')).out;
    expect(animate).toContain('what goes here: un bucle');

    // Who created it is the first event's to say.
    const shown = (await otea('show', 'CRI-1', '--as', 'kiln')).out;
    expect(shown).not.toContain('created by ');
    expect(shown).toMatch(/agent:claude +created/);
  });

  it('counts the closed items in a list an agent reads, and lists them when asked', async () => {
    await otea('create', '--collection', 'Criaturas', '--title', 'Rana', '--field', 'fdesc=Verde');
    dropItemDirectly(repo.dir, 'CRI-2');

    const { out } = await otea('list', '--as', 'quill');
    expect(out).toContain('CRI-1');
    expect(out).not.toContain('Rana');
    expect(out).toContain('\n1 closed (Dropped 1): otea list --state Dropped\n');
    expect((await otea('list', '--state', 'Dropped')).out).toContain('Rana');
    expect(await json('list')).toHaveLength(2);
    // A person at a terminal reads them all.
    const terminal = cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, true);
    expect((await terminal('list')).out).toContain('Rana');
  });

  it('pads list columns only for a person at a terminal', async () => {
    await otea('create', '--collection', 'Criaturas', '--title', 'Rana', '--field', 'fdesc=Verde');
    await otea('claim', 'CRI-1', '--as', 'quill');

    const { out } = await otea('list', '--as', 'quill');
    expect(out).toContain('CRI-2  Concepto  agent  Rana\n');
    expect(out).toMatch(/^CRI-1 {2}Concepto {2}agent {2}Tortuga {2}held by quill until /);
    // Over a terminal the titles line up.
    const terminal = cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, true);
    expect((await terminal('list')).out).toMatch(/^CRI-2 {2}Concepto {2}agent {2}Rana *$/m);
    const [first = '', second = ''] = (await terminal('list')).out.split('\n');
    expect(second.indexOf('Rana')).toBe(first.indexOf('Tortuga'));
  });

  it('gives the assistant alone, in pending, how to pass news on', async () => {
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    await otea('handoff', 'CRI-1', '--as', 'quill');
    const news = 'News they have not read goes as a notice';

    expect((await otea('pending', '--as', 'quill')).out).not.toContain(news);
    const role = await otea(
      ...['profile', '--role', 'assistant', '--model', 'claude-opus-5-5', '--effort', 'high'],
      ...['--harness', 'claude-code', '--as', 'sol'],
    );
    expect(role.err).toBe('');
    expect((await otea('pending', '--as', 'sol')).out).toContain(news);
  });

  it('says once, in pending, that Otea ran no check, for every review with that reason', () => {
    const review = (ref: string, why: 'none' | 'unchecked') => ({
      kind: 'review' as const,
      ref,
      title: ref,
      since: null,
      checks: checksNotesText(ref, { none: { why } }),
    });
    const entries = [
      review('CAM-6', 'none'),
      review('CAM-7', 'none'),
      review('CAM-8', 'unchecked'),
    ];

    const out = pendingText({ count: 3, entries, blocks: [], queues: [], assistant: null });

    expect(out).toContain(
      '\nOtea ran no check on the commits of CAM-6, CAM-7 under review. No checks are set for this project: Otea ran nothing.\n',
    );
    expect(out).toContain(
      '\nOtea ran no check on the commit of CAM-8 under review. Checks are set',
    );
    expect(out.match(/Otea ran no check/g)).toHaveLength(2);
  });

  it('says to wait only when there is nothing in hand', async () => {
    const wait = 'otea wait --turn agent --unclaimed';

    const taken = await otea('next', '--claim', '--as', 'quill');
    expect(taken.out).toContain('CRI-1');
    expect(taken.out).not.toContain(wait);

    note('Más pequeña');
    const replied = await otea('reply', 'CRI-1', '--note', '1', 'Hecho', '--as', 'quill');
    expect(replied.code).toBe(0);
    expect(replied.out).not.toContain(wait);

    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    expect((await otea('handoff', 'CRI-1', '--as', 'quill')).out).toContain(wait);
    expect((await otea('next', '--as', 'quill')).out).toContain(wait);
  });
});
