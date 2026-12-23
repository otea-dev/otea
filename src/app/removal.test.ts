import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cliAt,
  dropItemDirectly,
  presetCollection,
  type TempRepo,
  tempGitRepo,
} from '../cli/testing.ts';
import { selectRegisteredProject } from '../store/registry.ts';
import { checkFolder } from './add-project.ts';
import { openRegistry } from './home.ts';
import { factsOf } from './removal.ts';

const agent = { OTEA_AGENT: 'claude' };

// The numbers a person reads before a project goes are real ones, and a project that cannot be read
// is told as not known, never as zero and never by writing to it.
describe('what deleting says the project holds', () => {
  let repo: TempRepo;
  let project: { id: string; dataDir: string };
  const registered = () => {
    const registry = openRegistry(process.env);
    try {
      const found = selectRegisteredProject(registry, project.id);
      if (!found) throw new Error('not registered');
      return found;
    } finally {
      registry.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    const otea = cliAt(repo.dir, agent);
    await otea('init');
    project = JSON.parse((await otea('projects', 'current', '--json')).out);
    presetCollection(repo.dir, 'tasks');
    for (const title of ['One', 'Two', 'Three']) {
      await otea('create', '--collection', 'tasks', '--title', title, '--json');
    }
    dropItemDirectly(repo.dir, 'TASKS-3');
  });
  afterEach(() => repo.remove());

  it('counts the items and the open ones, the files and their size, and the boards', () => {
    mkdirSync(join(project.dataDir, 'evidence', 'TASKS-1'), { recursive: true });
    writeFileSync(join(project.dataDir, 'evidence', 'TASKS-1', 'a.bin'), Buffer.alloc(2048));
    writeFileSync(join(project.dataDir, 'evidence', 'b.bin'), Buffer.alloc(100));

    const facts = factsOf(process.env, registered());

    expect(facts).toMatchObject({
      items: 3,
      open: 2,
      files: 2,
      bytes: 2148,
      boards: 2,
      messages: 0,
      notes: 0,
      agents: [],
    });
  });

  it('says what it could not read as not known, goes on with the rest, and writes nothing to the database', () => {
    const db = join(project.dataDir, 'otea.db');
    writeFileSync(join(project.dataDir, 'evidence.bin'), Buffer.alloc(10));
    // A database that is not one: the one that most needs deleting.
    writeFileSync(db, 'this is not a database at all, and it is longer than a header');
    const before = createHash('sha256').update(readFileSync(db)).digest('hex');

    const facts = factsOf(process.env, registered());

    expect(facts).toMatchObject({
      items: null,
      open: null,
      messages: null,
      notes: null,
      boards: null,
      agents: null,
      files: 1,
      bytes: 10,
    });
    expect(createHash('sha256').update(readFileSync(db)).digest('hex')).toBe(before);
  });

  it('reads a good database without changing it', () => {
    const db = join(project.dataDir, 'otea.db');
    const before = createHash('sha256').update(readFileSync(db)).digest('hex');

    factsOf(process.env, registered());

    expect(createHash('sha256').update(readFileSync(db)).digest('hex')).toBe(before);
  });
});

describe('looking at a typed folder', () => {
  let work: string;
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'otea-look-'));
  });
  afterEach(() => {
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
    delete process.env.OTEA_FOLDER_LOOK;
    delete process.env.OTEA_LOOK_LIMIT_MS;
  });

  it('does not touch a network path until the person asks with a tap', async () => {
    // A script that records that it ran: it must not run for a path typed on the network.
    const marker = join(work, 'ran');
    const script = join(work, 'look.mjs');
    writeFileSync(
      script,
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'x');`,
    );
    process.env.OTEA_FOLDER_LOOK = script;
    // The script is to have run: a busy machine can take longer than the limit to start it.
    process.env.OTEA_LOOK_LIMIT_MS = '60000';

    const typed = await checkFolder(process.env, '\\\\no-such-host\\share\\project');

    expect(typed).toEqual({ state: 'network' });
    expect(() => readFileSync(marker)).toThrow();
    await checkFolder(process.env, '\\\\no-such-host\\share\\project', true);
    expect(readFileSync(marker, 'utf8')).toBe('x');
  });

  it('gives up on a folder that does not answer, in time, without stopping the server’s loop', async () => {
    const script = join(work, 'hang.mjs');
    writeFileSync(script, 'setTimeout(() => {}, 60000);');
    process.env.OTEA_FOLDER_LOOK = script;
    process.env.OTEA_LOOK_LIMIT_MS = '3000';
    let worst = 0;
    let last = Date.now();
    const tick = setInterval(() => {
      worst = Math.max(worst, Date.now() - last);
      last = Date.now();
    }, 20);

    const started = Date.now();
    const answer = await checkFolder(process.env, join(work, 'anything'));
    clearInterval(tick);

    expect(answer).toEqual({ state: 'slow' });
    expect(Date.now() - started).toBeLessThan(20_000);
    // A look inside the loop would stop it for the whole 3 s.
    expect(worst).toBeLessThan(1500);
  }, 30_000);
});
