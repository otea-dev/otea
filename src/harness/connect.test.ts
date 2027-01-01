import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { processStartAsync } from '../app/process-start.ts';
import { acp } from './acp.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import type { ConnectionInput, HarnessConnection, HarnessEvent, Picture } from './types.ts';

// The three connectors against a program of the tests that speaks their protocols
// (fake/testing-harness.ts), through the one interface the server uses.

const FAKE = fileURLToPath(new URL('./fake/testing-harness.ts', import.meta.url));
const CONNECT = { claude, codex, acp };
type Kind = keyof typeof CONNECT;
const KINDS = Object.keys(CONNECT) as Kind[];

// By its own name, which is the one a request says (macOS's temporary folder is a link).
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-harness-test-')));
// At the end and not after each test: the tests run side by side.
const open: HarnessConnection[] = [];
afterAll(async () => {
  await Promise.all(open.map((each) => each.close()));
  rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
});

type More = Partial<ConnectionInput> & {
  // What to do with each request as it comes; none leaves it waiting.
  yes?: boolean;
};

function harness(kind: Kind, broken = 'ok', more: More = {}) {
  const { yes, ...input } = more;
  const events: HarnessEvent[] = [];
  const waiting: { type: HarnessEvent['type']; done: () => void }[] = [];
  const connection = CONNECT[kind]({
    command: process.execPath,
    prefix: ['--disable-warning=ExperimentalWarning', FAKE, kind, broken],
    cwd: folder,
    env: { ...process.env, MARK: 'mine' },
    instructions: 'THE RULES',
    allowed: ['otea'],
    writable: [folder],
    ...input,
    onEvent: (event) => {
      events.push(event);
      if (event.type === 'ask' && yes !== undefined) connection.answer(event.id, yes);
      for (const each of waiting.splice(0))
        if (each.type === event.type) each.done();
        else waiting.push(each);
    },
  });
  open.push(connection);
  const next = (type: HarnessEvent['type']) =>
    new Promise<void>((done) => waiting.push({ type, done }));

  // Sends one message and answers with what the turn did.
  const say = async (text: string, pictures?: Picture[]) => {
    const from = events.length;
    const over = Promise.race([next('done'), next('ended')]);
    connection.send(text, pictures);
    await over;
    // Up to the end of this turn: a turn the program began by itself may be in already.
    const since = events.slice(from);
    const mine = since.slice(
      0,
      since.findIndex((each) => each.type === 'done' || each.type === 'ended') + 1,
    );
    const last = mine.at(-1);
    return {
      events: mine,
      last,
      types: mine.map((each) => each.type),
      text: last?.type === 'done' ? last.text : '',
      failed:
        last?.type === 'done' ? last.failed?.kind : last?.type === 'ended' ? last.kind : undefined,
    };
  };
  const state = async (pictures?: Picture[]) =>
    JSON.parse((await say('state', pictures)).text) as Record<string, unknown>;
  return { connection, events, say, next, state };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Whether the process that had `pid` at `told` still runs. Windows soon gives an ended one's id to
// another process: one that started later is not it. A start that cannot be read says nothing.
const runs = async (pid: number, told: number) => {
  if (!alive(pid)) return false;
  if (process.platform !== 'win32') return true;
  const started = await processStartAsync(pid, true);
  return started === undefined ? alive(pid) : started <= told;
};
const running = (pids: number[], told: number) => Promise.all(pids.map((pid) => runs(pid, told)));
// Longer than a read of the start takes on a busy machine.
const GONE = { timeout: 60_000 };

describe.concurrent.each(KINDS)('the %s connector', (kind) => {
  it('starts, says what it has, and holds a conversation piece by piece', async () => {
    const it = harness(kind);
    const began = await it.connection.start();

    expect(began).toMatchObject({ resumed: false, version: '9.9.9', model: 'one' });
    expect(began.pid).toBeGreaterThan(0);
    expect(began.session).toBeTruthy();
    expect(began.models.map((each) => each.id)).toEqual(['one', 'two']);
    expect(began.models[0]?.efforts).toEqual(['low', 'medium', 'high']);
    // Its automatic mode where it has one.
    expect(began.permission).toBe('auto');
    expect(began.permissions).toContain('ask');

    expect((await it.say('remember marea')).text).toBe('ok');
    expect((await it.say('which word')).text).toBe('marea');

    const talk = await it.say('hello');
    expect(talk.types.filter((each) => each === 'text')).toHaveLength(4);
    expect(talk.text).toBe('The answer is marea.');
    expect(talk.failed).toBeUndefined();

    // A tool between two stretches of words: a new block, and both stretches are in the answer.
    const tool = await it.say('tool');
    expect(tool.events).toContainEqual({ type: 'tool', id: 't1', what: 'ls -la' });
    expect(tool.events).toContainEqual({ type: 'tool-done', id: 't1', failed: false });
    expect(tool.types.indexOf('block')).toBeGreaterThan(tool.types.indexOf('tool'));
    expect(tool.text).toBe('Looking.\n\nDone now.');

    const seen = await it.state([{ type: 'image/png', data: Buffer.from('x') }]);
    expect(seen).toMatchObject({ rules: 'THE RULES', pictures: 1, env: 'mine' });
  });

  it('asks the person, and does what they say', async () => {
    const yes = harness(kind, 'ok', { yes: true });
    await yes.connection.start();
    const ran = await yes.say('ask mkdir made');
    expect(ran.events).toContainEqual(
      expect.objectContaining({ type: 'ask', what: expect.stringMatching(/^mkdir made$/m) }),
    );
    expect(ran.text).toBe('ran');

    const no = harness(kind, 'ok', { yes: false });
    await no.connection.start();
    expect((await no.say('ask mkdir made')).text).toBe('not run');
  });

  it('stops a turn, takes back what it asked, and goes on', async () => {
    const it = harness(kind);
    await it.connection.start();

    const long = it.say('long');
    await it.next('text');
    expect(() => it.connection.send('again')).toThrow('a turn is already running');
    const asked = Date.now();
    await it.connection.stop();
    const stopped = await long;
    expect(stopped.last).toMatchObject({ type: 'done', stopped: true });
    expect(stopped.failed).toBeUndefined();
    // The program stopped it: soon, with less than the whole text, and it is still there.
    expect(Date.now() - asked).toBeLessThan(4_000);
    expect(stopped.text.length).toBeLessThan('wave '.length * 2_000);
    expect(stopped.types).not.toContain('ended');

    const asking = it.say('ask mkdir made');
    await it.next('ask');
    await it.connection.stop();
    expect((await asking).types).toContain('ask-gone');
    // A stop with no turn running cuts nothing.
    await it.connection.stop();
    expect((await it.say('hello')).last).toMatchObject({ type: 'done', stopped: false });
  });

  // Otea lets go of a turn of its own gently. Only Claude Code says what it has at work in the
  // background, so only there: another may end it with the turn.
  it('lets a turn go when asked gently only where it can tell what would end with it', async () => {
    const it = harness(kind);
    await it.connection.start();
    const turn = it.say(kind === 'claude' ? 'long' : 'slow 500');
    await it.next('text');
    await it.connection.stop({ gentle: true });
    expect((await turn).last).toMatchObject({ type: 'done', stopped: kind === 'claude' });
    expect((await it.say('hello')).last).toMatchObject({ type: 'done', stopped: false });
  });

  // One that goes on finishes: its program is never ended for it, and its answer is whole.
  it('lets a turn that does not stop finish when asked gently', async ({ expect }) => {
    const it = harness(kind, 'ignores-stop');
    await it.connection.start();
    const slow = it.say('slow 6500');
    await it.next('tool');
    await it.connection.stop({ gentle: true });
    const over = await slow;
    expect(over.last).toMatchObject({ type: 'done', stopped: false });
    expect(over.failed).toBeUndefined();
    expect(over.text).toBe('Looking.\n\nDone now.');
    expect(it.events.map((each) => each.type)).not.toContain('ended');
  });

  it('changes model, effort and permissions, and reads the plan', async () => {
    const it = harness(kind);
    await it.connection.start();
    await it.connection.setModel('two');
    await it.connection.setEffort('low');
    await it.connection.setPermission('full');

    const now = await it.state();
    expect(now).toMatchObject({ model: 'two', effort: 'low' });
    expect(now.mode).toBe({ claude: 'bypassPermissions', codex: 'never/user', acp: 'yolo' }[kind]);

    const usage = await it.connection.usage();
    expect(usage.windows.map(({ minutes, percent }) => [minutes, percent])).toEqual(
      kind === 'acp' ? [] : [[300, 12]],
    );
  });

  it('resumes a session, and says when it had to begin a new one', async () => {
    const kept = harness(kind, 'ok', { resume: 'kept' });
    expect(await kept.connection.start()).toMatchObject({ resumed: true });
    const gone = harness(kind, 'ok', { resume: 'gone' });
    const began = await gone.connection.start();
    expect(began.resumed).toBe(false);
    expect(began.session).not.toBe('gone');
    expect((await gone.say('hello')).text).toBe('The answer is marea.');
  });

  it("says why a turn failed, in the service's words", async () => {
    const it = harness(kind);
    await it.connection.start();
    expect((await it.say('limit')).last).toMatchObject({
      failed: { kind: 'refused', said: expect.stringContaining('usage limit') },
    });
    expect((await it.say('login')).failed).toBe('signed-out');
    expect((await it.say('nothing')).failed).toBe('protocol');
    expect((await it.say('hello')).failed).toBeUndefined();
  });

  // What an update of a harness might break. Never a wait with no end, never a lost answer unsaid.
  it.each([
    ['does-not-start', 'protocol'],
    ['silent-at-start', 'silent'],
    ...(kind === 'claude' ? [] : ([['unknown-protocol', 'protocol']] as const)),
    ['signed-out', 'signed-out'],
  ] as const)('fails to start when it %s', async (broken, expected) => {
    const it = harness(kind, broken, broken === 'silent-at-start' ? { startMs: 2_000 } : {});
    await expect(it.connection.start()).rejects.toMatchObject({ kind: expected });
    expect(it.events).toEqual([]);
  });

  it.each([
    ['silent-after-message', 'ended', 'silent'],
    ['dies-half-way', 'ended', 'ended'],
    // Claude Code and Codex send the words whole at the end too, so nothing is lost.
    ['pieces-renamed', 'done', kind === 'acp' ? 'protocol' : undefined],
    ['end-renamed', 'ended', 'silent'],
    ['says-more', 'done', undefined],
  ] as const)('a program that is %s', async (broken, type, failed) => {
    const it = harness(kind, broken, { quietMs: 4_000 });
    await it.connection.start();
    const turn = await it.say('hello');
    expect(turn.last?.type).toBe(type);
    expect(turn.failed).toBe(failed);
    if (type === 'done' && !failed) expect(turn.text).toBe('The answer is marea.');
    if (type === 'ended') expect(() => it.connection.send('again')).toThrow();
  });

  it('waits past the silence limit for a tool that runs and a request that waits', async () => {
    const it = harness(kind, 'ok', { quietMs: 2_500 });
    await it.connection.start();
    expect((await it.say('slow 3500')).text).toBe('Looking.\n\nDone now.');

    const asking = it.say('ask mkdir made');
    await it.next('ask');
    await new Promise((done) => setTimeout(done, 3_500));
    const ask = it.events.findLast((each) => each.type === 'ask');
    it.connection.answer(ask?.type === 'ask' ? ask.id : '', true);
    expect((await asking).text).toBe('ran');
  });

  it('keeps a request that comes between turns until it is answered', async ({ expect }) => {
    const it = harness(kind);
    await it.connection.start();
    await it.say('later mkdir made');
    await expect.poll(() => it.events.some((each) => each.type === 'ask')).toBe(true);
    await it.say('hello');
    expect(it.events.map((each) => each.type)).not.toContain('ask-gone');
    const ask = it.events.find((each) => each.type === 'ask');
    it.connection.answer(ask?.type === 'ask' ? ask.id : '', true);
    await expect.poll(async () => (await it.state()).later).toBe(true);
  });

  it('ends the session on a line it cannot read, and says so', async () => {
    const it = harness(kind);
    await it.connection.start();
    const turn = await it.say('odd');
    expect(turn.last).toMatchObject({ type: 'ended', kind: 'protocol', said: expect.any(String) });
    expect(() => it.connection.send('again')).toThrow();
  });

  it('ends a program that does not stop when asked, and says so', async ({ expect }) => {
    const it = harness(kind, 'ignores-stop');
    await it.connection.start();
    const long = it.say('long');
    await it.next('text');
    await it.connection.stop();
    const stopped = await long;
    expect(stopped.last).toMatchObject({ type: 'done', stopped: true });
    await expect
      .poll(() => it.events.at(-1), { timeout: 10_000 })
      .toMatchObject({ type: 'ended', kind: 'protocol' });
    expect(() => it.connection.send('again')).toThrow();
  });

  // The test's own `expect`: the shared one cannot poll while tests run side by side.
  it('ends everything below it when it closes, and tells nothing after', async ({ expect }) => {
    const it = harness(kind);
    await it.connection.start();
    const pids = (await it.say('child')).text.split(' ').map(Number);
    const told = Date.now();
    expect(pids.map(alive)).toEqual([true, true]);

    const events = it.events.length;
    await it.connection.close();
    await expect.poll(() => running(pids, told), GONE).toEqual([false, false]);
    expect(it.events).toHaveLength(events);
  }, 150_000);

  it('ends what it left running when it ends by itself', async ({ expect }) => {
    const it = harness(kind);
    await it.connection.start();
    const pids = (await it.say('leave')).text.split(' ').map(Number);
    const told = Date.now();
    await expect.poll(() => running(pids, told), GONE).toEqual([false, false]);
  }, 150_000);

  it('is not there', async () => {
    const it = harness(kind, 'ok', { command: join(folder, 'no-such-program'), prefix: [] });
    await expect(it.connection.start()).rejects.toMatchObject({ kind: 'not-found' });
  });
});

describe.concurrent('what only some of them do', () => {
  it.for(['claude', 'codex'] as const)(
    '%s tells a turn it began by itself',
    async (kind, { expect }) => {
      const it = harness(kind);
      await it.connection.start();
      expect((await it.say('own')).text).toBe('The answer is marea.');
      // Its events may all have come with the first turn's: they are looked for, not waited for.
      await expect.poll(() => it.events.filter((each) => each.type === 'done')).toHaveLength(2);
      expect(it.events.map((each) => each.type)).toContain('own-turn');
      expect(it.events.at(-1)).toMatchObject({ type: 'done', text: 'The agent finished.' });
    },
  );

  // For Claude Code the allowed commands go to the program itself; the others ask and are answered.
  it.each(['codex', 'acp'] as const)(
    '%s runs a plain call of an allowed command unasked, and asks for any other',
    async (kind) => {
      const it = harness(kind, 'ok', { yes: false });
      await it.connection.start();
      const own = await it.say('ask otea show 3');
      expect(own.types).not.toContain('ask');
      expect(own.text).toBe('ran');
      const more = await it.say('ask otea show 3 && rm -r .');
      expect(more.types).toContain('ask');
      expect(more.text).toBe('not run');
    },
  );

  it('codex asks, with the whole command, for what only looks like an allowed call', async () => {
    const it = harness('codex', 'ok', { yes: false });
    await it.connection.start();
    for (const [verb, command] of [
      ['raw', './x.sh -c otea'],
      // What it says its command does is not the command: never accepted on that word.
      ['actions', 'otea show 3'],
    ]) {
      const turn = await it.say(`${verb} ${command}`);
      expect(turn.events).toContainEqual(
        expect.objectContaining({
          type: 'ask',
          what: `(Codex may run it outside its sandbox)\n${command}`,
        }),
      );
      expect(turn.text).toBe('not run');
    }
  });

  it('codex asks before every command and change, and in edits accepts changes of the project alone', async () => {
    const edits = harness('codex', 'ok', { permission: 'edits', yes: false });
    await edits.connection.start();
    expect((await edits.state()).mode).toBe('untrusted/user');
    const inside = await edits.say('patch in.txt');
    expect(inside.types).not.toContain('ask');
    expect(inside.text).toBe('ran');
    for (const path of ['../out.txt', '.git/hooks/pre-commit']) {
      const outside = await edits.say(`patch ${path}`);
      expect(outside.types).toContain('ask');
      expect(outside.text).toBe('not run');
    }

    const ask = harness('codex', 'ok', { permission: 'ask', yes: false });
    await ask.connection.start();
    expect((await ask.say('patch in.txt')).types).toContain('ask');
  });

  it.for(['claude', 'codex', 'acp'] as const)(
    '%s says whether a change made during a turn holds now or from the next',
    async (kind, { expect }) => {
      const it = harness(kind);
      await it.connection.start();
      const long = it.say('long');
      await it.next('text');
      const holds = kind === 'codex' ? 'next' : 'now';
      expect(await it.connection.setPermission('ask')).toBe(holds);
      expect(await it.connection.setModel('two')).toBe(holds);
      expect(await it.connection.setEffort('low')).toBe(holds);
      await it.connection.stop();
      await long;
      expect(await it.connection.setPermission('full')).toBe('now');
    },
  );

  it('an agent is taken at its word only for a command it runs itself, and only once', async () => {
    const it = harness('acp', 'ok', { yes: false });
    await it.connection.start();
    for (const verb of ['mcp', 'always', 'args'])
      expect((await it.say(`${verb} otea show 3`)).types).toContain('ask');
  });

  // What the real programs were seen to ask is in requests.test.ts; here, what their protocols allow
  // besides.
  it('a request says all that a yes would allow', async () => {
    const told = async (kind: Kind, message: string) => {
      const it = harness(kind, 'ok', { yes: false, permission: 'ask' });
      await it.connection.start();
      return (await it.say(message)).events.flatMap((each) =>
        each.type === 'ask' ? each.what.split('\n') : [],
      );
    };
    // To write there from now on, and not this change alone.
    expect(await told('codex', 'patch root/a.txt')).toEqual([
      'Write, from now on: /srv',
      `Write: ${join(folder, 'root', 'a.txt')}`,
      '+ x',
    ]);
    expect(await told('acp', 'args rm')).toEqual(['{"args":["--all"]}', 'rm']);
    // An edit that runs a command too, and one told only as the agent draws it.
    expect(await told('acp', 'edit rm x')).toEqual([
      'Edit: Run',
      '/srv/a.txt',
      '{"command":"rm x"}',
    ]);
    expect(await told('acp', 'drawn')).toEqual([
      'Edit: Run',
      '/srv/a.txt',
      '- was',
      '+ is',
      '/srv/b.txt:',
      '+ new',
    ]);
    // A yes that would hold for good says so.
    expect(await told('acp', 'always rm x')).toEqual(['Only yes: Always allow', 'rm x']);
  });

  it.each(KINDS)('what %s says of a failure is told without its secrets', async (kind) => {
    const it = harness(kind);
    await it.connection.start();
    const { last } = await it.say(
      'fails no route to https://ana:hunter22@proxy.test/v1?api_key=0123456789 for {"token":"abcdefghij"}',
    );
    const said = last?.type === 'done' ? last.failed?.said : '';
    expect(said).toContain('proxy.test');
    for (const secret of ['hunter22', '0123456789', 'abcdefghij'])
      expect(said).not.toContain(secret);
  });

  it('an agent without the permission asked for is never left with a looser one', async () => {
    const stricter = harness('acp', 'modes=yolo,default,auto', { permission: 'edits' });
    expect(await stricter.connection.start()).toMatchObject({ permission: 'ask' });

    // It has nothing as strict as what was asked, or as what Otea takes by itself: not started.
    for (const permission of ['ask', undefined] as const) {
      const none = harness('acp', 'modes=yolo,plan', permission ? { permission } : {});
      await expect(none.connection.start()).rejects.toMatchObject({ kind: 'permission' });
    }

    // In a mode Otea does not know it is never said to ask.
    const own = await harness('acp', 'modes=build,plan', { permission: 'ask' }).connection.start();
    expect(own).toMatchObject({ permissions: [] });
    expect(own.permission).toBeUndefined();

    const allowed = harness('acp', 'modes=yolo,plan', { permission: 'full' });
    expect(await allowed.connection.start()).toMatchObject({ permission: 'full' });
    await expect(allowed.connection.setPermission('ask')).rejects.toMatchObject({
      kind: 'refused',
    });
    expect((await allowed.state()).mode).toBe('yolo');
  });

  it('claude stops a message taken up after the stop was asked', async () => {
    const it = harness('claude');
    await it.connection.start();
    const turn = it.say('queued');
    await it.connection.stop();
    const stopped = await turn;
    expect(stopped.last).toMatchObject({ type: 'done', stopped: true });
    expect(stopped.types).not.toContain('ended');
    expect(stopped.text.length).toBeLessThan('wave '.length * 100);
  });

  it("codex does not end the person's turn with a turn of its own that races it", async () => {
    const it = harness('codex');
    await it.connection.start();
    expect((await it.say('race')).text).toContain('mine');
  });

  it('claude names the model it starts with, not «default»', async () => {
    const twin = await harness('claude', 'default-model').connection.start();
    expect(twin.models[0]).toMatchObject({
      id: 'default',
      name: 'ONE',
      about: 'Default (recommended)',
    });

    const alone = await harness('claude', 'default-alone').connection.start();
    expect(alone.models[0]).toMatchObject({ id: 'default', name: 'Three 3' });
  });

  it('claude is given the allowed commands and no words on the command line', async () => {
    const it = harness('claude', 'ok', { instructions: 'x'.repeat(40_000) });
    await it.connection.start();
    const now = await it.state();
    expect(String(now.rules)).toHaveLength(40_000);
    expect(now.args).toContain('Bash(otea:*)');
  });
});

const usageOf = (turn: { last: HarnessEvent | undefined }) =>
  turn.last?.type === 'done' ? turn.last.usage : undefined;

describe.concurrent('what a turn cost, in numbers', () => {
  it.each(['claude', 'codex'] as const)(
    "%s: the context is the last request's, never the sum of the turn",
    async (kind) => {
      const it = harness(kind);
      await it.connection.start();
      // Two requests (23,100 then 23,510 tokens in context; 50 and 70 written).
      expect(usageOf(await it.say('spend'))).toEqual({
        first: 23_100,
        context: 23_510,
        output: 120,
        calls: 2,
        compacted: false,
      });
    },
  );

  it('acp gives the context it fills and nothing else', async () => {
    const it = harness('acp');
    await it.connection.start();
    expect(usageOf(await it.say('spend'))).toEqual({ context: 23_510 });
  });

  it('a turn that says nothing of it leaves it unknown, never zero', async () => {
    for (const kind of ['claude', 'codex'] as const) {
      const it = harness(kind);
      await it.connection.start();
      expect(usageOf(await it.say('hello'))).toEqual({ compacted: false });
    }
    const other = harness('acp');
    await other.connection.start();
    expect(usageOf(await other.say('hello'))).toBeUndefined();
  });

  it.each(['claude', 'codex'] as const)(
    '%s: says a compaction in the turn it was made, and not in the next',
    async (kind) => {
      const it = harness(kind);
      await it.connection.start();
      expect(usageOf(await it.say('compacts'))).toMatchObject({ context: 5_010, compacted: true });
      expect(usageOf(await it.say('spend'))).toMatchObject({ compacted: false });
    },
  );

  it("claude does not take a helper's compaction for its own", async () => {
    const it = harness('claude');
    await it.connection.start();
    expect(usageOf(await it.say('helper-compacts'))).toMatchObject({ compacted: false });
  });

  it("claude leaves a notification's own turn out of the message that waited behind it", async () => {
    const it = harness('claude');
    await it.connection.start();
    expect(usageOf(await it.say('after-own'))).toEqual({
      first: 23_100,
      context: 23_510,
      output: 120,
      calls: 2,
      compacted: false,
    });
  });

  it('claude stopped half way knows the context and not what it wrote', async () => {
    const it = harness('claude');
    await it.connection.start();
    const turn = it.say('spends-long');
    await it.next('text');
    await it.connection.stop();
    expect(usageOf(await turn)).toEqual({
      first: 23_510,
      context: 23_510,
      calls: 1,
      compacted: false,
    });
  });
});

// The window Claude Code compacts within, and the tools it is started without.
describe.concurrent('what claude is started with', () => {
  const given = async (it: ReturnType<typeof harness>) => (await it.state()).args as string[];
  const following = (args: string[], name: string) => {
    const from = args.indexOf(name);
    if (from < 0) return [];
    const rest = args.slice(from + 1);
    const next = rest.findIndex((each) => each.startsWith('--'));
    return next < 0 ? rest : rest.slice(0, next);
  };

  it('denies some tools and never one an agent works with', async () => {
    const it = harness('claude');
    await it.connection.start();
    const denied = following(await given(it), '--disallowedTools');
    expect(denied).not.toHaveLength(0);
    for (const needed of [
      'Agent',
      'Task',
      'Bash',
      'PowerShell',
      'Read',
      'Edit',
      'Write',
      'Glob',
      'Grep',
      'Skill',
      'ToolSearch',
      'WebFetch',
      'WebSearch',
      'Monitor',
      'TaskStop',
      'SendMessage',
      'TodoWrite',
      'NotebookEdit',
    ])
      expect(denied).not.toContain(needed);
  });

  it('sets the window it compacts within, when it begins and when it resumes', async () => {
    for (const resume of [undefined, 'kept']) {
      const it = harness('claude', 'ok', resume ? { resume } : {});
      await it.connection.start();
      expect(following(await given(it), '--autocompact')).toEqual(['150000']);
    }
  });

  // What a session holds before anybody talks comes back whole after each summary.
  it('leaves the same room to talk in a project whose sessions begin heavy', async () => {
    for (const [start, window] of [
      [20_000, '150000'],
      [47_000, '150000'],
      [100_000, '203000'],
      [130_000, '233000'],
    ] as const) {
      const it = harness('claude', 'ok', { start });
      await it.connection.start();
      expect(following(await given(it), '--autocompact')).toEqual([window]);
    }
  });

  it("keeps the person's window when it is smaller than the one a heavy start asks for", async () => {
    const env = theirs(['userSettings', forAll(180_000)]);
    const it = harness('claude', 'ok', { env, start: 100_000 });
    await it.connection.start();
    expect(await given(it)).not.toContain('--autocompact');
  });

  // The settings of the person as the program says them, from the lowest scope to the highest.
  const theirs = (...sources: [string, object][]) => ({
    ...process.env,
    FAKE_SETTINGS: JSON.stringify(sources.map(([source, settings]) => ({ source, settings }))),
  });
  const forAll = (size: number) => ({ autoCompactWindow: size });
  const forModel = (size: number) => ({
    modelSettings: { 'claude-one': { autoCompactWindow: size } },
  });

  it("leaves the person's own window when it is smaller, for every model or for its own", async () => {
    for (const env of [
      theirs(['userSettings', forAll(120_000)]),
      theirs(['userSettings', forModel(110_000)]),
      // A project's window for every model stands over the person's for this one.
      theirs(['userSettings', forModel(1_000_000)], ['projectSettings', forAll(110_000)]),
    ]) {
      const it = harness('claude', 'ok', { resume: 'kept', env });
      expect(await it.connection.start()).toMatchObject({ resumed: true });
      const args = await given(it);
      expect(args).not.toContain('--autocompact');
      expect(following(args, '--resume')).toEqual(['kept']);
    }
  });

  it('sets it over a larger window of theirs', async () => {
    for (const env of [
      theirs(['userSettings', forModel(1_000_000)]),
      theirs(['userSettings', forAll(120_000)], ['localSettings', forAll(400_000)]),
      // Another model's window is not this one's.
      theirs(['userSettings', { modelSettings: { 'claude-two': { autoCompactWindow: 110_000 } } }]),
    ]) {
      const it = harness('claude', 'ok', { env });
      await it.connection.start();
      expect(following(await given(it), '--autocompact')).toEqual(['150000']);
    }
  });

  it('starts an older one without it, keeping the session it resumes', async () => {
    const it = harness('claude', 'no-autocompact', { resume: 'kept' });
    expect(await it.connection.start()).toMatchObject({ resumed: true });
    const args = await given(it);
    expect(args).not.toContain('--autocompact');
    expect(following(args, '--resume')).toEqual(['kept']);
  });

  // One start, as a server that lives does it again and again: how often the program was opened,
  // and whether the one that stayed has the window. A folder of its own for each story.
  const place = () => mkdtempSync(join(folder, 'seen-'));
  const started = async (broken: string, cwd: string, env: NodeJS.ProcessEnv = process.env) => {
    let opened = 0;
    const it = harness('claude', broken, {
      cwd,
      env,
      onLine: (way, line) => {
        const { request } = line as { request?: { subtype?: string } };
        if (way === 'out' && request?.subtype === 'initialize') opened++;
      },
    });
    await it.connection.start();
    const flagged = (await given(it)).includes('--autocompact');
    await it.connection.close();
    return { opened, flagged };
  };

  it('opens an older program once after the first time, and tries again once it changes', async () => {
    const cwd = place();
    expect(await started('no-autocompact', cwd)).toEqual({ opened: 2, flagged: false });
    expect(await started('no-autocompact', cwd)).toEqual({ opened: 1, flagged: false });
    const updated = { ...process.env, FAKE_UPDATED: '10.0.0' };
    expect(await started('no-autocompact', cwd, updated)).toEqual({ opened: 2, flagged: true });
    expect(await started('no-autocompact', cwd, updated)).toEqual({ opened: 1, flagged: true });
  });

  it("opens once while the person's smaller window holds, and once more when it no longer does", async () => {
    const cwd = place();
    const small = theirs(['userSettings', forAll(120_000)]);
    const wide = theirs(['userSettings', forAll(400_000)]);
    expect(await started('ok', cwd, small)).toEqual({ opened: 2, flagged: false });
    expect(await started('ok', cwd, small)).toEqual({ opened: 1, flagged: false });
    expect(await started('ok', cwd, wide)).toEqual({ opened: 2, flagged: true });
    expect(await started('ok', cwd, wide)).toEqual({ opened: 1, flagged: true });
  });
});

describe.concurrent('what codex is started with', () => {
  const config = async (it: ReturnType<typeof harness>) => (await it.state()).config;
  const CAP = { model_auto_compact_token_limit: 117_000 };

  it('compacts where Claude Code does, when it begins and when it resumes', async () => {
    for (const resume of [undefined, 'kept']) {
      const it = harness('codex', 'ok', resume ? { resume } : {});
      await it.connection.start();
      expect(await config(it)).toEqual(CAP);
    }
  });

  it('leaves the same room to talk in a project whose sessions begin heavy', async () => {
    for (const [start, limit] of [
      [47_000, 117_000],
      [100_000, 170_000],
    ] as const) {
      const it = harness('codex', 'ok', { start });
      await it.connection.start();
      expect(await config(it)).toEqual({ model_auto_compact_token_limit: limit });
    }
  });

  it("keeps the person's own limit when it is lower, not when it is higher", async () => {
    for (const [limit, set] of [
      ['90000', null],
      ['500000', CAP],
    ] as const) {
      const it = harness('codex', 'ok', { env: { ...process.env, FAKE_COMPACT_LIMIT: limit } });
      await it.connection.start();
      expect(await config(it)).toEqual(set);
    }
  });

  it("keeps the person's limit when it is lower than the one a heavy start asks for", async () => {
    const env = { ...process.env, FAKE_COMPACT_LIMIT: '150000' };
    const it = harness('codex', 'ok', { env, start: 100_000 });
    await it.connection.start();
    expect(await config(it)).toBeNull();
  });

  it('sets none where it cannot read their limit', async () => {
    const it = harness('codex', 'no-config-read', { resume: 'kept' });
    expect(await it.connection.start()).toMatchObject({ resumed: true });
    expect(await config(it)).toBeNull();
  });

  it('starts a version that takes no such setting, keeping the session it resumes', async () => {
    const it = harness('codex', 'no-config', { resume: 'kept' });
    expect(await it.connection.start()).toMatchObject({ resumed: true });
    expect(await config(it)).toBeNull();
  });
});

// Alone, after the others: it moves the clock of this whole process.
// Claude Code ends the agents it has in the background when a turn of it is interrupted.
describe("claude's work in the background", () => {
  it('lets a turn finish rather than end an agent of its own', async () => {
    const it = harness('claude');
    await it.connection.start();
    const busy = it.say('behind local_bash,local_agent');
    await it.next('text');
    await it.connection.stop({ gentle: true });
    const over = await busy;
    expect(over.last).toMatchObject({ type: 'done', stopped: false });
    expect(over.text).toBe('light '.repeat(100));

    // The person's own stop still stops it.
    const again = it.say('behind local_agent');
    await it.next('text');
    await it.connection.stop();
    expect((await again).last).toMatchObject({ type: 'done', stopped: true });
  });

  // The list of what runs behind may come after the launch's result.
  it('lets a turn finish from the moment it launches an agent in the background', async () => {
    const it = harness('claude');
    await it.connection.start();
    for (const behind of [false, true]) {
      const turn = it.say(behind ? 'launches behind' : 'launches inside');
      await it.next('tool-done');
      await it.connection.stop({ gentle: true });
      expect((await turn).last).toMatchObject({ type: 'done', stopped: !behind });
    }
  });

  // What a new session of the assistant would lose: an agent that only waits is nothing.
  it.each([
    ['otea wait CHA-1 --as quill', false],
    ['cd web && otea handoff CHA-1 --wait 2>&1', false],
    ['otea notes take --next --wait --as refiner', false],
    ['npm test', true],
    ['otea wait CHA-1 && npm test', true],
    // A real job before the wait, in any way of joining them, is work.
    ['npm run build && otea wait CHA-1', true],
    ['npm test; otea handoff CHA-1 --wait', true],
    ['otea wait CHA-1\nnpm test', true],
    ['otea wait CHA-1 --as "$(npm test)"', true],
    ['mcp__otea__handoff {"id":"CHA-1","wait":true}', false],
    ['mcp__otea__ask {"id":"CHA-1","wait":true}', false],
    ['mcp__otea__handoff {"id":"CHA-1"}', true],
  ])('says whether an agent running `%s` is at work: %s', async (command, atWork) => {
    const it = harness('claude');
    await it.connection.start();
    expect(it.connection.helperAtWork?.()).toBe(false);
    await it.say(`helper ${command}`);
    expect(it.connection.helperAtWork?.()).toBe(atWork);
  });

  it.each([
    ['npm run build', true],
    ['otea wait CHA-1 --as quill', false],
  ])('says whether a command left running, `%s`, is work: %s', async (command, atWork) => {
    const it = harness('claude');
    await it.connection.start();
    await it.say(`job ${command}`);
    expect(it.connection.helperAtWork?.()).toBe(atWork);
  });

  it('says how many are at work, and that it cannot where only a launch is known', async () => {
    const listed = harness('claude');
    await listed.connection.start();
    expect(listed.connection.helpersAtWork?.()).toEqual([]);
    await listed.say('behind local_bash,local_agent,local_agent');
    expect(listed.connection.helpersAtWork?.()).toEqual([undefined, undefined, undefined]);
    await listed.say('helper otea wait CHA-1');
    expect(listed.connection.helpersAtWork?.()).toEqual([]);
    // The agent it works under, from what it takes an item with; another's read says nothing.
    await listed.say('helper otea claim CHA-1 --as quill');
    expect(listed.connection.helpersAtWork?.()).toEqual(['quill']);
    const reads = harness('claude');
    await reads.connection.start();
    await reads.say('helper otea show CHA-1 --as heron');
    expect(reads.connection.helpersAtWork?.()).toEqual([undefined]);

    const unlisted = harness('claude');
    await unlisted.connection.start();
    await unlisted.say('launches behind');
    expect(unlisted.connection.helpersAtWork?.()).toBeUndefined();
  });

  // A command of its own in the background goes on whatever becomes of the turn.
  it('lets a turn go when no agent of its own is at work', async () => {
    const it = harness('claude');
    await it.connection.start();
    for (const left of ['local_agent', 'local_bash', '']) {
      const turn = it.say(`behind ${left}`);
      await it.next('text');
      await it.connection.stop({ gentle: true });
      expect((await turn).last).toMatchObject({ type: 'done', stopped: left !== 'local_agent' });
    }
  });
});

describe("codex's turn", () => {
  it('has no time limit for the answer that names it', async () => {
    const it = harness('codex');
    await it.connection.start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      it.connection.send('held');
      await vi.advanceTimersByTimeAsync(45_000);
      expect(it.events.map((each) => each.type)).not.toContain('done');
    } finally {
      vi.useRealTimers();
    }
    await it.connection.close();
  });
});
