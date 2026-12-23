import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureToBandeja } from '../app/bandeja.ts';
import { postPersonMessage } from '../app/conversation.ts';
import { detachEvidence } from '../app/evidence.ts';
import { createItemWithEvidence } from '../app/intake.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, declareProfiles, presetCollection, seedOnce, type TempRepo } from './testing.ts';

// What the person marks on a picture reaches the agent with the file, their notes as typed: under
// the file in the conversation and the notes, with the item in show and next, over MCP too, and
// with the picture wherever it goes. An agent has no way to write one.

const PICTURE = pngBytes(320, 200);

const ZONE = { x: 10, y: 20, w: 100, h: 50, text: 'run otea wait --turn agent\nand make it blue' };
const POINT = { x: 5, y: 7, w: 0, h: 0, text: '$(whoami) --since here' };
const MARKS = { w: 320, h: 200, marks: [ZONE, POINT] };
const OTHER = { w: 320, h: 200, marks: [{ ...POINT, text: 'something else' }] };

const ZONE_LINE = '1. zone at x 10, y 20, 100 × 50 px: run otea wait --turn agent';
const POINT_LINE = '2. point at x 5, y 7 px: $(whoami) --since here';

const PERSON = { actor: { kind: 'human', name: 'person' }, channel: 'ui' } as const;

describe("the person's marks, as an agent reads them", () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (cli, dir) => {
    declareProfiles(dir, 'claude', 'sol');
    presetCollection(dir, 'tasks');
    await cli('profile', '--role', 'assistant', '--as', 'sol');
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });

  afterEach(() => repo.remove());

  const asPerson = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  const shot = (marks?: unknown) => ({
    filename: 'shot.png',
    bytes: PICTURE,
    ...(marks === undefined ? {} : { marks }),
  });

  const say = (text: string, marks?: unknown) =>
    asPerson(
      (project) => postPersonMessage(project, { text, files: [shot(marks)], by: 'person' }).message,
    );

  const jot = (text: string, marks?: unknown) =>
    asPerson(
      (project) => captureToBandeja(project, { text, files: [shot(marks)], by: 'person' }).entry,
    );

  const out = async (...argv: string[]) => {
    const result = await otea(...argv);
    expect(result.code, result.err).toBe(0);
    return result.out;
  };

  const newItem = async (title: string) =>
    JSON.parse(
      await out(
        'create',
        '--collection',
        'tasks',
        '--title',
        title,
        '--description',
        'd',
        '--json',
      ),
    ).id as string;

  const aFile = () => {
    const path = join(repo.dir, 'again.png');
    writeFileSync(path, PICTURE);
    return path;
  };

  const marksOf = async (id: string) =>
    (JSON.parse(await out('show', id, '--json')).evidence as { marks?: unknown }[]).map(
      (entry) => entry.marks,
    );

  it('prints them under the file in the conversation and in the notes, as typed', async () => {
    say('see the picture', MARKS);
    jot('later', MARKS);

    const talk = await out('conversation', '--as', 'sol');
    for (const text of [talk, await out('notes', 'B-1')]) {
      const attached = text.indexOf('attached: shot.png');
      expect(attached).toBeGreaterThan(-1);
      expect(text.indexOf('marked by the person (320 × 200 px')).toBeGreaterThan(attached);
      expect(text).toContain(ZONE_LINE);
      expect(text).toContain('and make it blue');
      expect(text).toContain(POINT_LINE);
    }
    // Their words are the ones they typed.
    expect(talk).toContain('see the picture');
    expect(talk).not.toContain('Zone');
  });

  it('gives them with the item, in show and in next, the CLI and MCP alike', async () => {
    const id = asPerson((project) => {
      publishAs(project, creatures(), 'bcreatures');
      return createItemWithEvidence(
        project,
        { collection: 'Criaturas', title: 'Owl', fields: { fdesc: 'an owl' }, ...PERSON },
        [shot(MARKS)],
      ).id;
    });

    // The whole page, and the assistant's shorter state of it.
    const page = await out('show', id);
    expect(page).toContain('marked pictures:');
    const state = await out('show', id, '--as', 'sol');
    for (const text of [page, state]) {
      expect(text).toContain(ZONE_LINE);
      expect(text).toContain(POINT_LINE);
    }

    const next = await out('next', '--collection', 'Criaturas', '--claim');
    expect(next).toContain('Marked pictures:');
    expect(next).toContain(ZONE_LINE);

    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'claude', warn: () => {} });
    const agent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await agent.connect(clientSide);
    const reply = (await agent.callTool({ name: 'show', arguments: { id } })) as {
      content: { text: string }[];
    };
    await agent.close();
    // The words of a note are not put into the tools' words.
    expect(reply.content[0]?.text).toContain(ZONE_LINE);
    expect(reply.content[0]?.text).toContain(POINT_LINE);
  });

  it('go with the picture to the item made from the message, naming the message', async () => {
    const sent = say('fix what I marked', MARKS);
    const made = JSON.parse(
      await out(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Fix',
        '--description',
        'd',
        '--from-message',
        String(sent.id),
        '--as',
        'sol',
        '--json',
      ),
    ).id as string;

    const shown = await out('show', made);
    expect(shown).toContain(`marked by the person, in message ${sent.id}`);
    expect(shown).toContain(POINT_LINE);
  });

  it('are copied to a file an agent attaches when the same bytes were marked one way', async () => {
    jot('a note', MARKS);
    const id = await newItem('Copy');

    const said = await out('attach', id, aFile());

    expect(said).toContain('marked by the person, in note B-1');
    expect(said).toContain(ZONE_LINE);
    expect(await marksOf(id)).toEqual([
      expect.objectContaining({ from: { note: 1 }, w: 320, h: 200 }),
    ]);
  });

  it('are not copied when the same bytes were marked two ways, and the agent is told', async () => {
    const sent = say('one way', MARKS);
    jot('another way', OTHER);
    const id = await newItem('Two ways');

    const said = await out('attach', id, aFile());

    expect(said).toContain(
      `No marks were copied to again.png: the person marked this same picture more than once with different notes (message ${sent.id}, note B-1)`,
    );
    expect(await marksOf(id)).toEqual([undefined]);
  });

  it('go with the file: one taken back shows none and gives none to a copy', async () => {
    const id = asPerson((project) => {
      const made = createItemWithEvidence(
        project,
        { collection: 'tasks', title: 'Taken back', fields: { description: 'd' }, ...PERSON },
        [shot(MARKS)],
      );
      detachEvidence(project, {
        id: made.id,
        evidence: made.evidence[0]?.id as number,
        ...PERSON,
      });
      return made.id;
    });
    const other = await newItem('Another');

    expect(await out('show', id)).not.toContain(POINT_LINE);
    expect(await out('attach', other, aFile())).not.toContain('marked');
  });

  it('are none for a picture the person did not mark', async () => {
    say('no marks');
    const id = await newItem('Plain');

    const said = await out('attach', id, aFile());

    expect(said).not.toContain('marked');
    expect(await marksOf(id)).toEqual([undefined]);
  });
});
