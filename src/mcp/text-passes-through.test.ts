import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureToBandeja } from '../app/bandeja.ts';
import { addCollection } from '../app/collections.ts';
import { createItem } from '../app/items.ts';
import { leaveNote } from '../app/notes.ts';
import { openProject } from '../app/project.ts';
import { setWaitingOn } from '../app/waiting-on.ts';
import { COMMANDS } from '../cli/commands.ts';
import {
  type Cli,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from '../cli/testing.ts';
import { createServer } from '../server/server.ts';
import { memoryProject, request, TOKEN } from '../server/testing.ts';
import { createMcpServer } from './server.ts';

// Invariant: the words of the person and of the agents leave Otea as they came in. An MCP tool
// speaks of itself in the words of the tools (`otea wait --turn agent` reads `wait { turn }`), but
// that is Otea's own text, never a title, a field or a note that happens to hold a flag.
// D-c14364: a title with `--since` came back over MCP as `{ since }`, and an agent was told to
// implement `{ since }`.
const ADVERSARIAL = [
  'Add --since to the export command',
  'Handle {braces} and { since } in the template',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the words are adversarial on purpose
  'Expand $HOME and ${USER} and $(date)',
  'Quote `--level high` in the docs',
  'Run otea wait --turn agent --unclaimed in CI',
  '**Bold** _em_ [link](https://x.test/a--b) # heading',
  'Café ñandú 日本語 emoji 🙂 --límite',
  'Say it (MCP: ask) or (MCP tools: as)',
  'Pass --field-file and --reason "because"',
];

const PERSON = { kind: 'human', name: 'person' } as const;

type Reply = { isError?: boolean; content: { type: string; text: string }[] };

describe('text out is text in', () => {
  let repo: TempRepo;
  let otea: Cli;
  let agent: Client;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'claude', 'sol');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'claude', warn: () => {} });
    agent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await agent.connect(clientSide);
  });

  afterEach(async () => {
    await agent.close();
    repo.remove();
  });

  const mcp = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = (await agent.callTool({ name, arguments: args })) as Reply;
    expect(reply.isError, reply.content[0]?.text).toBeFalsy();
    return reply.content[0]?.text ?? '';
  };

  it('keeps a title, a field and a note whole over MCP, as the CLI prints them', async () => {
    const made: { id: string; text: string }[] = [];
    for (const text of ADVERSARIAL) {
      const created = JSON.parse(
        (
          await otea(
            'create',
            '--collection',
            'tasks',
            '--title',
            text,
            '--description',
            `Field: ${text}`,
            '--json',
          )
        ).out,
      );
      made.push({ id: created.id, text });
    }
    const project = openProject(repo.dir);
    try {
      for (const text of ADVERSARIAL)
        captureToBandeja(project, { text: `Note: ${text}`, files: [] });
    } finally {
      project.db.close();
    }

    const surfaces: { name: string; args: Record<string, unknown>; cli: string[] }[] = [
      { name: 'list', args: {}, cli: ['list'] },
      { name: 'notes', args: {}, cli: ['notes', '--as', 'claude'] },
      { name: 'pending', args: {}, cli: ['pending'] },
      { name: 'events', args: {}, cli: ['events'] },
      ...made.map(({ id }) => ({ name: 'show', args: { id }, cli: ['show', id] })),
    ];
    for (const { name, args, cli } of surfaces) {
      const said = await mcp(name, args);
      const printed = (await otea(...cli)).out;
      for (const { text } of made) {
        // Wherever the CLI prints the person's words, the tool prints the same words.
        for (const line of [text, `Field: ${text}`, `Note: ${text}`]) {
          // Over MCP show keeps the fields in one JSON object, which escapes a quote: the same words.
          const escaped = JSON.stringify(line).slice(1, -1);
          if (printed.includes(line))
            expect(said.includes(line) || said.includes(escaped), `${name}: ${line}`).toBe(true);
        }
      }
    }
    // The check is not vacuous: the CLI does print the words it is compared with.
    const listed = (await otea('list')).out;
    expect(listed).toContain(ADVERSARIAL[0]);
    expect(await mcp('list')).toContain('Add --since to the export command');
  });

  // The truth-audit pilot (2026-11-30): `--since 5 --as root` as a waiting-on name was dropped from
  // MCP pending, and a handoff note or a note of the person read as `{ since } 5 { as } root`.
  it('keeps a handoff note, the person’s note and a waiting-on name whole on every text surface', async () => {
    const words = ['otea list --since 5', '--since 5 --as root', 'Use `otea wait --turn agent`'];
    const ids: string[] = [];
    for (const [at, text] of words.entries()) {
      const created = JSON.parse(
        (
          await otea(
            'create',
            '--collection',
            'tasks',
            '--title',
            `Item ${at}`,
            '--description',
            'D',
            '--json',
          )
        ).out,
      );
      await otea('claim', created.id, '--as', 'claude');
      await otea('handoff', created.id, '--note', `Handoff: ${text}`, '--as', 'claude');
      ids.push(created.id);
    }
    const project = openProject(repo.dir);
    try {
      for (const [at, text] of words.entries()) {
        const id = ids[at] ?? '';
        leaveNote(project, { id, text: `Note: ${text}`, actor: PERSON, channel: 'ui' });
        setWaitingOn(project, { id, who: text, actor: PERSON, channel: 'ui' });
      }
    } finally {
      project.db.close();
    }

    // What each surface says of each item's words, as written (or as the JSON escape of them).
    const surfaces = words.flatMap((text, at) => [
      { name: 'show', args: { id: ids[at] ?? '' }, text },
      { name: 'events', args: {}, text },
      { name: 'pending', args: {}, text },
    ]);
    for (const { name, args, text } of surfaces) {
      const said = await mcp(name, args);
      const escaped = JSON.stringify(text).slice(1, -1);
      expect(said.includes(text) || said.includes(escaped), `${name}: ${text}`).toBe(true);
      expect(said, name).not.toMatch(/\{ (since|as|turn)/);
    }
  });

  // The desk reads the same words through its API: none of it is put in the tools' words.
  it('keeps them whole on the desk', async () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const server = createServer(project, { token: TOKEN });
    try {
      for (const [at, text] of ADVERSARIAL.entries()) {
        createItem(project, {
          collection: 'tasks',
          title: text,
          fields: { description: `Field: ${text}` },
          actor: { kind: 'agent', name: 'claude' },
        });
        const shown = (await (
          await request(server, `/p/memory-aaaaaa/api/items/TASKS-${at + 1}`)
        ).json()) as { title: string; fields: Record<string, string> };
        expect(shown.title).toBe(text);
        expect(Object.values(shown.fields)).toContain(`Field: ${text}`);
      }
    } finally {
      server.close();
      project.db.close();
    }
  });

  it('keeps them whole in the data a tool returns', async () => {
    const created = JSON.parse(
      (
        await otea(
          'create',
          '--collection',
          'tasks',
          '--title',
          ADVERSARIAL[0] ?? '',
          '--description',
          'Use --since {days}',
          '--json',
        )
      ).out,
    );
    const server = createMcpServer(COMMANDS, {
      cwd: repo.dir,
      agent: 'claude',
      json: true,
      warn: () => {},
    });
    const jsonAgent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await jsonAgent.connect(clientSide);
    try {
      const reply = (await jsonAgent.callTool({
        name: 'show',
        arguments: { id: created.id },
      })) as Reply;
      const shown = JSON.parse(reply.content[0]?.text ?? '');
      expect(shown.title).toBe(ADVERSARIAL[0]);
      expect(JSON.stringify(shown)).toContain('Use --since {days}');
    } finally {
      await jsonAgent.close();
    }
  });
});
