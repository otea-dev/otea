import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEXT_LIMIT } from '../core/facts-data.ts';
import { selectEvidence } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import { attachEvidence, evidenceDir } from './evidence.ts';
import { factsOf, sweepFacts } from './facts.ts';
import { createItem } from './items.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

// What is made of a file in the background reads only what it needs of it: a large text is never
// brought whole into memory. What is read whole is noted here.
const whole = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    readFileSync: (...args: Parameters<typeof fs.readFileSync>) => {
      whole.push(String(args[0]));
      return fs.readFileSync(...args);
    },
  };
});

const bot = { kind: 'agent' as const, name: 'quill' };

let root: string;
let project: Project;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-parts-'));
  project = projectOf(root, memoryContext());
  addCollection(project, { name: 'tasks' });
  createItem(project, {
    collection: 'tasks',
    title: 'Crash',
    fields: { description: 'Details' },
    actor: bot,
  });
});

afterEach(() => {
  project.db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

async function madeOf(name: string, content: string) {
  const path = join(root, name);
  writeFileSync(path, content);
  attachEvidence(project, { id: 'TASKS-1', path, actor: bot, channel: 'cli' });
  whole.length = 0;
  await sweepFacts(project, { tools: {} });
  const [stored] = selectEvidence(project.db, 'TASKS-1');
  return {
    facts: factsOf(project, stored?.sha256 ?? '', name.endsWith('.csv') ? 'csv' : 'other'),
    readWhole: whole.filter((read) => read.startsWith(evidenceDir(project.dataDir))),
  };
}

describe('the facts of a large file', () => {
  it('of a log are made without reading it', async () => {
    const { facts, readWhole } = await madeOf('run.log', 'line\n'.repeat(100_000));

    expect(facts).toMatchObject({ state: 'ready' });
    expect(readWhole).toEqual([]);
  });

  it('of a table over what is read of it are made from its first part, and say so', async () => {
    const row = `${'a'.repeat(1000)},1\n`;
    const { facts, readWhole } = await madeOf(
      'big.csv',
      `name,value\n${row.repeat(Math.ceil((TEXT_LIMIT + 1024) / row.length))}`,
    );

    expect(facts).toMatchObject({ state: 'ready', table: { partial: true } });
    expect(readWhole).toEqual([]);
  });
});
