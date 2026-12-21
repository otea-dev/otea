import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { attachEvidence } from './evidence.ts';
import { sweepFacts } from './facts.ts';
import { handInOf } from './hand-in.ts';
import { createItem } from './items.ts';
import { handoffItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 21, 9, 0, tick++)).toISOString();

// The hand-in says the facts of each file, and says them as they come: pending while a preview is still
// to make, ready or failed with why after, and never refusing what it could not read.
describe('the facts in the hand-in', () => {
  let root: string;
  let project: Project;
  let id: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-handin-facts-'));
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bfacts', now);
    project = projectOf(root, ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

  it("carries each file's facts and their state, from the attach to the background", async () => {
    const attach = (name: string, bytes: Buffer | string) => {
      const path = join(root, name);
      writeFileSync(path, bytes);
      attachEvidence(project, { id, path, module: 'eart', actor: quill, channel: 'cli' }, now);
    };
    attach('portada.png', pngBytes(1500, 900, { dpi: 144 }));
    attach('mala.png', 'not a picture');
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Uno' }, now);

    const facts = () =>
      Object.fromEntries(handInOf(project, id).items.map((item) => [item.filename, item.facts]));
    expect(facts()['portada.png']).toEqual({
      state: 'pending',
      width: 1500,
      height: 900,
      density: { x: 144, y: 144 },
    });
    expect(facts()['mala.png']).toEqual({ state: 'pending' });

    // A computer with none of the tools: the facts stay and the missing tool is said.
    await sweepFacts(project, { tools: {} });
    expect(facts()['mala.png']).toMatchObject({ state: 'failed' });
    expect(facts()['portada.png']).toEqual({
      state: 'ready',
      width: 1500,
      height: 900,
      density: { x: 144, y: 144 },
      missing: ['ffmpeg'],
    });
  });
});
