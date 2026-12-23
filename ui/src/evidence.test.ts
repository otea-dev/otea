import { describe, expect, it } from 'vitest';
import {
  blindPartsOf,
  byCase,
  byViewport,
  comparePair,
  diffOrigin,
  emptyText,
  evidenceOf,
  isEvidenceModule,
  latestFirst,
  leftovers,
  logView,
  moduleTitle,
  nudgeSplit,
  pairIn,
  parseDiff,
  sideWord,
  splitAt,
  stepIndex,
  viewportOf,
} from './evidence.ts';
import type { Evidence, LayoutEntry, TypeView } from './types.ts';

let next = 0;
function evidence(filename: string, more: Partial<Evidence> = {}): Evidence {
  next += 1;
  return {
    id: next,
    itemId: 'BUGS-1',
    role: 'single',
    module: null,
    kind: 'image',
    filename,
    contentType: 'image/png',
    size: 10,
    sha256: 'abc',
    caption: null,
    createdAt: 't',
    actor: { kind: 'agent', name: 'claude' },
    channel: 'cli',
    ...more,
  };
}

const compare: LayoutEntry = { module: 'images', id: 'shots', variant: 'compare' };
const log: LayoutEntry = { module: 'log', id: 'log', required: true };
const onPhone: LayoutEntry = { module: 'diff', id: 'patch' };

const bug: TypeView = {
  name: 'bug',
  label: 'Bug',
  initial: 'open',
  states: [],
  fields: [],
  layout: {
    header: [],
    evidence: [compare],
    body: [],
    side: [log],
    row: [],
    phone: [onPhone],
    intake: [],
  },
};

describe('evidence by module', () => {
  const before = evidence('before.png', { module: 'shots', role: 'before' });
  const run = evidence('run.log', { module: 'log', kind: 'log' });
  const patch = evidence('fix.diff', { module: 'patch', kind: 'diff' });
  const loose = evidence('notes.zip', { kind: 'file' });
  const all = [before, run, patch, loose];

  it('gives a module the evidence the server placed in it', () => {
    expect(evidenceOf(all, compare)).toEqual([before]);
    expect(evidenceOf(all, log)).toEqual([run]);
  });

  it('leaves out of the modules what none draws: no module, or one the detail does not draw', () => {
    expect(leftovers(bug, all)).toEqual([patch, loose]);
  });

  it('leaves everything to the plain list for a type without modules, or an unknown type', () => {
    expect(leftovers({ ...bug, layout: { ...bug.layout, evidence: [], side: [] } }, all)).toEqual(
      all,
    );
    expect(leftovers(undefined, all)).toEqual(all);
  });

  // P5-R3-9: a board's «Documentos» (a file part) had no section on the item's page; its files
  // showed only in the reader and the CLI.
  it('draws a files module where the layout places it, its files out of the plain list', () => {
    const docs: LayoutEntry = { module: 'files', id: 'edocs', label: 'Documentos' };
    const guide = evidence('guia.md', { module: 'edocs', kind: 'file' });
    const withDocs = { ...bug, layout: { ...bug.layout, body: [docs] } };

    expect(isEvidenceModule(docs)).toBe(true);
    expect(evidenceOf([guide, loose], docs)).toEqual([guide]);
    expect(leftovers(withDocs, [guide, loose])).toEqual([loose]);
  });

  it('orders a module newest first', () => {
    expect(latestFirst([before, run]).map(({ id }) => id)).toEqual([run.id, before.id]);
  });
});

describe('comparePair', () => {
  it('pairs the latest before with the latest after', () => {
    const b1 = evidence('b1.png', { role: 'before' });
    const a1 = evidence('a1.png', { role: 'after' });
    const b2 = evidence('b2.png', { role: 'before' });

    expect(comparePair([b1, a1, b2])).toEqual({ before: b2, after: a1 });
    expect(comparePair([b1])).toEqual({ before: b1, after: undefined });
  });
});

// H3 (field study 4, U7): «antes-1280.png» was laid over «despues-390.png», and the slider of a
// desktop shot against a phone shot judged nothing. A pair is two shots of one viewport.
describe('the viewport a screenshot was taken at', () => {
  it('reads it from the name: a size, a width, or a word', () => {
    const at = (name: string) => viewportOf(name);
    expect(at('antes-390.png')).toBe('phone');
    expect(at('despues_390x844.png')).toBe('phone');
    expect(at('after-1280.png')).toBe('desktop');
    expect(at('cam4-768-despues.png')).toBe('tablet');
    expect(at('movil-antes.png')).toBe('phone');
    expect(at('home-desktop.png')).toBe('desktop');
    expect(at('antes.png')).toBeNull();
    expect(at('captura-2026-11-27.png')).toBeNull();
  });
});

describe('pairing before and after by viewport', () => {
  const shots = {
    b1280: evidence('antes-1280.png', { role: 'before', module: 'shots' }),
    a1280: evidence('despues-1280.png', { role: 'after', module: 'shots' }),
    b390: evidence('antes-390.png', { role: 'before', module: 'shots' }),
    a390: evidence('despues-390.png', { role: 'after', module: 'shots' }),
  };

  it('pairs the shown shot with the other side of its own viewport, whatever came first', () => {
    const files = [shots.b1280, shots.b390, shots.a1280, shots.a390];
    expect(pairIn(files, shots.a390)).toEqual({ before: shots.b390, after: shots.a390 });
    expect(pairIn(files, shots.a1280)).toEqual({ before: shots.b1280, after: shots.a1280 });
    expect(pairIn(files, shots.b390)).toEqual({ before: shots.b390, after: shots.a390 });
  });

  it('offers no pair for a shot whose other side is of another viewport', () => {
    expect(pairIn([shots.b1280, shots.a390], shots.a390)).toBeNull();
  });

  it('still pairs shots whose names say nothing of a viewport', () => {
    const b = evidence('antes.png', { role: 'before', module: 'shots' });
    const a = evidence('despues.png', { role: 'after', module: 'shots' });
    expect(pairIn([b, a], a)).toEqual({ before: b, after: a });
  });

  it('compares the latest of each side within one viewport', () => {
    const files = [shots.b1280, shots.b390, shots.a1280, shots.a390];
    expect(comparePair(files)).toEqual({ before: shots.b390, after: shots.a390 });
    expect(comparePair([shots.b1280, shots.a390])).toEqual({
      before: undefined,
      after: shots.a390,
    });
  });

  it('groups a module’s shots by viewport, each group with both of its sides', () => {
    const lone = evidence('antes.png', { role: 'before', module: 'shots' });
    const groups = byViewport([shots.b1280, shots.b390, shots.a1280, shots.a390, lone]);
    expect(groups.map(({ key }) => key)).toEqual(['phone', 'desktop']);
    expect(groups[0]?.files.map(({ filename }) => filename)).toEqual([
      'antes-390.png',
      'despues-390.png',
    ]);
    // A shot with no viewport in its name joins the groups that lack its side.
    expect(byViewport([lone, shots.a390]).map(({ files }) => files.length)).toEqual([2]);
    // Nothing to tell apart: one group, the shots as they are.
    expect(byViewport([lone]).map(({ key }) => key)).toEqual([null]);
  });
});

// s-real D-fdfd69: with four cases in one part («al-abrir», «a100», «a101», «no-existe»), the
// reader paired every before with the newest after, so «antes-al-abrir» sat over the answer for a
// code that does not exist and one after was listed three times.
describe('pairing before and after by case', () => {
  const cases = ['al-abrir', 'a100', 'a101', 'no-existe'];
  const shots = cases.flatMap((name) => [
    evidence(`antes-${name}.png`, { role: 'before', module: 'shots' }),
    evidence(`despues-${name}.png`, { role: 'after', module: 'shots' }),
  ]);
  const of = (name: string) => shots.find(({ filename }) => filename === name) as Evidence;

  it('pairs each shot with the other side of its own case, never the newest of another', () => {
    for (const name of cases) {
      const before = of(`antes-${name}.png`);
      const after = of(`despues-${name}.png`);
      expect(pairIn(shots, before)).toEqual({ before, after });
      expect(pairIn(shots, after)).toEqual({ before, after });
    }
  });

  it('keeps the viewport apart inside a case', () => {
    const b = evidence('antes-a100-390.png', { role: 'before', module: 'shots' });
    const a = evidence('despues-a100-1280.png', { role: 'after', module: 'shots' });
    expect(pairIn([b, a], a)).toBeNull();
  });

  it('offers no pair for a shot whose case has no other side, among several cases', () => {
    const lone = evidence('antes-a102.png', { role: 'before', module: 'shots' });
    expect(pairIn([...shots, lone], lone)).toBeNull();
  });

  it('still pairs the one before and the one after of a part whatever their names', () => {
    const b = evidence('pantalla-actual.png', { role: 'before', module: 'shots' });
    const a = evidence('propuesta.png', { role: 'after', module: 'shots' });
    expect(pairIn([b, a], a)).toEqual({ before: b, after: a });
  });

  it('groups a viewport’s shots by case, each group with both of its sides', () => {
    const groups = byCase(shots);
    expect(groups.map(({ name }) => name)).toEqual(['al abrir', 'a100', 'a101', 'no existe']);
    expect(groups[3]?.files.map(({ filename }) => filename)).toEqual([
      'antes-no-existe.png',
      'despues-no-existe.png',
    ]);
    expect(byCase(shots.slice(0, 2))).toHaveLength(1);
  });
});

describe('the sides of a compare', () => {
  const blindType: TypeView = {
    ...bug,
    layout: { ...bug.layout, evidence: [compare, { ...compare, id: 'ab', blind: true }] },
  };

  it('names a blind compare A and B, never before and after (P5-4)', () => {
    const blind = blindPartsOf(blindType);
    expect([...blind]).toEqual(['ab']);
    const a = evidence('x.png', { module: 'ab', role: 'before' });
    const b = evidence('y.png', { module: 'ab', role: 'after' });
    const seen = evidence('z.png', { module: 'shots', role: 'before' });
    expect([sideWord(a, blind), sideWord(b, blind), sideWord(seen, blind)]).toEqual([
      'A',
      'B',
      'before',
    ]);
    expect(sideWord(evidence('w.png'), blind)).toBeNull();
  });
});

describe('module titles and empty states', () => {
  it('uses the label, else names the module by what it draws', () => {
    expect(moduleTitle({ ...compare, label: 'Repro' })).toBe('Repro');
    expect(moduleTitle(compare)).toBe('Before and after');
    expect(moduleTitle({ module: 'images', variant: 'gallery' })).toBe('Screenshots');
    expect(moduleTitle({ module: 'images' })).toBe('Screenshot');
    expect(moduleTitle({ module: 'recording' })).toBe('Recording');
    expect(moduleTitle(log)).toBe('Log');
  });

  it('says what the agent should attach', () => {
    expect(emptyText(compare)).toBe('No before/after yet');
    expect(emptyText({ module: 'images', variant: 'gallery' })).toBe('No screenshots yet');
    expect(emptyText({ module: 'diff' })).toBe('No diff yet');
    expect(emptyText({ module: 'recording' })).toBe('No recording yet');
    expect(moduleTitle({ module: 'files' })).toBe('Files');
    expect(emptyText({ module: 'files' })).toBe('No files yet');
  });
});

describe('stepIndex', () => {
  it('moves within the list and wraps around', () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe('parseDiff', () => {
  const GIT = [
    'diff --git a/src/save.ts b/src/save.ts',
    'index 1a2b3c4..5d6e7f8 100644',
    '--- a/src/save.ts',
    '+++ b/src/save.ts',
    '@@ -10,4 +10,5 @@ export function save() {',
    '   const slot = pick();',
    '-  write(slot);',
    '+  await write(slot);',
    '+  verify(slot);',
    '   return slot;',
    '\\ No newline at end of file',
    'diff --git a/README.md b/README.md',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/README.md',
    '@@ -0,0 +1 @@',
    '+# Save',
    '',
  ].join('\n');

  it('reads files, hunks and line numbers from a git diff', () => {
    const [save, readme] = parseDiff(GIT);

    expect(save).toMatchObject({ path: 'src/save.ts', additions: 2, deletions: 1 });
    expect(save?.meta).toEqual(['index 1a2b3c4..5d6e7f8 100644']);
    expect(save?.hunks[0]?.header).toBe('@@ -10,4 +10,5 @@ export function save() {');
    expect(save?.hunks[0]?.lines).toEqual([
      { kind: 'ctx', old: 10, new: 10, text: '  const slot = pick();' },
      { kind: 'del', old: 11, text: '  write(slot);' },
      { kind: 'add', new: 11, text: '  await write(slot);' },
      { kind: 'add', new: 12, text: '  verify(slot);' },
      { kind: 'ctx', old: 12, new: 13, text: '  return slot;' },
      { kind: 'note', text: '\\ No newline at end of file' },
    ]);
    expect(readme).toMatchObject({ path: 'README.md', additions: 1, deletions: 0 });
    expect(readme?.hunks[0]?.lines).toEqual([{ kind: 'add', new: 1, text: '# Save' }]);
  });

  it('names a deleted file by its old path', () => {
    const [gone] = parseDiff('--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n');

    expect(gone).toMatchObject({ path: 'old.ts', deletions: 1 });
  });

  it('reads a plain unified diff and bare hunks', () => {
    expect(parseDiff('--- a.txt\t2026-01-01\n+++ b.txt\n@@ -1 +1 @@\n-a\n+b\n')[0]?.path).toBe(
      'b.txt',
    );
    expect(parseDiff('@@ -1 +1 @@\n-a\n+b\n')).toEqual([
      expect.objectContaining({ path: '', additions: 1, deletions: 1 }),
    ]);
  });

  it('finds no files in text that is not a diff', () => {
    expect(parseDiff('just some notes\n')).toEqual([]);
  });

  // git format-patch ends a patch with a signature: "-- ", the git version and a blank line.
  const patch = (subject: string, body: string[]) => [
    'From 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b Mon Sep 17 00:00:00 2001',
    'From: Ada <ada@example.com>',
    'Date: Mon, 16 Nov 2026 10:00:00 +0100',
    `Subject: ${subject}`,
    '',
    '---',
    ' 1 file changed, 1 insertion(+), 1 deletion(-)',
    '',
    ...body,
    '-- ',
    '2.51.0.windows.1',
    '',
  ];
  const SAVE = [
    'diff --git a/src/save.ts b/src/save.ts',
    'index 1a2b3c4..5d6e7f8 100644',
    '--- a/src/save.ts',
    '+++ b/src/save.ts',
    '@@ -1,3 +1,3 @@',
    ' const slot = pick();',
    '-write(slot);',
    '+await write(slot);',
    ' return slot;',
  ];

  it('stops a hunk at the signature git format-patch writes after it (P7-R3-7)', () => {
    const [save, ...rest] = parseDiff(`${patch('[PATCH] save: await', SAVE).join('\n')}\n`);

    expect(rest).toEqual([]);
    expect(save).toMatchObject({ path: 'src/save.ts', additions: 1, deletions: 1 });
    expect(save?.hunks[0]?.lines).toEqual([
      { kind: 'ctx', old: 1, new: 1, text: 'const slot = pick();' },
      { kind: 'del', old: 2, text: 'write(slot);' },
      { kind: 'add', new: 2, text: 'await write(slot);' },
      { kind: 'ctx', old: 3, new: 3, text: 'return slot;' },
    ]);
  });

  it('stops at the signature when the header leaves out its counts', () => {
    const [file] = parseDiff('@@ -3 +3 @@\n-a\n+b\n-- \n2.51.0.windows.1\n\n');

    expect(file).toMatchObject({ additions: 1, deletions: 1 });
    expect(file?.hunks[0]?.lines).toHaveLength(2);
  });

  it('reads a patch series: each patch its files, the next one headers left out', () => {
    const README = [
      'diff --git a/README.md b/README.md',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1 +1 @@',
      '-# Save',
      '+# Saving',
    ];
    const series = [
      ...patch('[PATCH 1/2] save: await', SAVE),
      ...patch('[PATCH 2/2] readme: rename', README),
    ].join('\n');

    const files = parseDiff(series);

    expect(files.map(({ path, additions, deletions }) => [path, additions, deletions])).toEqual([
      ['src/save.ts', 1, 1],
      ['README.md', 1, 1],
    ]);
    expect(files.flatMap((f) => f.hunks.flatMap((h) => h.lines)).map((l) => l.kind)).toEqual([
      'ctx',
      'del',
      'add',
      'ctx',
      'del',
      'add',
    ]);
  });

  it('still reads "-- " inside a hunk as a removed line "- "', () => {
    const [file] = parseDiff('@@ -1,2 +1 @@\n keep\n-- \n-- \n2.51.0.windows.1\n');

    expect(file).toMatchObject({ additions: 0, deletions: 1 });
    expect(file?.hunks[0]?.lines.at(-1)).toEqual({ kind: 'del', old: 2, text: '- ' });
  });

  it('keeps a "no newline" note that follows the last line of a hunk', () => {
    const [file] = parseDiff('@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n-- \n2.51.0\n');

    expect(file?.hunks[0]?.lines.at(-1)).toEqual({
      kind: 'note',
      text: '\\ No newline at end of file',
    });
    expect(file).toMatchObject({ additions: 1, deletions: 1 });
  });
});

describe('logView', () => {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');

  it('numbers every line of a short log and hides nothing', () => {
    expect(logView('a\nb\n', false)).toEqual({
      head: [
        { number: 1, text: 'a' },
        { number: 2, text: 'b' },
      ],
      tail: [],
      hidden: 0,
      total: 2,
    });
  });

  it('keeps the start and the end of a long log, hiding the middle until shown', () => {
    const view = logView(lines(500), false);

    expect(view.head).toHaveLength(60);
    expect(view.tail.map(({ number }) => number)).toEqual(
      Array.from({ length: 60 }, (_, index) => 441 + index),
    );
    expect(view.hidden).toBe(380);
    expect(logView(lines(500), true)).toMatchObject({ hidden: 0, total: 500 });
  });
});

describe('the compare divider', () => {
  it('follows the pointer inside the image, clamped to its edges', () => {
    expect(splitAt(150, 100, 200)).toBe(25);
    expect(splitAt(0, 100, 200)).toBe(0);
    expect(splitAt(900, 100, 200)).toBe(100);
    expect(splitAt(150, 100, 0)).toBe(50);
  });

  it('moves with the keys a slider takes', () => {
    expect(nudgeSplit(50, 'ArrowLeft', false)).toBe(48);
    expect(nudgeSplit(50, 'ArrowRight', true)).toBe(60);
    expect(nudgeSplit(99, 'ArrowUp', false)).toBe(100);
    expect(nudgeSplit(50, 'Home', false)).toBe(0);
    expect(nudgeSplit(50, 'End', false)).toBe(100);
    expect(nudgeSplit(50, 'Enter', false)).toBeUndefined();
  });
});

// D-492953: the review's diff is the branch's own, which Otea keeps under its own name; what the
// agent attached is the agent's file, said so only while Otea kept the branch's beside it.
describe('whose a diff file is', () => {
  const agentDiff = evidence('regar.diff', { kind: 'diff' });
  const branchDiff = evidence('otea-branch-abc1234.diff', {
    kind: 'diff',
    actor: { kind: 'otea', name: 'otea' },
  });

  it('is the branch’s for Otea’s file and the agent’s for the other, once Otea kept one', () => {
    const all = [agentDiff, branchDiff];
    expect(diffOrigin(branchDiff, all)).toBe('branch');
    expect(diffOrigin(agentDiff, all)).toBe('agent');
  });

  it('is the branch’s for the agent’s file Otea computed the same bytes as', () => {
    const same = evidence('changes.diff', {
      kind: 'diff',
      computed: { range: 'main...abc1234', branch: 'cambio/x' },
    });
    expect(diffOrigin(same, [same])).toBe('branch');
    expect(diffOrigin(agentDiff, [same, agentDiff])).toBe('agent');
  });

  it('says nothing of an agent’s diff when Otea kept none, nor of a file that is no diff', () => {
    expect(diffOrigin(agentDiff, [agentDiff])).toBeNull();
    expect(diffOrigin(evidence('shot.png'), [agentDiff, branchDiff])).toBeNull();
  });

  it('is not taken from a person’s own file or an agent that names itself otea', () => {
    const person = evidence('mine.diff', { kind: 'diff', actor: { kind: 'human', name: 'human' } });
    const spoof = evidence('x.diff', { kind: 'diff', actor: { kind: 'agent', name: 'otea' } });
    expect(diffOrigin(person, [person, branchDiff])).toBe('agent');
    expect(diffOrigin(spoof, [spoof])).toBeNull();
    expect(diffOrigin(spoof, [spoof, branchDiff])).toBe('agent');
    // The person is not Otea, whatever name their upload carries.
    const named = evidence('y.diff', { kind: 'diff', actor: { kind: 'human', name: 'otea' } });
    expect(diffOrigin(named, [named, branchDiff])).toBe('agent');
  });
});
