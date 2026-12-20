import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem } from '../app/items.ts';
import { createMcpServer } from '../mcp/server.ts';
import { selectEvents } from '../store/queries.ts';
import { COMMANDS } from './commands.ts';
import { landWorld, person, until, type World } from './land-testing.ts';

// The whole way of one item, with nothing stubbed: an agent claims it (Otea makes its copy and says what
// the copy lacks), works there, hands it in (the project's checks run and say what they found), the
// person approves through the desk's route, Otea lands it and pushes, the item closes once and the copy
// goes away. Over the command line and over MCP, the two ways an agent has. And what is not the plain
// way: checks that fail at the handoff, a main that moved and conflicts, a main that moved and breaks
// the checks, no remote, a server that is restarted in the middle. What only shows when the work of
// the copy, the checks and the landing are one thing.
type Said = { ok: boolean; text: string };

type Driver = {
  create: (title: string) => Promise<Said>;
  claim: (id: string) => Promise<Said>;
  update: (id: string) => Promise<Said>;
  // The first step's handoff: nothing to commit.
  step: (id: string) => Promise<Said>;
  next: () => Promise<Said>;
  // The handoff of the work in its copy: Otea commits there, runs the checks and, with a remote, pushes.
  hand: (id: string, note: string) => Promise<Said>;
  show: (id: string) => Promise<Said>;
};

const TITLE = 'Make it two';
const FIELDS = ['Cómo lo valido=existe', 'Clase de cambio=Otro'];

// The agent's commands as it types them.
const byCli = (w: World, remote: boolean): Driver => {
  const said = ({ code, out, err }: { code: number; out: string; err: string }): Said => ({
    ok: code === 0,
    text: `${out}${err}`,
  });
  return {
    create: async (title) =>
      said(
        await w.otea(
          'create',
          '--collection',
          'Cambios',
          '--title',
          title,
          '--field',
          `Qué quiero=${title}`,
          '--json',
        ),
      ),
    claim: async (id) => said(await w.otea('claim', id)),
    update: async (id) =>
      said(await w.otea('update', id, ...FIELDS.flatMap((field) => ['--field', field]))),
    step: async (id) => said(await w.otea('handoff', id)),
    next: async () => said(await w.otea('next', '--collection', 'Cambios', '--claim', '--copy')),
    hand: async (id, note) =>
      said(
        await w.asAgent(id)(
          'handoff',
          id,
          '--commit',
          ...(remote ? ['--push'] : []),
          '--note',
          note,
        ),
      ),
    show: async (id) => said(await w.otea('show', id)),
  };
};

// The same, as tools of an MCP server started where the agent's session is: the person's own folder.
function byMcp(
  w: World,
  remote: boolean,
): Driver & { open: () => Promise<void>; close: () => Promise<void> } {
  let client: Client | undefined;
  const call = async (name: string, args: Record<string, unknown>): Promise<Said> => {
    if (client === undefined) throw new Error('the MCP client is not open');
    const reply = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { ok: reply.isError !== true, text: reply.content.map(({ text }) => text).join('\n') };
  };
  return {
    open: async () => {
      const server = createMcpServer(COMMANDS, {
        cwd: w.repo.dir,
        agent: 'quill',
        warn: () => {},
      });
      client = new Client({ name: 'test', version: '0' });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      await client.connect(clientSide);
      // A session over MCP says which model it runs as once, before it writes (the profile tool).
      const declared = await call('profile', { model: 'claude-opus-5-5', effort: 'high' });
      if (!declared.ok) throw new Error(declared.text);
    },
    close: async () => {
      await client?.close();
      client = undefined;
    },
    create: (title) =>
      call('create', { collection: 'Cambios', title, field: [`Qué quiero=${title}`] }),
    claim: (id) => call('claim', { id }),
    update: (id) => call('update', { id, field: FIELDS }),
    step: (id) => call('handoff', { id }),
    next: () => call('next', { collection: 'Cambios', claim: true, copy: true }),
    hand: (id, note) =>
      call('handoff', { id, note, commit: '', ...(remote ? { push: true } : {}) }),
    show: (id) => call('show', { id }),
  };
}

// The person's folder has a file git ignores, which the agent's copy cannot have.
function ignoreAnEnvFile(w: World): void {
  w.repo.write('.gitignore', '.otea/\nnode_modules\n.env\n');
  w.git('add', '-A');
  w.git('commit', '-q', '-m', 'ignore .env');
  w.git('push', '-q', 'origin', 'main');
  w.repo.write('.env', 'TOKEN=not-for-the-copy\n');
}

describe.each(['CLI', 'MCP'] as const)('the whole way of one item, over %s', (via) => {
  const w = landWorld();
  const mcp = byMcp(w, true);
  const agent = (): Driver => (via === 'CLI' ? byCli(w, true) : mcp);
  beforeEach(async () => {
    if (via === 'MCP') await mcp.open();
  });
  afterEach(async () => {
    await mcp.close();
  });

  it('claims, works, hands in with the checks run, is approved, is landed by Otea and pushed, closes once and loses its copy', async () => {
    ignoreAnEnvFile(w);
    const checks = w.withChecks();
    const a = agent();
    expect((await a.create(TITLE)).ok).toBe(true);
    const id = 'CAM-1';
    expect((await a.claim(id)).ok).toBe(true);
    expect((await a.update(id)).ok).toBe(true);
    expect((await a.step(id)).ok).toBe(true);

    // Otea makes the copy at the claim, and says in one line what it lacks.
    const taken = await a.next();
    expect(taken.ok, taken.text).toBe(true);
    expect(taken.text).toContain(`Your copy: ${w.treeOf(id)}`);
    expect(taken.text).toContain('Your copy lacks .env (ignored by git: named here, never copied)');
    expect(existsSync(join(w.treeOf(id), '.env'))).toBe(false);
    // Otea wrote the Branch, signed as itself, and the person's folder is as it was.
    expect(w.git('status', '--porcelain')).toBe('');
    expect(w.git('branch', '--show-current')).toBe('main');

    // The agent works in its copy and hands in with one command: Otea commits, runs the checks on the
    // commit and pushes the branch.
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    const handed = await a.hand(id, `${TITLE}: it is two`);
    expect(handed.ok, handed.text).toBe(true);
    expect(handed.text).toMatch(/Otea ran the project's checks on [0-9a-f]{7}: tests passed/);
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    expect(checks.ran()).toEqual([tip]);
    // The review carries what ran: Otea's own run, on this commit, passed.
    w.project((p) => {
      expect(getItem(p, id).fields).toBeDefined();
      const ran = p.db.prepare('SELECT ok, tip FROM checks_run WHERE item_id = ?').all(id) as {
        ok: number;
        tip: string;
      }[];
      expect(ran).toEqual([{ ok: 1, tip }]);
    });
    const review = await a.show(id);
    expect(review.text).toContain(id);

    // The person approves on the desk's route; Otea lands it.
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.git('rev-parse', 'main')).toBe(tip);
    expect(readFileSync(join(w.repo.dir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      'two\n',
    );
    // The item closed once, as Otea's act, and nothing waits for anybody.
    expect(w.closings(id)).toEqual([{ kind: 'otea', name: 'otea' }]);
    expect(w.view(id)).toBeUndefined();
    // The checks ran once, on the commit that was handed in and landed as it was.
    expect(checks.ran()).toEqual([tip]);
    // The copy goes away, and the branch with it; the person's own ignored file stays.
    expect(await until(() => !existsSync(w.treeOf(id)), 30_000), 'the copy is still there').toBe(
      true,
    );
    expect(readFileSync(join(w.repo.dir, '.env'), 'utf8')).toContain('TOKEN');
    const closed = await a.show(id);
    expect(closed.text).toMatch(/landed by Otea|Done/i);
  }, 300_000);

  it('checks that fail at the handoff hand nothing in; the agent fixes it and the same command goes on', async () => {
    w.project(
      (p) =>
        void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node verify.mjs' }] }, person),
    );
    const a = agent();
    const id = 'CAM-1';
    await a.create(TITLE);
    await a.claim(id);
    await a.update(id);
    await a.step(id);
    expect((await a.next()).ok).toBe(true);
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    const before = w.remoteMain();

    // No verify.mjs yet: the check cannot pass, and Otea says which one, on which commit.
    const refused = await a.hand(id, `${TITLE}: first try`);
    expect(refused.ok).toBe(false);
    expect(refused.text).toMatch(/tests/);
    expect(refused.text).toMatch(/failed/);
    // Nothing was handed in: it is the agent's still, and the remote has nothing of it.
    w.project((p) => {
      expect(getItem(p, id).lease?.holder).toBe('quill');
      expect(
        selectEvents(p.db, id).some(
          ({ type, data }) => type === 'transitioned' && String(data.to).endsWith('__review'),
        ),
      ).toBe(false);
    });
    // (the agent's branch is its own on the remote; main is untouched)
    expect(w.remoteMain()).toBe(before);

    // The agent writes the check's script, in its copy, and runs the same command.
    writeFileSync(join(w.treeOf(id), 'verify.mjs'), 'process.exit(0);\n');
    const again = await a.hand(id, `${TITLE}: it is two, with its check`);
    expect(again.ok, again.text).toBe(true);
    expect(again.text).toMatch(/Otea ran the project's checks on [0-9a-f]{7}: tests passed/);
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.closings(id)).toHaveLength(1);
  }, 300_000);

  it('a main that moved and conflicts goes back to the agent with the files; it merges, hands in again, and what lands is what the person approved the second time', async () => {
    const checks = w.withChecks();
    const a = agent();
    const id = 'CAM-1';
    await a.create(TITLE);
    await a.claim(id);
    await a.update(id);
    await a.step(id);
    expect((await a.next()).ok).toBe(true);
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    expect((await a.hand(id, `${TITLE}: it is two`)).ok).toBe(true);
    // Somebody else changed the same line on main.
    w.moveRemote({ 'shared.txt': 'three\n' });
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    w.project((p) => {
      expect(w.bounced(p, id)).toBe(true);
      const last = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(String(last?.data.reason)).toContain('conflicts with what you handed in (shared.txt)');
    });
    // The agent is told so when it looks at the item, and takes it again.
    expect((await a.show(id)).text).toContain('shared.txt');
    expect((await a.claim(id)).ok).toBe(true);
    const tree = (...args: string[]) => w.git('-C', w.treeOf(id), ...args);
    tree('fetch', '-q', 'origin');
    expect(() => tree('merge', '--no-edit', 'origin/main')).toThrow();
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'three and two\n');
    tree('add', '-A');
    tree('commit', '-q', '-m', 'merge main');
    const again = await a.hand(id, `${TITLE}: merged with what changed on main`);
    expect(again.ok, again.text).toBe(true);
    const tip = tree('rev-parse', 'HEAD');
    // Round two: the person approves what the agent resolved, and it lands.
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.onRemote('show', 'main:shared.txt')).toBe('three and two');
    expect(w.closings(id)).toHaveLength(1);
    // The checks ran on each commit handed in and on no other.
    expect(new Set(checks.ran()).size).toBe(checks.ran().length);
    expect(checks.ran()).toContain(tip);
  }, 300_000);
});

describe('the whole way, where it is not the plain case (over the command line)', () => {
  const w = landWorld();

  it('a main that moved and breaks the checks once merged goes back to the agent with the lines that fail, and lands when it is right', async () => {
    // The check fails when the two changes meet: main grew a broken.txt, and shared.txt says two.
    w.repo.write(
      'verify.mjs',
      "import { existsSync, readFileSync } from 'node:fs';\nif (existsSync('broken.txt') && readFileSync('shared.txt', 'utf8').replace(/\\r\\n/g, '\\n') === 'two\\n') { console.error('FAIL broken.txt with a two'); process.exit(1); }\n",
    );
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'verify');
    w.git('push', '-q', 'origin', 'main');
    w.project(
      (p) =>
        void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node verify.mjs' }] }, person),
    );
    const a = byCli(w, true);
    const id = 'CAM-1';
    await a.create(TITLE);
    await a.claim(id);
    await a.update(id);
    await a.step(id);
    expect((await a.next()).ok).toBe(true);
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    expect((await a.hand(id, `${TITLE}: it is two`)).ok).toBe(true);
    const moved = w.moveRemote({ 'broken.txt': 'x\n' });
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(moved);
    w.project((p) => {
      const last = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(String(last?.data.reason)).toContain('the checks fail');
      expect(String(last?.data.reason)).toContain('FAIL broken.txt with a two');
    });
    // The agent merges main, makes it right and hands it in again; the person approves it.
    expect((await a.claim(id)).ok).toBe(true);
    w.git('-C', w.treeOf(id), 'fetch', '-q', 'origin');
    w.git('-C', w.treeOf(id), 'merge', '--no-edit', 'origin/main');
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two, and broken is fine\n');
    const again = await a.hand(id, `${TITLE}: right with broken.txt`);
    expect(again.ok, again.text).toBe(true);
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
  }, 300_000);

  it('a server restarted in the middle: the agent keeps waiting, a server that starts later lands what was approved, once, and the agent hears it', async () => {
    const checks = w.withChecks();
    const a = byCli(w, true);
    const id = 'CAM-1';
    await a.create(TITLE);
    await a.claim(id);
    await a.update(id);
    await a.step(id);
    expect((await a.next()).ok).toBe(true);
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    expect((await a.hand(id, `${TITLE}: it is two`)).ok).toBe(true);
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');

    // The agent waits for the item, in its own process (as `handoff --wait` does).
    const waiting = w.asAgent(id)('wait', id, '--timeout', '120s');
    const listening = () =>
      w.project(
        (p) =>
          p.db
            .prepare("SELECT 1 AS x FROM agents WHERE name = 'quill' AND waiting_turn = 'item'")
            .get() !== undefined,
      );
    expect(await until(listening, 30_000), 'the wait never started').toBe(true);
    // The approval is written and the server that took it is gone before it landed.
    w.approveHeld(id);
    expect(w.view(id)).toMatchObject({ by: 'otea', state: 'pending' });
    expect(w.remoteMain()).not.toBe(tip);
    // The next server finds what is approved and lands it on its own clock.
    const landed = await w.server(id);
    expect(landed, JSON.stringify(w.view(id))).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.closings(id)).toEqual([{ kind: 'otea', name: 'otea' }]);
    const heard = await waiting;
    expect(heard.code, `${heard.out}${heard.err}`).toBe(0);
    expect(heard.out).toContain(`${id} was approved by the person and landed by Otea: main is at`);
    // The checks were not run again on a commit that landed as it was handed in.
    expect(checks.ran()).toEqual([tip]);
  }, 300_000);
});

describe('the whole way, with no remote (over the command line)', () => {
  const w = landWorld({ noRemote: true });

  it('Otea lands it in the person’s own main, and the copy goes away', async () => {
    const checks = w.withChecks();
    const a = byCli(w, false);
    const id = 'CAM-1';
    await a.create(TITLE);
    await a.claim(id);
    await a.update(id);
    await a.step(id);
    expect((await a.next()).ok).toBe(true);
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    const handed = await a.hand(id, `${TITLE}: it is two`);
    expect(handed.ok, handed.text).toBe(true);
    expect(handed.text).toMatch(/tests passed/);
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    expect(w.git('rev-parse', 'main')).not.toBe(tip);
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    // Nothing is pushed: there is nowhere to; the person's own main holds it.
    expect(w.git('rev-parse', 'main')).toBe(tip);
    expect(w.git('remote')).toBe('');
    expect(w.closings(id)).toEqual([{ kind: 'otea', name: 'otea' }]);
    expect(checks.ran()).toEqual([tip]);
    expect(await until(() => !existsSync(w.treeOf(id)), 30_000), 'the copy is still there').toBe(
      true,
    );
  }, 300_000);
});
