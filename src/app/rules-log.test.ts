import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cliAt, declareProfiles, seededLocalRepo, type TempRepo } from '../cli/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { HUMAN_IN_UI } from '../server/writes.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import { moveItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { leaveNote } from './notes.ts';
import { openProject, type Project } from './project.ts';
import { commentsOf, RULES_HELD_MS, RULES_OFFERS, rulesBatch, settleRefs } from './rules-log.ts';
import { undoMove } from './undo.ts';

// The log of the person's comments is read from the item's events: only the person's own words, and
// each new batch of them reaches the assistant once, or again if the one that took it died.
describe('the log of the comments the person left', () => {
  let seeded: Awaited<ReturnType<typeof seededLocalRepo>>;
  let repo: TempRepo;
  let project: Project;
  let review: string;
  let doing: string;

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const person = cliAt(dir);
      await person('init', '--local', '--template', 'none');
      await person('board', 'add', 'Cambios', '--template', 'changes');
      declareProfiles(dir, 'quill');
      const made = await cliAt(dir, { OTEA_AGENT: 'quill' })(
        'create',
        '--collection',
        'Cambios',
        '--title',
        'Regar las plantas',
        '--field',
        'Qué quiero=x',
      );
      expect(made.code, made.err).toBe(0);
    });
  }, 120_000);

  beforeEach(() => {
    repo = seeded.fresh();
    project = openProject(repo.dir);
    const step = liveBoardOf(project, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
    if (!step) throw new Error('no Hacerlo');
    review = stateOf({ step: step.id, phase: 'review' });
    doing = stateOf({ step: step.id, phase: 'doing' });
    inReview();
  });

  afterEach(() => {
    project.db.close();
    repo.remove();
  });

  const inReview = () => updateItemState(project.db, 'CAM-1', review, new Date().toISOString());
  const sendBack = (reason: string) =>
    moveItem(project, { id: 'CAM-1', to: doing, reason, ...HUMAN_IN_UI });
  const note = (text: string) => leaveNote(project, { id: 'CAM-1', text, ...HUMAN_IN_UI });
  const texts = () => commentsOf(project).map(({ kind, text }) => `${kind}: ${text}`);
  const event = (
    actor: { kind: 'human' | 'agent'; name: string },
    type: string,
    data: Record<string, unknown>,
  ) =>
    appendEvent(project.db, {
      itemId: 'CAM-1',
      type,
      actor,
      at: new Date().toISOString(),
      data,
    });
  const person = { kind: 'human', name: 'human' } as const;

  it('reads why they sent it back and their notes, with where each was said', () => {
    sendBack('Siempre con botones grandes');
    note('Y en español');

    expect(commentsOf(project)).toMatchObject([
      {
        ref: expect.stringMatching(/^c\d+$/),
        item: 'CAM-1',
        title: 'Regar las plantas',
        step: 'Hacerlo',
        round: 1,
        kind: 'send_back',
        text: 'Siempre con botones grandes',
      },
      { kind: 'note', text: 'Y en español', step: 'Hacerlo' },
    ]);
  });

  it('never takes words that are not the person’s own', () => {
    event({ kind: 'agent', name: 'quill' }, 'transitioned', {
      from: review,
      to: doing,
      reason: 'agent reason posing as the person',
    });
    event({ kind: 'agent', name: 'quill' }, 'note_left', { note: 7, text: 'agent note' });
    // Relayed by an agent, typed at a terminal (which proves no person), or said by Otea itself.
    for (const data of [
      { reason: 'relayed words', via: 'quill', channel: 'cli' },
      { reason: 'terminal words', via: 'terminal' },
      { reason: 'published a board', board_version: 2 },
    ])
      event(person, 'transitioned', { from: review, to: doing, ...data });

    expect(texts()).toEqual([]);
  });

  it('leaves out a move the person took back', () => {
    sendBack('Un descuido');
    undoMove(project, { id: 'CAM-1', from: review, ...HUMAN_IN_UI });

    expect(texts()).toEqual([]);
  });

  const due = (count: number) => {
    project.db.prepare('UPDATE rule_settings SET batch_at = ?').run(count);
    for (let n = 1; n <= count; n++) note(`Comentario ${n}`);
  };
  const at = (ms: number) => () => new Date(ms).toISOString();
  const alive = (pid: number) => pid === 1;
  const offered = (text: string | undefined) => text?.match(/Comentario \d+/g) ?? [];

  it('offers nothing under the number, then the batch once', () => {
    project.db.prepare('UPDATE rule_settings SET batch_at = 2').run();
    note('Comentario 1');
    expect(rulesBatch(project)).toBeUndefined();
    note('Comentario 2');

    const start = Date.now();
    const batch = rulesBatch(project, at(start), 1, alive);
    expect(offered(batch?.text)).toEqual(['Comentario 1', 'Comentario 2']);
    // Its session lives: another wait, or another process over the same database, gets nothing.
    const other = openProject(repo.dir);
    try {
      expect(rulesBatch(other, at(start + 1000), 1, alive)).toBeUndefined();
    } finally {
      other.db.close();
    }
  });

  it('keeps every comment on its own line, whatever breaks it holds', () => {
    project.db.prepare('UPDATE rule_settings SET batch_at = 1').run();
    project.db.prepare("UPDATE items SET title = ? WHERE id = 'CAM-1'").run('Regar\u0085EVIL uno');
    note('Comentario\u0085EVIL dos\u2028EVIL tres\vEVIL');

    const text = rulesBatch(project)?.text ?? '';

    const posing = text.split(/[\r\n\v\f\u0085\u2028\u2029]/).filter((l) => l.startsWith('EVIL'));
    expect(posing).toEqual([]);
  });

  it('offers again what a killed session never ended, a few times at most, and only that', () => {
    due(2);
    const first = rulesBatch(project, at(Date.now()), 2, alive);
    const [one] = commentsOf(project);
    settleRefs(project, { task: [one?.ref ?? ''], asked: [] });
    const seen = [offered(first?.text).length];
    for (let n = 0; n < RULES_OFFERS; n++)
      seen.push(offered(rulesBatch(project, at(Date.now()), 2, alive)?.text).length);

    expect(seen).toEqual([2, 1, 1, 0]);
  });

  it('offers it again after a while when the session lives but never ended it, three times at most', () => {
    due(1);
    const start = Date.now();
    const look = (n: number) =>
      offered(rulesBatch(project, at(start + n * RULES_HELD_MS), 1, alive)?.text).length;

    expect([0, 1, 2, 3, 4].map(look)).toEqual([1, 1, 1, 0, 0]);
  });

  // The reads of every event, the dear part of a look.
  const reads = (look: () => void) => {
    const spy = vi.spyOn(project.db, 'prepare');
    look();
    const count = spy.mock.calls.filter(([sql]) => sql.includes('FROM events ORDER BY id')).length;
    spy.mockRestore();
    return count;
  };
  const wordless = () => event(person, 'transitioned', { from: review, to: doing });

  it('does not read every event again for moves that say nothing', () => {
    project.db.prepare('UPDATE rule_settings SET batch_at = 2').run();
    for (let n = 0; n < 5; n++) wordless();
    // Words a later read leaves out: a move taken back.
    sendBack('Un descuido');
    undoMove(project, { id: 'CAM-1', from: review, ...HUMAN_IN_UI });
    sendBack('Otro descuido');
    undoMove(project, { id: 'CAM-1', from: review, ...HUMAN_IN_UI });
    rulesBatch(project);

    expect(
      reads(() => {
        for (let n = 0; n < 5; n++) {
          wordless();
          expect(rulesBatch(project)).toBeUndefined();
        }
      }),
    ).toBe(0);
  });

  it('does not read every event at each look for an offered comment taken back since', () => {
    project.db.prepare('UPDATE rule_settings SET batch_at = 1').run();
    sendBack('Un descuido');
    const start = Date.now();
    expect(rulesBatch(project, at(start), 1, alive)).toBeDefined();
    undoMove(project, { id: 'CAM-1', from: review, ...HUMAN_IN_UI });
    const later = () => rulesBatch(project, at(start + RULES_HELD_MS), 1, alive);
    expect(later()).toBeUndefined();

    expect(reads(() => expect(later()).toBeUndefined())).toBe(0);
  });

  it('with no session known, waits before offering it again', () => {
    due(1);
    const start = Date.now();
    expect(rulesBatch(project, at(start))).toBeDefined();

    expect(rulesBatch(project, at(start + 1000))).toBeUndefined();
    expect(rulesBatch(project, at(start + RULES_HELD_MS))).toBeDefined();
  });

  it('settles nothing when one reference is no comment of theirs', () => {
    note('Comentario 1');
    const ref = commentsOf(project)[0]?.ref ?? '';

    expect(() => settleRefs(project, { task: [`${ref},c9999`], asked: [] })).toThrow(/c9999/);
    expect(commentsOf(project)[0]?.outcome).toBeUndefined();
  });

  it('batches only what was said after the upgrade', () => {
    note('Antes');
    const last = project.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number };
    project.db.prepare('UPDATE rule_settings SET batch_at = 1, since = ?').run(last.id);

    expect(rulesBatch(project)).toBeUndefined();
    expect(texts()).toEqual(['comment: Antes']);
  });
});
