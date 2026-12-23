import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { attachEvidence } from './evidence.ts';
import { handInOf } from './hand-in.ts';
import { createItem } from './items.ts';
import { handoffItem } from './next.ts';
import type { Project } from './project.ts';
import { setReviewMark } from './review-marks.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };

describe('the marks of a review', () => {
  let root: string;
  let project: Project;
  let evidence: number;
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 21, 9, 0, tick++)).toISOString();
  const row = () =>
    project.db
      .prepare('SELECT seen_at, verdict, verdict_at FROM review_marks')
      .get() as unknown as {
      seen_at: string | null;
      verdict: string | null;
      verdict_at: string | null;
    };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-marks-'));
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bmarks', now);
    project = projectOf(root, ctx);
    const id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    const path = join(root, 'a.png');
    writeFileSync(path, 'a');
    evidence = attachEvidence(
      project,
      { id, path, module: 'eart', actor: quill, channel: 'cli' },
      now,
    ).id;
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  it('keeps a «needs a change» over a word whose writer had not seen it', () => {
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: 'fix', actor: you }, now);
    const given = row().verdict_at;
    for (const verdict of ['ok', null] as const) {
      expect(() =>
        setReviewMark(project, { id: 'CRI-1', evidence, verdict, knownAt: null, actor: you }, now),
      ).toThrow(expect.objectContaining({ code: 'mark_moved_on' }));
    }
    expect(row().verdict).toBe('fix');
    // Looking at the file is no verdict, and passes.
    setReviewMark(project, { id: 'CRI-1', evidence, seen: true, knownAt: null, actor: you }, now);
    setReviewMark(
      project,
      { id: 'CRI-1', evidence, verdict: 'ok', knownAt: given, actor: you },
      now,
    );
    expect(row().verdict).toBe('ok');
  });

  it('does not count a file seen for asking a change of it, nor once that is taken back', () => {
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: 'fix', actor: you }, now);
    expect(row()).toMatchObject({ verdict: 'fix', seen_at: null });
    expect(handInOf(project, 'CRI-1').progress).toMatchObject({ unseen: 1, fix: 1 });
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: null, actor: you }, now);
    expect(handInOf(project, 'CRI-1').progress).toMatchObject({ unseen: 1, fix: 0 });
  });

  it('keeps when the verdict was given while it does not change', () => {
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: 'fix', actor: you }, now);
    const given = row().verdict_at;
    expect(given).not.toBeNull();
    setReviewMark(project, { id: 'CRI-1', evidence, seen: true, actor: you }, now);
    expect(row().verdict_at).toBe(given);
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: 'ok', actor: you }, now);
    expect(row().verdict_at).not.toBe(given);
    setReviewMark(project, { id: 'CRI-1', evidence, verdict: null, actor: you }, now);
    expect(row()).toMatchObject({ verdict: null, verdict_at: null });
  });
});
