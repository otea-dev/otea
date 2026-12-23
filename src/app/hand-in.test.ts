import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, errores } from '../core/board/testing.ts';
import { marksOf as markedAgainst } from '../core/pairing.ts';
import { selectEvidence } from '../store/queries.ts';
import { attachEvidence, evidenceFile } from './evidence.ts';
import { handInOf, reviewSummary } from './hand-in.ts';
import { createItem, moveItem, showItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem, sendBackItem } from './next.ts';
import { markOpened } from './opened.ts';
import type { Project } from './project.ts';
import { askQuestion } from './questions.ts';
import { setReviewMark } from './review-marks.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 21, 9, 0, tick++)).toISOString();

// The hand-in of a round: its files, each with the file of the round before it answers, whether its
// bytes changed, and what the person judged of it. A mixed round 2 of eleven files, one of which came
// back unchanged under another name.
describe('the hand-in of a round', () => {
  let root: string;
  let project: Project;
  let id: string;

  const attach = (name: string, content: string, module = 'eart', role?: 'before' | 'after') => {
    // The file keeps the name it is attached with.
    const path = join(root, name);
    writeFileSync(path, content);
    return attachEvidence(
      project,
      { id, path, module, ...(role ? { role } : {}), actor: quill, channel: 'cli' },
      now,
    );
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-handin-'));
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bhand', now);
    project = projectOf(root, ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  function twoRounds(): void {
    attach('portada.png', 'portada one');
    attach('perfil.png', 'perfil one');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    claimItem(project, { id, actor: quill }, now);
    // Round 2: the cover changed, the profile came back under another name, and nine new ones.
    attach('portada.png', 'portada two');
    attach('perfil-final.png', 'perfil one');
    for (let i = 1; i <= 9; i++) attach(`vista-${i}.png`, `vista ${i}`, 'eswamp');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Dos' }, now);
  }

  // A file of a diff too large to draw is on no screen: folded away as unchanged, the count must
  // not read as if it had been.
  it('says a file of a diff too large to draw was not shown, until the diff is opened', () => {
    const part = (path: string, line: string) =>
      `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${line}\n`;
    const big = part('src/big.js', 'x'.repeat(2 * 1024 * 1024 + 1));
    const round = (line: string) => [
      attach('portada.png', `portada ${line}`),
      attach('cambios.diff', part('src/a.js', line) + big, 'ecode'),
    ];
    const first = round('one');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    claimItem(project, { id, actor: quill }, now);
    const second = round('two');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Dos' }, now);
    // What the review draws is marked seen: the picture, and the diff by its small file.
    for (const { id: evidence } of second)
      setReviewMark(project, { id, evidence, seen: true, actor: you }, now);

    expect(handInOf(project, id).progress).toMatchObject({ unseen: 0, unshown: 1 });
    expect(
      reviewSummary(project, showItem(project, id, { actor: you, channel: 'ui' }))?.text,
    ).toContain('1 file too large to show was not shown');
    // Opened or downloaded in the round before: the same file, the person has it.
    markOpened(project, { id, evidence: first[1]?.id as number, actor: you }, now);
    expect(handInOf(project, id).progress.unshown).toBeUndefined();
  });

  it('reads no file too large to show out of a stored diff that was changed afterwards', () => {
    const huge = (line: string) =>
      `--- a/a\n+++ b/a\n@@ -1 +1 @@\n-uno\n+${line.repeat(2 * 1024 * 1024 + 1)}\n`;
    const diff = attach('grande.diff', huge('y'), 'ecode');
    attach('portada.png', 'portada');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    writeFileSync(evidenceFile(project.dataDir, diff.sha256), huge('z'));

    // It is said changed; what it now holds is not counted as a file of the hand-in.
    expect(handInOf(project, id).items.map((item) => item.unshown)).toEqual([undefined, undefined]);
  });

  it('counts no lines of a stored diff that was changed afterwards', () => {
    const diff = attach('paso.diff', '--- a/a\n+++ b/a\n@@ -1 +1 @@\n-uno\n+dos\n', 'ecode');
    const counted = () =>
      handInOf(project, id).items.find(({ evidence }) => evidence === diff.id)?.delta;
    attach('portada.png', 'portada');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    expect(counted()).toMatchObject({ plus: 1, minus: 1 });

    writeFileSync(evidenceFile(project.dataDir, diff.sha256), '+otra\n+cosa\n');

    expect(counted()).not.toHaveProperty('plus');
  });

  it('pairs each file with the one it answers, by what it is, and says what changed', () => {
    twoRounds();
    const hand = handInOf(project, id);
    expect(hand.round).toBe(2);
    expect(hand.earlier).toBe(1);
    const by = (name: string) => hand.items.find((entry) => entry.filename === name);
    expect(by('portada.png')).toMatchObject({
      change: 'changed',
      changed: true,
      how: 'name',
      counterpart: { filename: 'portada.png', round: 1 },
    });
    expect(by('perfil-final.png')).toMatchObject({
      change: 'same',
      changed: false,
      how: 'bytes',
      counterpart: { filename: 'perfil.png' },
    });
    expect(by('vista-1.png')).toMatchObject({ change: 'new', changed: true });
    expect(by('vista-1.png')?.counterpart).toBeUndefined();
    expect(by('portada.png')?.delta.bytes).toBe('portada two'.length - 'portada one'.length);
    // The first round has no round before it: nothing is marked.
    const first = handInOf(project, id, 1);
    expect(first.earlier).toBeUndefined();
    expect(first.items.map((entry) => entry.change)).toEqual(['new', 'new']);
  });

  it('counts what is left to see: the changed ones not seen, of all the files', () => {
    twoRounds();
    expect(handInOf(project, id).progress).toMatchObject({ total: 11, unseen: 10, same: 1 });
    const names = handInOf(project, id).items.filter((entry) => entry.changed);
    for (const entry of names.slice(0, 8))
      setReviewMark(project, { id, evidence: entry.evidence, seen: true, actor: you }, now);
    expect(handInOf(project, id).progress).toMatchObject({ total: 11, unseen: 2, seen: 8 });
  });

  it('keeps ok and fix for the bytes, so a file that came back unchanged keeps them', () => {
    attach('portada.png', 'portada one');
    attach('perfil.png', 'perfil one');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    const [cover, profile] = handInOf(project, id).items;
    if (!cover || !profile) throw new Error('no files');
    setReviewMark(project, { id, evidence: cover.evidence, verdict: 'ok', actor: you }, now);
    setReviewMark(project, { id, evidence: profile.evidence, verdict: 'fix', actor: you }, now);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    claimItem(project, { id, actor: quill }, now);
    attach('portada.png', 'portada one');
    attach('perfil.png', 'perfil two');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Dos' }, now);
    const second = handInOf(project, id);
    const marks = Object.fromEntries(
      second.items.map((e) => [`${e.filename}:${e.change}`, e.mark]),
    );
    expect(marks['portada.png:same']).toMatchObject({ verdict: 'ok', seen: true });
    expect(marks['perfil.png:changed']).toMatchObject({ verdict: null, seen: false });
    expect(second.progress).toMatchObject({ total: 2, unseen: 1, ok: 1, same: 1 });
  });

  it('takes marks only from the person', () => {
    attach('portada.png', 'portada one');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    const [cover] = handInOf(project, id).items;
    if (!cover) throw new Error('no file');
    expect(() =>
      setReviewMark(project, { id, evidence: cover.evidence, seen: true, actor: quill }, now),
    ).toThrowError(/Only the person/);
    expect(() =>
      setReviewMark(project, { id, evidence: 9999, seen: true, actor: you }, now),
    ).toThrowError(/no evidence/);
  });

  // A part judged blind (A and B): nothing may say which file is the old one, so the hand-in pairs
  // none of its files, marks none as same or changed, and counts them as to be seen, as the phone's
  // marks leave them unmarked.
  it('gives away nothing of a blind part, and agrees with the marks the phone draws', () => {
    const ctx = memoryContext();
    const def = creatures();
    const swamp = def.parts.eswamp;
    if (!swamp || swamp.kind !== 'images') throw new Error('no swamp part');
    swamp.show = 'ab';
    publishAs(ctx, def, 'bblind', now);
    project = projectOf(root, ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    attach('portada.png', 'portada one');
    attach('barro-a.png', 'barro uno', 'eswamp', 'before');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    claimItem(project, { id, actor: quill }, now);
    attach('portada.png', 'portada one');
    attach('barro-a.png', 'barro uno', 'eswamp', 'before');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Dos' }, now);
    const hand = handInOf(project, id);
    const plain = hand.items.find((e) => e.filename === 'portada.png');
    const blind = hand.items.find((e) => e.filename === 'barro-a.png');
    expect(plain).toMatchObject({ change: 'same', changed: false });
    expect(blind).toMatchObject({ blind: true, change: 'blind', changed: true });
    expect(blind?.counterpart).toBeUndefined();
    expect(hand.gone).toEqual([]);
    expect(hand.progress).toMatchObject({ total: 2, unseen: 1, same: 1 });
    // The phone's marks (fileMarks reads core/pairing's marksOf) say the same of every file.
    const files = selectEvidence(project.db, id);
    const first = files.slice(0, 2);
    const second = files.slice(2);
    const marks = markedAgainst(first, second, new Set(['eswamp']));
    for (const item of hand.items) {
      if (item.blind) expect(marks.has(item.evidence)).toBe(false);
      else expect(marks.get(item.evidence)).toBe(item.change);
    }
  });

  // «Review of round N» is said only while a round waits for the person's review: an item that is on
  // their turn for another reason (a question of the agent's, after a send-back) is no review.
  it('says the review only while a round waits for it, never for a question', () => {
    twoRounds();
    const seen = () => reviewSummary(project, showItem(project, id, { actor: you, channel: 'ui' }));
    expect(seen()).toMatchObject({ round: 2, progress: { total: 11 } });
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Otra vez' }, now);
    expect(seen()).toBeUndefined();
    claimItem(project, { id, actor: quill }, now);
    askQuestion(project, { id, text: '¿Con sombra?', actor: quill, channel: 'cli' }, now);
    const asked = showItem(project, id, { actor: you, channel: 'ui' });
    expect(asked.turn).toBe('human');
    expect(reviewSummary(project, asked)).toBeUndefined();
  });
});

// Nothing handed in yet says which step it was read on: a discard read at one step is not made on
// the next.
describe('a move between steps where nothing was handed in', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-handin-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  it('refuses a move read on the step the item left', () => {
    const ctx = memoryContext();
    publishAs(ctx, errores(), 'berr', now);
    const project = projectOf(root, ctx);
    const { id } = createItem(
      project,
      {
        collection: 'Errores',
        title: 'Cae',
        fields: { fsteps: 'Abrir', fcat: 'cgame' },
        actor: you,
      },
      now,
    );
    const view = () => showItem(project, id, { actor: you, channel: 'ui' });
    const read = view().handIn as string;
    const to = (phase: string) =>
      view().transitions.find((t) => t.to.startsWith(phase))?.to as string;
    moveItem(project, { id, to: to('sfix'), actor: you, channel: 'ui', handoff: read }, now);
    expect(() =>
      moveItem(
        project,
        { id, to: to('dropped__'), actor: you, channel: 'ui', reason: 'No.', handoff: read },
        now,
      ),
    ).toThrow(expect.objectContaining({ details: { kind: 'moved_since', item: id } }));
    expect(view().state).toMatch(/^sfix/);
  });
});
