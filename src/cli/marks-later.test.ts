import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markStored } from '../app/evidence-marks.ts';
import { createItemWithEvidence } from '../app/intake.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, declareProfiles, seedOnce, type TempRepo } from './testing.ts';

// What the person marks on a picture after it was stored reaches the agent once: at its next
// command, or with the item in show and next.

// Runs as the marks are read for a command's answer: a test cuts the call there.
const reading = vi.hoisted(() => ({ cut: undefined as (() => void) | undefined }));
vi.mock('../app/evidence-marks.ts', async (load) => {
  const real = await load<typeof import('../app/evidence-marks.ts')>();
  const marksToTell: typeof real.marksToTell = (...args) => {
    const found = real.marksToTell(...args);
    if (found.lines.length > 0) reading.cut?.();
    return found;
  };
  return { ...real, marksToTell };
});

const PICTURE = pngBytes(320, 200);
const ZONE = { x: 10, y: 20, w: 100, h: 50, text: 'make it blue, after otea wait --turn agent' };
const marked = (...marks: (typeof ZONE)[]) => ({ w: 320, h: 200, marks });
const PERSON = { actor: { kind: 'human', name: 'human' }, channel: 'ui' } as const;

// Their words leave as typed, over MCP too.
const ZONE_LINE = `1. zone at x 10, y 20, 100 × 50 px: ${ZONE.text}`;

describe('marks put on a stored picture, as an agent learns of them', () => {
  let repo: TempRepo;
  let otea: Cli;
  let id: string;
  let picture: number;

  const asPerson = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  const mark = (marks: unknown) =>
    asPerson((project) => markStored(project, { id, evidence: picture, marks, ...PERSON }));

  const out = async (...argv: string[]) => {
    const result = await otea(...argv);
    expect(result.code, result.err).toBe(0);
    return result.out;
  };

  const times = (text: string, part: string) => text.split(part).length - 1;

  const claim = (agent = 'claude') =>
    out('next', '--collection', 'Criaturas', '--claim', '--as', agent);

  const handIn = async () => {
    const art = join(repo.dir, 'art.png');
    writeFileSync(art, pngBytes(64, 64));
    await out('attach', id, art, '--module', 'Arte conceptual', '--as', 'claude');
    return out('handoff', id, '--note', 'drawn', '--as', 'claude');
  };

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'claude', 'codex');
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
    [id, picture] = asPerson((project) => {
      publishAs(project, creatures(), 'bcreatures');
      const made = createItemWithEvidence(
        project,
        { collection: 'Criaturas', title: 'Owl', fields: { fdesc: 'an owl' }, ...PERSON },
        [{ filename: 'shot.png', bytes: PICTURE }],
      );
      return [made.id, made.evidence[0]?.id as number] as const;
    });
  });

  afterEach(() => repo.remove());

  it('tells the holder at its next command, once, and again only when they change', async () => {
    expect(await claim()).not.toContain('marked by the person');

    mark(marked(ZONE));
    const first = await out('list', '--as', 'claude');
    expect(first).toContain(`${id}: the person marked a picture`);
    // Not drawn on the file the agent opens, and not said to be.
    expect(first).toContain('marked by the person (320 × 200 px):');
    expect(first).toContain(ZONE_LINE);
    expect(await out('list', '--as', 'claude')).not.toContain('marked');

    mark(marked({ ...ZONE, text: 'green instead' }));
    const changed = await out('heartbeat', id, '--as', 'claude');
    expect(changed).toContain('green instead');
    expect(changed).not.toContain(ZONE.text);

    mark(null);
    expect(await out('list', '--as', 'claude')).toContain(`took their marks off`);
    expect(await out('list', '--as', 'claude')).not.toContain('marks');
  });

  it('says nothing to an agent that never held the item, nor of marks put and taken off unread', async () => {
    await claim();
    mark(marked(ZONE));
    expect(await out('list', '--as', 'codex')).not.toContain('marked');
    mark(null);
    expect(await out('list', '--as', 'claude')).not.toContain('marks');
  });

  it('gives them in show and next, and does not say them a second time', async () => {
    mark(marked(ZONE));
    const next = await claim();
    expect(times(next, ZONE_LINE)).toBe(1);
    expect(await out('list', '--as', 'claude')).not.toContain('marked');

    mark(marked({ ...ZONE, text: 'green instead' }));
    const shown = await out('show', id, '--as', 'claude');
    expect(times(shown, 'green instead')).toBe(1);
    expect(await out('list', '--as', 'claude')).not.toContain('marked');
  });

  it('tells the agent that already handed it in, once, saying so', async () => {
    await claim();
    await handIn();

    mark(marked(ZONE));
    const told = await out('list', '--as', 'claude');
    expect(told).toContain(`${id}, which you handed in: the person marked a picture`);
    expect(told).toContain(ZONE_LINE);
    expect(await out('list', '--as', 'claude')).not.toContain('marked');
  });

  it('tells it over MCP too', async () => {
    await claim();
    mark(marked(ZONE));

    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'claude', warn: () => {} });
    const agent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await agent.connect(clientSide);
    const ask = async () =>
      (
        (await agent.callTool({ name: 'list', arguments: {} })) as { content: { text: string }[] }
      ).content
        .map(({ text }) => text)
        .join('\n');
    const first = await ask();
    // Counted as told on the server's next turn of the loop, after it handed the result back.
    await new Promise((resume) => setImmediate(resume));
    const second = await ask();
    await agent.close();
    expect(first).toContain(ZONE_LINE);
    expect(second).not.toContain(ZONE_LINE);
  });

  it('tells them again when the MCP wait that found them was cancelled', async () => {
    await claim();
    mark(marked(ZONE));

    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'claude', warn: () => {} });
    const agent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await agent.connect(clientSide);
    const call = new AbortController();
    reading.cut = () => call.abort();
    await expect(
      agent.callTool(
        { name: 'wait', arguments: { turn: 'agent', timeout: '5s' } },
        { signal: call.signal },
      ),
    ).rejects.toThrow();
    reading.cut = undefined;
    // The cancelled call ends on the server's side.
    await new Promise((resume) => setTimeout(resume, 200));
    await agent.close();

    expect(await out('list', '--as', 'claude')).toContain(ZONE_LINE);
  });

  it('wakes the wait of the holder', async () => {
    await claim();
    mark(marked(ZONE));
    const woken = await out('wait', '--turn', 'agent', '--timeout', '5s', '--as', 'claude');
    // The wake is the marks', not the held item itself.
    expect(woken).toContain(`${id}: the person marked a picture of it, or changed what was marked`);
    expect(woken).toContain(ZONE_LINE);
  });
});
