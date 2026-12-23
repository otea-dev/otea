import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markStored } from '../app/evidence-marks.ts';
import { attachFiles, createItemWithEvidence } from '../app/intake.ts';
import { liveBoardOf } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { creatures } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { createMcpServer } from '../mcp/server.ts';
import { updateItemState } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// Some commands make their answer from another one: the marks told in it must still be in the
// answer, with the person's words as typed, and count as told once it is out.

const ZONE = { x: 10, y: 20, w: 100, h: 50, text: 'make it blue, after otea wait --turn agent' };
const ZONE_LINE = `1. zone at x 10, y 20, 100 × 50 px: ${ZONE.text}`;
const PERSON = { actor: { kind: 'human', name: 'human' }, channel: 'ui' } as const;
// An agent that starts the new way: its first claim declares its profile.
const NEW_WAY = ['--model', 'claude-sonnet-5-5', '--effort', 'medium', '--harness', 'claude-code'];

let repo: TempRepo;
let otea: Cli;

const asPerson = <T>(use: (project: Project) => T): T => {
  const project = openProject(repo.dir);
  try {
    return use(project);
  } finally {
    project.db.close();
  }
};

const mark = (id: string, picture: number) =>
  asPerson((project) =>
    markStored(project, {
      id,
      evidence: picture,
      marks: { w: 320, h: 200, marks: [ZONE] },
      ...PERSON,
    }),
  );

const list = async () => {
  const listed = await otea('list', '--as', 'newbie');
  expect(listed.code, listed.err).toBe(0);
  return listed.out;
};

beforeEach(async () => {
  repo = tempGitRepo();
  otea = cliAt(repo.dir, { OTEA_AGENT: 'maker' });
  await cliAt(repo.dir)('init', '--local', '--template', 'none');
  declareProfiles(repo.dir, 'maker');
});

afterEach(() => repo.remove());

describe('next --claim, whose answer is written again for the agent’s own copy', () => {
  // An item of a board that lands a branch, in the agent's step, with a marked picture on it.
  const item = async (): Promise<void> => {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo.dir, stdio: 'ignore' });
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'start');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    const made = asPerson((project) => {
      const found = createItemWithEvidence(
        project,
        {
          collection: 'Cambios',
          title: 'Port',
          fields: { 'Qué quiero': 'another port', Rama: 'cambio/port' },
          ...PERSON,
        },
        [{ filename: 'shot.png', bytes: pngBytes(320, 200) }],
      );
      const step = liveBoardOf(project, 'Cambios')?.def.steps.find((s) => s.name === 'Hacerlo');
      if (!step) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        found.id,
        stateOf({ step: step.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
      return [found.id, found.evidence[0]?.id as number] as const;
    });
    mark(...made);
  };

  const claim = async () => {
    const done = await otea(
      'next',
      '--collection',
      'Cambios',
      '--claim',
      ...NEW_WAY,
      '--as',
      'newbie',
    );
    expect(done.code, done.err).toBe(0);
    return done.out;
  };

  it('with Otea doing the paperwork, the marks it gave are not said again', async () => {
    await item();
    asPerson((project) => setPaperwork(project, 'otea', PERSON.actor));

    expect(await claim()).toContain(ZONE_LINE);
    expect(await list()).not.toContain('marked');
  }, 60_000);

  it('nor where it says it makes no copy', async () => {
    await item();
    asPerson((project) => setPaperwork(project, 'agent', PERSON.actor));

    const said = await claim();
    expect(said).toContain('Otea makes no copy for you');
    expect(said).toContain(ZONE_LINE);
    expect(await list()).not.toContain('marked');
  }, 60_000);
});

describe('a question or a handoff that goes on from its own answer', () => {
  let id: string;
  let picture: number;
  let agent: Client;

  const call = async (name: string, args: Record<string, unknown>) =>
    ((await agent.callTool({ name, arguments: args })) as { content: { text: string }[] }).content
      .map(({ text }) => text)
      .join('\n');

  // Counted as told on the server's next turn of the loop, after it handed the result back.
  const counted = () => new Promise((resume) => setImmediate(resume));

  beforeEach(async () => {
    [id, picture] = asPerson((project) => {
      publishAs(project, creatures(), 'bcreatures');
      const made = createItemWithEvidence(
        project,
        { collection: 'Criaturas', title: 'Owl', fields: { fdesc: 'an owl' }, ...PERSON },
        [{ filename: 'shot.png', bytes: pngBytes(320, 200) }],
      );
      return [made.id, made.evidence[0]?.id as number] as const;
    });
    const claimed = await otea(
      'next',
      '--collection',
      'Criaturas',
      '--claim',
      ...NEW_WAY,
      '--as',
      'newbie',
    );
    expect(claimed.code, claimed.err).toBe(0);
    const server = createMcpServer(COMMANDS, { cwd: repo.dir, agent: 'newbie', warn: () => {} });
    agent = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await agent.connect(clientSide);
    mark(id, picture);
  }, 60_000);

  afterEach(() => agent.close());

  const question = { options: ['a', 'b'] };

  it('a question says them, the words as typed, once', async () => {
    const asked = await call('ask', { id, question: 'Blue or red?', ...question });
    await counted();

    expect(asked).toContain(ZONE_LINE);
    expect(await list()).not.toContain('marked');
  }, 60_000);

  it('a question that waits says them too, once', async () => {
    const asked = await call('ask', {
      id,
      question: 'Blue or red?',
      ...question,
      wait: true,
      timeout: '1s',
    });
    await counted();

    expect(asked).toContain(ZONE_LINE);
    expect(await list()).not.toContain('marked');
  }, 60_000);

  // On the command line the wait also says on stderr what an agent is told at a command.
  const zonesIn = ({ out, err }: { out: string; err: string }) =>
    `${out}\n${err}`.split(ZONE_LINE).length - 1;

  it('on the command line a question that waits prints them once in all', async () => {
    const done = await otea(
      'ask',
      id,
      'Blue or red?',
      '--option',
      'a',
      '--option',
      'b',
      '--wait',
      '--timeout',
      '1',
      '--as',
      'newbie',
    );

    expect(done.code, done.err).toBe(13);
    expect(done.out).toContain(ZONE_LINE);
    expect(zonesIn(done)).toBe(1);
    expect(await list()).not.toContain('marked');
  }, 60_000);

  it('and so does a handoff that waits', async () => {
    asPerson((project) =>
      attachFiles(project, { id, actor: { kind: 'agent', name: 'newbie' }, channel: 'cli' }, [
        { filename: 'art.png', bytes: pngBytes(64, 64), module: 'eart' },
      ]),
    );

    const done = await otea(
      'handoff',
      id,
      '--note',
      'drawn',
      '--wait',
      '--timeout',
      '1',
      '--as',
      'newbie',
    );

    expect(done.code, done.err).toBe(13);
    expect(zonesIn(done)).toBe(1);
    expect(await list()).not.toContain('marked');
  }, 60_000);

  it('a handoff that waits says them, once', async () => {
    const art = join(repo.dir, 'art.png');
    writeFileSync(art, pngBytes(64, 64));
    asPerson((project) =>
      attachFiles(project, { id, actor: { kind: 'agent', name: 'newbie' }, channel: 'cli' }, [
        { filename: 'art.png', bytes: pngBytes(64, 64), module: 'eart' },
      ]),
    );

    const handed = await call('handoff', { id, note: 'drawn', wait: true, timeout: '1s' });
    await counted();

    expect(handed).toContain(ZONE_LINE);
    expect(await list()).not.toContain('marked');
  }, 60_000);
});
