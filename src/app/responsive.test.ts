import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../core/item.ts';
import { responsiveCheck } from '../core/width-lens.ts';
import {
  exitTwo,
  fault,
  laterFormat,
  pngOf,
  report,
  truncated,
  widthEntry,
  withFaults,
} from '../core/width-lens-testing.ts';
import { selectEvents } from '../store/queries.ts';
import { setChecks } from './checks.ts';
import { addCollection } from './collections.ts';
import { detachEvidence, evidenceDir } from './evidence.ts';
import { handInOf } from './hand-in.ts';
import { createItem, moveItem, showItem } from './items.ts';
import type { Project } from './project.ts';
import { attachResponsive } from './responsive.ts';
import { memoryContext, projectOf } from './testing.ts';

// What a Width Lens report says reaches the person as the tool wrote it (src/app/responsive.ts): the
// report and the captures are kept as files of the item, the summary as one event, and the page reads
// both: nothing the agent says of the report is read, only the report.

const claude: Actor = { kind: 'agent', name: 'claude' };
const person: Actor = { kind: 'human', name: 'human' };
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:01:00.000Z';
const at = (time: string) => () => time;
describe('attachResponsive', () => {
  let project: Project;
  let root: string;

  // A folder as `width-lens check --shots <folder>` writes it.
  const folder = (name: string, json: unknown, shots: string[] = ['390.png', '768.png']) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'report.json'), typeof json === 'string' ? json : JSON.stringify(json));
    for (const shot of shots)
      writeFileSync(join(dir, shot), pngOf(Number.parseInt(shot, 10), 1800));
    return dir;
  };
  const attach = (dir: string, extra: { at?: string } = {}) =>
    attachResponsive(
      project,
      { id: 'TASKS-1', folder: dir, actor: claude, channel: 'cli' },
      at(extra.at ?? T1),
    );
  const view = () => showItem(project, 'TASKS-1', { actor: person, channel: 'ui' });
  const stored = () =>
    existsSync(evidenceDir(project.dataDir)) ? readdirSync(evidenceDir(project.dataDir)) : [];
  const reported = () =>
    selectEvents(project.db, 'TASKS-1').filter(({ type }) => type === 'responsive_reported');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-responsive-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    createItem(
      project,
      { collection: 'tasks', title: 'Pricing', fields: { description: 'Page' }, actor: claude },
      at(T0),
    );
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('keeps the report and each capture as files of the item, and the summary as one event the page reads', () => {
    const done = attach(folder('one', withFaults()));
    expect(done.shots.map(({ width }) => width)).toEqual([390, 768]);
    expect(stored()).toHaveLength(3);
    const { responsive } = view();
    expect(responsive?.reading.kind).toBe('ok');
    expect(responsive?.shots.map(({ width, evidence }) => [width, evidence.filename])).toEqual([
      [390, 'width-lens-390.png'],
      [768, 'width-lens-768.png'],
    ]);
    expect(responsive?.report.filename).toBe('width-lens-report.json');
    expect(responsive?.current).toBe(true);
    // Its files are the card's: the item's own list of files does not hold them.
    expect(view().evidence).toEqual([]);
  });

  it('adds nothing when the same folder is handed in again in the same round', () => {
    const dir = folder('one', withFaults());
    attach(dir);
    const again = attach(dir);
    expect(again.duplicate).toBe(true);
    expect(stored()).toHaveLength(3);
    expect(reported()).toHaveLength(1);
  });

  it('refuses what is not a report, and stores nothing', () => {
    expect(() => attach(folder('bad', 'not json'))).toThrow(/not JSON/);
    expect(() => attach(folder('other', { tool: 'other', format: 1 }))).toThrow(
      /not a Width Lens report/,
    );
    expect(stored()).toEqual([]);
    expect(reported()).toEqual([]);
  });

  it('refuses a folder with no report, naming the folder, and one whose report names a capture that is not there', () => {
    const empty = join(root, 'empty');
    mkdirSync(empty);
    expect(() => attach(empty)).toThrow(/report\.json/);
    expect(() => attach(folder('gone', withFaults(), ['390.png']))).toThrow(/768\.png/);
    expect(stored()).toEqual([]);
  });

  it('says a format it does not know, keeps the report as a file and invents no summary', () => {
    attach(folder('later', laterFormat(), []));
    const { responsive } = view();
    expect(responsive?.reading).toEqual({ kind: 'unknown-format', format: '2' });
    expect(responsive?.shots).toEqual([]);
  });

  it('keeps a report that could not measure and one with no faults as they are: neither is a failure of the change', () => {
    attach(folder('two', exitTwo('no-browser'), []));
    const two = view().responsive?.reading;
    expect(two?.kind === 'ok' && two.summary.exitCode).toBe(2);
    expect(two?.kind === 'ok' && two.summary.error?.code).toBe('no-browser');
  });

  it('keeps a page that was too big for the detector as truncated, though it exits 0', () => {
    attach(folder('big', truncated()));
    const reading = view().responsive?.reading;
    expect(reading?.kind === 'ok' && reading.summary.truncated).toBe(true);
  });

  it('keeps a capture of a width that has none (a page too tall) out of the shots', () => {
    const tall = report({
      widths: [widthEntry(390, {}, { shot: null, shotNote: 'the page is too tall' })],
    });
    attach(folder('tall', tall, []));
    expect(view().responsive?.shots).toEqual([]);
  });

  describe('where the person accepted the check', () => {
    beforeEach(() => {
      setChecks(project, '*', { checks: [responsiveCheck('fail')] }, person);
    });

    it('refuses a report with faults, as any accepted check that fails, and a report that could not measure is no refusal', () => {
      expect(() => attach(folder('faults', withFaults()))).toThrow(/Width Lens found/);
      expect(stored()).toEqual([]);
      expect(() => attach(folder('two', exitTwo(), []))).not.toThrow();
    });

    it('holds a report with no faults, and says the mode it was held to', () => {
      attach(folder('clean', report()));
      expect(view().responsive?.mode).toBe('fail');
    });

    it('only informs when the person chose so: the faults are kept and shown, and nothing is refused', () => {
      setChecks(project, '*', { checks: [responsiveCheck('inform')] }, person);
      attach(folder('faults', withFaults()));
      expect(view().responsive?.mode).toBe('inform');
    });
  });

  it('is never refused where the person accepted nothing: it is a report, not a check', () => {
    attach(folder('faults', withFaults()));
    expect(view().responsive?.mode).toBeNull();
  });

  it('is of the round it was handed in: after a send-back it says it is of the round before until a new one comes', () => {
    const to = (state: string, by: Actor = claude) =>
      moveItem(project, {
        id: 'TASKS-1',
        to: state,
        actor: by,
        channel: by === person ? 'ui' : 'cli',
        ...(by === person ? { reason: 'again' } : {}),
      });
    to('in_progress');
    attach(folder('first', withFaults()), { at: T1 });
    to('review');
    expect(view().responsive?.current).toBe(true);
    // Sent back, worked on and handed in again with no report: the card is of the round before.
    to('todo', person);
    to('in_progress');
    to('review');
    expect(view().responsive?.current).toBe(false);
    to('todo', person);
    to('in_progress');
    attach(folder('second', report()), { at: '2026-01-01T00:09:00.000Z' });
    to('review');
    expect(view().responsive?.current).toBe(true);
  });

  it('keeps the card’s files out of the round the person reviews, so nothing waits unseen forever', () => {
    const to = (state: string) =>
      moveItem(project, { id: 'TASKS-1', to: state, actor: claude, channel: 'cli' });
    to('in_progress');
    attach(folder('one', withFaults()));
    to('review');
    const hand = handInOf(project, 'TASKS-1');
    // The review draws the item's files, which do not hold the card's: none of them is counted.
    expect(hand.items).toEqual([]);
    expect(hand.progress).toMatchObject({ total: 0, unseen: 0 });
  });

  it('stops showing a report whose files were taken back', () => {
    const done = attach(folder('one', withFaults()));
    for (const { evidence } of done.shots)
      detachEvidence(project, {
        id: 'TASKS-1',
        evidence: evidence.id,
        actor: claude,
        channel: 'cli',
      });
    detachEvidence(project, {
      id: 'TASKS-1',
      evidence: done.report.id,
      actor: claude,
      channel: 'cli',
    });
    expect(view().responsive).toBeUndefined();
  });

  it('keeps the words of a hostile page as they are in the summary, never interpreted', () => {
    const dir = folder(
      'hostile',
      report({
        exitCode: 1,
        widths: [widthEntry(390, { cut: 1 })],
        faults: [fault('cut', '<script>alert(1)</script>', [390])],
      }),
      ['390.png'],
    );
    attach(dir);
    const reading = view().responsive?.reading;
    expect(reading?.kind === 'ok' && reading.summary.faults[0]?.label).toBe(
      '<script>alert(1)</script>',
    );
    const sha = createHash('sha256').update(pngOf(390, 1800)).digest('hex');
    expect(stored()).toContain(sha);
  });
});
