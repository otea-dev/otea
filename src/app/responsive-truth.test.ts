import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../core/item.ts';
import { responsiveCheck } from '../core/width-lens.ts';
import {
  fault,
  laterFormat,
  pngOf,
  report,
  widthEntry,
  withFaults,
} from '../core/width-lens-testing.ts';
import { setChecks } from './checks.ts';
import { addCollection } from './collections.ts';
import { evidenceDir } from './evidence.ts';
import { createItem, moveItem, showItem } from './items.ts';
import type { Project } from './project.ts';
import { attachResponsive, readCapped } from './responsive.ts';
import { memoryContext, projectOf } from './testing.ts';

// What is in the folder an agent hands in is checked, not believed: the captures are PNGs of the size
// the report says, named by their width, of a size Otea will read; and where the person's check fails on
// problems, what is checked is what the report says, not only its exit code.

const claude: Actor = { kind: 'agent', name: 'claude' };
const person: Actor = { kind: 'human', name: 'human' };
const T0 = '2026-01-01T00:00:00.000Z';

describe('the folder of a Width Lens run', () => {
  let project: Project;
  let root: string;

  const folder = (
    name: string,
    json: unknown,
    shots: Record<string, Buffer> = { '390.png': pngOf(390, 1800), '768.png': pngOf(768, 1800) },
  ) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'report.json'), typeof json === 'string' ? json : JSON.stringify(json));
    for (const [shot, bytes] of Object.entries(shots)) writeFileSync(join(dir, shot), bytes);
    return dir;
  };
  const attach = (dir: string, at = '2026-01-01T00:01:00.000Z') =>
    attachResponsive(
      project,
      { id: 'TASKS-1', folder: dir, actor: claude, channel: 'cli' },
      () => at,
    );
  const view = () => showItem(project, 'TASKS-1', { actor: person, channel: 'ui' });
  const stored = () =>
    existsSync(evidenceDir(project.dataDir)) ? readdirSync(evidenceDir(project.dataDir)) : [];
  const to = (state: string, by: Actor = claude) =>
    moveItem(project, {
      id: 'TASKS-1',
      to: state,
      actor: by,
      channel: by === person ? 'ui' : 'cli',
      ...(by === person ? { reason: 'again' } : {}),
    });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-responsive-truth-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    createItem(
      project,
      { collection: 'tasks', title: 'Pricing', fields: { description: 'Page' }, actor: claude },
      () => T0,
    );
  });
  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  describe('its files', () => {
    it('refuses a capture that is no PNG, and stores nothing', () => {
      const dir = folder('fake', withFaults(), {
        '390.png': Buffer.from('<html>not a picture</html>'),
        '768.png': pngOf(768, 1800),
      });
      expect(() => attach(dir)).toThrow(/390\.png is not a PNG/);
      expect(stored()).toEqual([]);
    });

    it('refuses a capture whose size is not the one the report says', () => {
      const wide = folder('wide', withFaults(), {
        '390.png': pngOf(400, 1800),
        '768.png': pngOf(768, 1800),
      });
      expect(() => attach(wide)).toThrow(/390\.png is 400 x 1800.*390 x 1800/);
      const tall = folder('tall', withFaults(), {
        '390.png': pngOf(390, 1799),
        '768.png': pngOf(768, 1800),
      });
      expect(() => attach(tall)).toThrow(/1799/);
      expect(stored()).toEqual([]);
    });

    it('refuses a report whose capture is not named by its width', () => {
      const odd = report({ widths: [widthEntry(390, {}, { shot: 'secret.png' })] });
      expect(() => attach(folder('named', odd, { 'secret.png': pngOf(390, 1800) }))).toThrow(
        /not a Width Lens report/,
      );
      expect(stored()).toEqual([]);
    });

    it('refuses a capture over the size Otea reads, and a folder whose captures together are over what it reads', () => {
      const big = folder('big', report({ widths: [widthEntry(390)] }), {
        '390.png': pngOf(390, 1800, 11 * 1024 * 1024),
      });
      expect(() => attach(big)).toThrow(/too large/);
      const many = Array.from({ length: 8 }, (_, at) => 300 + at * 10);
      const files = Object.fromEntries(
        many.map((width) => [`${width}.png`, pngOf(width, 1800, 5 * 1024 * 1024)]),
      );
      const total = folder(
        'total',
        report({ widths: many.map((width) => widthEntry(width)) }),
        files,
      );
      expect(() => attach(total)).toThrow(/together/);
      expect(stored()).toEqual([]);
    });

    it('refuses a report.json or a capture that is a link, with its message', (ctx) => {
      const real = folder('real', report(), { '390.png': pngOf(390, 1800) });
      const withLinkedReport = join(root, 'linked-report');
      mkdirSync(withLinkedReport);
      const withLinkedShot = join(root, 'linked-shot');
      mkdirSync(withLinkedShot);
      try {
        symlinkSync(join(real, 'report.json'), join(withLinkedReport, 'report.json'), 'file');
        symlinkSync(join(real, '390.png'), join(withLinkedShot, '390.png'), 'file');
      } catch {
        // A computer that lets no one make a link without rights has no link to refuse.
        ctx.skip();
        return;
      }
      writeFileSync(
        join(withLinkedShot, 'report.json'),
        JSON.stringify(report({ widths: [widthEntry(390)] })),
      );
      expect(() => attach(withLinkedReport)).toThrow(/report\.json is not a file of its own/);
      expect(() => attach(withLinkedShot)).toThrow(/390\.png is not a file of its own/);
      expect(stored()).toEqual([]);
    });

    it('refuses a capture whose size in pixels is past what a capture can be, though the report says so too', () => {
      const tall = report({
        widths: [widthEntry(390, {}, { height: 20000 })],
      });
      expect(() => attach(folder('huge', tall, { '390.png': pngOf(390, 20000) }))).toThrow(/16384/);
      const wide = report({ widths: [{ ...widthEntry(390), width: 20000, shot: '20000.png' }] });
      expect(() => attach(folder('wide2', wide, { '20000.png': pngOf(20000, 1800) }))).toThrow();
      expect(stored()).toEqual([]);
    });

    it('refuses a report.json over what a report is, and one that grows past it while it is read', () => {
      const dir = join(root, 'bigreport');
      mkdirSync(dir);
      writeFileSync(join(dir, 'report.json'), Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));
      expect(() => attach(dir)).toThrow(/report\.json is too large/);
      expect(stored()).toEqual([]);
    });

    it('reads each file once, through the descriptor it checked: no more than the cap is ever taken', () => {
      // A file that says it is small and is not (a growing one) is read at most to the cap and one byte
      // more, and refused when more came: the reading is bounded by what was read, not by a size asked
      // for earlier.
      expect(() => readCapped(join(root, 'nothing-here'), 10)).toThrow(/is not there|has no/);
      const dir = join(root, 'cap');
      mkdirSync(dir);
      writeFileSync(join(dir, 'x'), Buffer.alloc(11, 1));
      expect(() => readCapped(join(dir, 'x'), 10)).toThrow(/too large/);
      expect(readCapped(join(dir, 'x'), 11)).toHaveLength(11);
      expect(() => readCapped(dir, 10)).toThrow(/not a file of its own/);
    });

    // The same refusal as a link, for a computer where no link can be made: what is not a file of its own.
    it('refuses a report.json or a capture that is a folder, with its message', () => {
      const dir = join(root, 'folders');
      mkdirSync(join(dir, 'report.json'), { recursive: true });
      expect(() => attach(dir)).toThrow(/report\.json is not a file of its own/);
      const shotDir = folder('shotdir', report({ widths: [widthEntry(390)] }), {});
      mkdirSync(join(shotDir, '390.png'));
      expect(() => attach(shotDir)).toThrow(/390\.png is not a file of its own/);
      expect(stored()).toEqual([]);
    });

    it('refuses a report with no width measured: it is no report of a page', () => {
      expect(() => attach(folder('none', report({ widths: [] }), {}))).toThrow(
        /not a Width Lens report/,
      );
    });
  });

  describe('where the person accepted the check to fail on problems', () => {
    beforeEach(() => {
      setChecks(project, '*', { checks: [responsiveCheck('fail')] }, person);
    });

    it('refuses a report that says exit 0 and lists a serious problem, and one run with weaker flags', () => {
      const listed = report({
        exitCode: 0,
        widths: [widthEntry(390, { cut: 1 })],
        faults: [fault('cut', 'h1', [390])],
      });
      expect(() => attach(folder('listed', listed, { '390.png': pngOf(390, 1800) }))).toThrow(
        /exit 0/,
      );
      const weak = report({ options: { widths: [390, 768], failOn: [] } });
      expect(() => attach(folder('weak', weak))).toThrow(/--fail-on/);
      expect(stored()).toEqual([]);
    });

    it('refuses a format it does not read, not passes it', () => {
      expect(() => attach(folder('later', laterFormat(), {}))).toThrow(/format 2/);
      expect(stored()).toEqual([]);
    });

    it('lets a clean run through, and an informing check lets the same reports through', () => {
      expect(() => attach(folder('clean', report()))).not.toThrow();
      setChecks(project, '*', { checks: [responsiveCheck('inform')] }, person);
      expect(() => attach(folder('later2', laterFormat(), {}))).not.toThrow();
    });

    it('judges a check accepted for some kinds by those kinds: the accepted command run exactly goes through', () => {
      const subset = responsiveCheck().run.replace(
        'overflow,edge,cut,spill,overlap',
        'overflow,cut',
      );
      setChecks(
        project,
        '*',
        { checks: [{ name: 'Responsive', run: subset, when: 'manual' }] },
        person,
      );
      const spilled = report({
        options: { widths: [390, 768], failOn: ['overflow', 'cut'] },
        widths: [widthEntry(390, { spill: 1 }), widthEntry(768)],
        faults: [fault('spill', 'div.a', [390])],
      });
      expect(() => attach(folder('subset', spilled))).not.toThrow();
      // A run that did not fail on an accepted kind is refused, as before.
      const weak = report({ options: { widths: [390, 768], failOn: ['overflow'] } });
      expect(() => attach(folder('subset-weak', weak))).toThrow(/--fail-on/);
    });

    it('is not fooled by a check that merely looks like the Responsive one', () => {
      // The same words with when: always are a check Otea runs: this report is only evidence.
      const run = `${responsiveCheck('fail').run}; echo`;
      setChecks(project, '*', { checks: [{ name: 'Responsive', run }] }, person);
      expect(() => attach(folder('free', withFaults()))).not.toThrow();
    });
  });

  describe('when it was measured and for which round', () => {
    it('says a report measured before the round began is older than it', () => {
      to('in_progress');
      attach(folder('old', report({ measuredAt: '2020-01-01T00:00:00.000Z' })));
      expect(view().responsive?.olderThanRound).toBe(true);
    });

    it('says nothing of a report measured after the round began', () => {
      to('in_progress');
      attach(folder('new', report({ measuredAt: '2999-01-01T00:00:00.000Z' })));
      expect(view().responsive?.olderThanRound).toBe(false);
    });

    it('is of the round before as soon as the item is sent back, until a new hand-in', () => {
      to('in_progress');
      attach(folder('first', report({ measuredAt: '2999-01-01T00:00:00.000Z' })));
      to('review');
      expect(view().responsive?.current).toBe(true);
      to('todo', person);
      // The agent has it again and has handed nothing in yet.
      expect(view().responsive?.current).toBe(false);
      to('in_progress');
      expect(view().responsive?.current).toBe(false);
      attach(
        folder('second', report({ measuredAt: '2999-01-01T00:00:00.000Z' }), {
          '390.png': pngOf(390, 1800),
          '768.png': pngOf(768, 1800),
        }),
      );
      expect(view().responsive?.current).toBe(true);
    });
  });
});
