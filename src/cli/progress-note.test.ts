import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { showItem } from '../app/items.ts';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { PROGRESS_MAX } from '../core/progress.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, seedOnce, type TempRepo } from './testing.ts';

const HUMAN = { kind: 'human', name: 'human' } as const;
const TRIED = 'Tried the flex layout: the button overflows on the phone.\nLeft: the dark theme.';
const SAID = 'Tried the flex layout: the button overflows on the phone. Left: the dark theme.';

// The progress note (0.38): the holder leaves what it tried and what is left, and whoever takes the
// item over reads it, as the holder's own words, under its name and with its time.
describe('the progress note', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (_cli, dir) => {
    const person = cliAt(dir);
    await person('init', '--local', '--template', 'none');
    await person('board', 'add', 'Changes', '--template', 'todos', '--lang', 'en');
    declareProfiles(dir, 'quill', 'wren', 'sol');
  });

  beforeEach(async () => {
    ({ repo, otea } = seeded.fresh());
    await ok(
      'create',
      '--collection',
      'Changes',
      '--title',
      'Bigger button',
      '--field',
      'What is needed=a bigger button',
      '--as',
      'sol',
    );
  }, 120_000);

  afterEach(() => repo.remove());

  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const view = () => {
    const project = openProject(repo.dir);
    try {
      return showItem(project, 'TOD-1', { actor: HUMAN, channel: 'ui' });
    } finally {
      project.db.close();
    }
  };

  it('is left by the holder with a beat and read by the agent that takes the item over', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    await ok('heartbeat', 'TOD-1', '--note', TRIED, '--as', 'quill');
    await ok('release', 'TOD-1', '--as', 'quill');

    const next = (await ok('next', '--claim', '--as', 'wren')).out;
    expect(next).toContain('Progress note from quill (');
    expect(next).toContain(`not checked by Otea: «${SAID}»`);
    for (const argv of [
      ['show', 'TOD-1', '--as', 'wren'],
      ['claim', 'TOD-1', '--as', 'wren'],
    ])
      expect((await ok(...argv)).out).toContain(`«${SAID}»`);
    // The page reads it under the agent's name, as it was written.
    expect(view().progress).toMatchObject({ by: 'quill', text: TRIED });
    expect((await ok('events', '--item', 'TOD-1')).out).toContain('progress');
  });

  it('is left as the holder lets go, and the latest one stands', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    await ok('heartbeat', 'TOD-1', '--note', 'First try.', '--as', 'quill');
    await ok('release', 'TOD-1', '--note', 'Second try; left: the icons.', '--as', 'quill');

    expect(view().progress?.text).toBe('Second try; left: the icons.');
    const out = (await ok('claim', 'TOD-1', '--as', 'wren')).out;
    expect(out).toContain('«Second try; left: the icons.»');
    expect(out).not.toContain('First try');
  });

  it('keeps a long step notice going when a note is left beside it', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    await ok('heartbeat', 'TOD-1', '--ttl', '30m', '--doing', 'the whole suite', '--as', 'quill');
    await ok('heartbeat', 'TOD-1', '--note', 'Suite running.', '--as', 'quill');

    expect(view().notice?.doing).toBe('the whole suite');
  });

  it('is only the holder’s to write, short and never empty', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    const other = await otea('heartbeat', 'TOD-1', '--note', 'Mine now.', '--as', 'wren');
    expect(other.code).not.toBe(0);
    for (const note of ['  ', 'x'.repeat(PROGRESS_MAX + 1)]) {
      const refused = await otea('heartbeat', 'TOD-1', '--note', note, '--as', 'quill');
      expect(refused.code).not.toBe(0);
    }
    // A release that is refused for its note keeps the lease and writes nothing.
    const refused = await otea('release', 'TOD-1', '--note', ' ', '--as', 'quill');
    expect(refused.code).not.toBe(0);
    expect(view().lease?.holder).toBe('quill');
    expect(view().progress).toBeUndefined();
  });

  it('ends once the item is handed on: a later round does not read an old one', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    await ok('heartbeat', 'TOD-1', '--note', TRIED, '--as', 'quill');
    await ok('handoff', 'TOD-1', '--field', 'What I did=Done.', '--note', 'Done.', '--as', 'quill');
    expect(view().progress).toBeUndefined();

    const project = openProject(repo.dir);
    try {
      sendBackItem(project, { id: 'TOD-1', actor: HUMAN, channel: 'ui', reason: 'Bigger still' });
    } finally {
      project.db.close();
    }
    expect((await ok('claim', 'TOD-1', '--as', 'wren')).out).not.toContain('Progress note');
  });

  it('reaches an agent over MCP with the words as they were written', async () => {
    await ok('claim', 'TOD-1', '--as', 'quill');
    await ok('release', 'TOD-1', '--note', 'Ran otea wait TOD-1 and got nothing.', '--as', 'quill');
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'wren', warn: () => {} });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'codex', version: '1' });
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const done = await client.callTool({ name: 'claim', arguments: { id: 'TOD-1' } });
      const text = (done.content as { text: string }[]).map((part) => part.text).join('\n');
      expect(text).toContain('«Ran otea wait TOD-1 and got nothing.»');
    } finally {
      await client.close();
    }
  });
});
