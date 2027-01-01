import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import {
  addAccount,
  firstFolder,
  listAccounts,
  removeAccount,
  runningIn,
} from '../app/accounts.ts';
import { adviseOnItem } from '../app/advice.ts';
import { requestAgentDraft } from '../app/agent-draft.ts';
import {
  ackAssistantReturns,
  assistantName,
  assistantStatus,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from '../app/assistant.ts';
import { chooseAccount, heldAccount } from '../app/assistant-account.ts';
import { setAssistantAgents } from '../app/assistant-agents.ts';
import { accountChoiceHere, recordAccountChoice } from '../app/assistant-consent.ts';
import { changeLink, rememberHarness, storedCheck } from '../app/assistant-link.ts';
import { assistantFacts } from '../app/assistant-waiting.ts';
import { captureToBandeja, keepHeldEntries, takeBandeja } from '../app/bandeja.ts';
import { messagesText, sayAsAssistant } from '../app/conversation.ts';
import { listDevices, pairDevice } from '../app/devices.ts';
import { escalateToAssistant } from '../app/escalate.ts';
import { createItem, updateItem } from '../app/items.ts';
import { claimItem, releaseItem } from '../app/leases.ts';
import { memoryMachine, openMachine } from '../app/machine.ts';
import { approveItem, dropItem, handoffItem, sendBackItem } from '../app/next.ts';
import { pendingOf, pendingText } from '../app/pending.ts';
import {
  beatProcess,
  hearAgent,
  listAgents,
  noteHarness,
  seeAgent,
  waitBeat,
} from '../app/presence.ts';
import { useStartProbe } from '../app/process-start.ts';
import { declareProfile } from '../app/profile.ts';
import type { Project } from '../app/project.ts';
import { setProjectLanguage } from '../app/project-language.ts';
import { linkItems } from '../app/relations.ts';
import { addRule, noteRulesTold } from '../app/rules.ts';
import { bindsToAnother, notedSession } from '../app/session-bound.ts';
import { publishAs } from '../app/testing.ts';
import { placeAssistantTopics } from '../app/topics.ts';
import { setWaitingOn } from '../app/waiting-on.ts';
import type {
  AssistantAccounts,
  AssistantLink,
  HarnessCheck,
  HarnessFound,
  LiveEvent,
  TurnUsage,
} from '../core/assistant-link.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { creatures } from '../core/board/testing.ts';
import type { Message } from '../core/conversation.ts';
import { DEFAULT_PREFS, GATHER_MS, Planner } from '../core/notify/planner.ts';
import { assistantSignalsOf } from '../core/notify/signals.ts';
import { noticeText } from '../core/notify/text.ts';
import type { Pending } from '../core/pending.ts';
import {
  type Connect,
  type ConnectionInput,
  type HarnessConnection,
  HarnessError,
  type Picture,
} from '../harness/types.ts';
import { disconnect, noteRead, saveRole, settleTold } from '../store/assistant.ts';
import { selectTurns } from '../store/assistant-turns.ts';
import { deleteMessage, selectLatestUnanswered, selectOwed } from '../store/conversation.ts';
import { upsertLocalProject } from '../store/machine.ts';
import { findProfile, insertEvidence, insertProjectIdentity } from '../store/queries.ts';
import { updateReview } from '../store/rules.ts';
import { REST_AFTER_MS } from './assistant-host.ts';
import type { Harnesses } from './harnesses.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// The assistant Otea holds (docs/specs/2026-12-23-assistant-connection.md), through HTTP with an
// agent in this process in place of a harness.

// The computer's managed settings, as a test has them: never the real ones.
const managed = vi.hoisted(() => ({ files: [] as string[] }));
vi.mock('../app/managed-settings.ts', () => ({ managedSettingsFiles: () => managed.files }));

// An account's sync as a test has it: held by another one, or slow.
const syncs = vi.hoisted(() => ({
  busy: false,
  gate: undefined as Promise<void> | undefined,
  held: 0,
}));
vi.mock('../accounts/clone.ts', async (importOriginal) => {
  const clone = await importOriginal<typeof import('../accounts/clone.ts')>();
  const syncClone: typeof clone.syncClone = async (paths, deps) => {
    if (syncs.gate) {
      syncs.held += 1;
      await syncs.gate;
    }
    if (syncs.busy)
      return {
        ok: false,
        again: true,
        problems: [{ item: 'account', message: 'another sync runs', fails: true }],
        changed: [],
        conflicts: [],
      };
    return clone.syncClone(paths, deps);
  };
  return { ...clone, syncClone };
});

// What fails once: letting go of an account, or noting it for the terminal.
const faults = vi.hoisted(() => ({ release: 0, note: 0 }));
vi.mock('../app/accounts.ts', async (importOriginal) => {
  const accounts = await importOriginal<typeof import('../app/accounts.ts')>();
  const claimAccount: typeof accounts.claimAccount = async (account) => {
    const claim = await accounts.claimAccount(account);
    const release = () => {
      if (faults.release > 0) {
        faults.release -= 1;
        throw Object.assign(new Error('EPERM: another program has the file'), { code: 'EPERM' });
      }
      claim.release();
    };
    return { ...claim, release };
  };
  return { ...accounts, claimAccount };
});
vi.mock('../app/assistant-account.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../app/assistant-account.ts')>();
  const noteHeldAccount: typeof real.noteHeldAccount = (...args) => {
    if (faults.note > 0) {
      faults.note -= 1;
      throw new Error('database is locked');
    }
    real.noteHeldAccount(...args);
  };
  return { ...real, noteHeldAccount };
});

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const API = '/p/memory-aaaaaa/api';
const NEVER = 1_000_000_000;

class FakeAgent implements HarnessConnection {
  readonly sent: { text: string; pictures: Picture[] }[] = [];
  readonly answered: [string, boolean][] = [];
  closed = false;
  private finished = () => {};
  private readonly over = new Promise<void>((done) => {
    this.finished = done;
  });
  private written = '';
  // The requests that wait, as a connector keeps them.
  private readonly waiting = new Set<string>();
  // What was changed on it once it ran.
  readonly chosen: [string, string][] = [];
  readonly input: ConnectionInput;
  readonly pid: number;
  private readonly world: World;

  constructor(input: ConnectionInput, pid: number, world: World) {
    this.input = input;
    this.pid = pid;
    this.world = world;
    if (world.blind) {
      delete this.helperAtWork;
      delete this.helpersAtWork;
    }
  }

  async start() {
    if (
      this.world.signedOut ||
      (this.world.signedOutIn !== undefined &&
        this.input.env.CLAUDE_CONFIG_DIR === this.world.signedOutIn)
    )
      throw new HarnessError('signed-out', 'Please sign in');
    this.world.alive.add(this.pid);
    await Promise.race([this.world.gate, this.over]);
    if (this.closed) throw new HarnessError('ended', 'closed while it started');
    if (this.world.failsIn !== undefined && this.input.env.CLAUDE_CONFIG_DIR === this.world.failsIn)
      throw new HarnessError('protocol', 'it cannot start there');
    if (this.world.failsFresh && this.input.resume === undefined)
      throw new HarnessError('protocol', 'it could not begin a session');
    return {
      // A session resumed is the one asked for; a new one is its own.
      session: this.input.resume ?? `session-${this.world.agents.length}`,
      resumed: this.input.resume !== undefined,
      pid: this.pid,
      version: '1.0.0',
      models: [
        { id: 'm', exact: 'model-m-1', name: 'M', efforts: ['low', 'high'] },
        { id: 'small', name: 'Small', efforts: ['low'] },
      ],
      model: 'm',
      ...(this.world.modeless
        ? { permissions: [] }
        : {
            permissions: ['ask' as const, 'auto' as const, 'full' as const],
            permission: this.input.permission ?? ('ask' as const),
          }),
    };
  }
  send(text: string, pictures: Picture[] = []) {
    this.sent.push({ text, pictures });
    this.written = '';
  }
  write(text: string) {
    this.written += text;
    this.input.onEvent({ type: 'text', text });
  }
  end(stopped = false, usage?: TurnUsage) {
    this.input.onEvent({
      type: 'done',
      text: this.written,
      stopped,
      ...(usage ? { usage } : {}),
    });
    this.written = '';
  }
  say(text: string) {
    this.write(text);
    this.end();
  }
  die() {
    this.world.alive.delete(this.pid);
    this.input.onEvent({ type: 'ended', kind: 'ended', said: 'gone' });
  }
  ask(id: string, what: string, why?: string) {
    this.waiting.add(id);
    this.input.onEvent({ type: 'ask', id, what, ...(why ? { why } : {}) });
  }
  withdraw(id: string) {
    this.waiting.delete(id);
    this.input.onEvent({ type: 'ask-gone', id });
  }
  // A connector denies what waits before it stops the turn, and says each is gone.
  async stop({ gentle = false }: { gentle?: boolean } = {}) {
    this.world.stops.push(gentle);
    // One that cannot stop goes on: a gentle stop never ends it.
    if (gentle && this.world.deaf) return;
    for (const id of [...this.waiting]) this.withdraw(id);
    this.end(true);
  }
  answer(ask: string, yes: boolean) {
    this.waiting.delete(ask);
    this.answered.push([ask, yes]);
  }
  async setModel(model: string) {
    this.chosen.push(['model', model]);
    return 'now' as const;
  }
  async setEffort(effort: string) {
    this.chosen.push(['effort', effort]);
    return 'now' as const;
  }
  async setPermission(permission: string): Promise<'now' | 'next'> {
    this.chosen.push(['permission', permission]);
    // As one that cannot change the turn it is on.
    return 'next';
  }
  async usage() {
    return { windows: [{ minutes: 300, percent: 12, resetsAt: null }] };
  }
  // Absent where the program cannot say (`world.blind`).
  helperAtWork? = () => Boolean(this.world.helper);
  // One for each that does not only wait, with the agent it works under where that is known;
  // undefined where it knows of one and cannot count.
  helpersAtWork? = () =>
    this.world.countless && this.world.helper
      ? undefined
      : Array.from(
          { length: Number(this.world.helper ?? 0) },
          (_, at) => this.world.helperNames?.[at],
        );
  async close() {
    this.closed = true;
    this.finished();
    this.world.alive.delete(this.pid);
  }
}

type World = {
  agents: FakeAgent[];
  alive: Set<number>;
  signedOut: boolean;
  offset: number;
  // Each stop asked of a program: whether it was the gentle one.
  stops: boolean[];
  // It goes on to the end when asked gently.
  deaf?: boolean;
  // What a check's start says went wrong, and the command the last check was given.
  refuses?: string;
  checked?: string | undefined;
  // Holds a start until it is let go.
  gate?: Promise<void> | undefined;
  // It has no permission modes.
  modeless?: boolean;
  // A new session cannot be started.
  failsFresh?: boolean;
  // A helper of its own is at work, or how many are.
  helper?: boolean | number;
  // The agent each of them works under, where the program shows it.
  helperNames?: string[];
  // Its program knows of one and cannot say how many.
  countless?: boolean;
  // No session can be started with this account folder.
  failsIn?: string;
  // The account folder the program says nobody is signed in to, and how often it was asked.
  signedOutStatus?: string | undefined;
  statusCalls?: number;
  // Holds an answer about a sign-in until it is let go.
  statusGate?: Promise<void> | undefined;
  // The system the server says it runs on; none of macOS unless a test says so.
  platform?: NodeJS.Platform;
  // The folder the last look at an account's sign-in was given, and what holds a check back.
  statusOf?: string;
  checkGate?: Promise<void> | undefined;
  // Its program cannot say whether one is (Codex, ACP).
  blind?: boolean;
  // The program is no longer on this computer.
  gone?: boolean;
  // Starts the system says otherwise than noted (undefined: it says none).
  starts: Map<number, number | undefined>;
  // The processes of the computer as the server reads them; none: it cannot.
  table?: { pid: number; parent: number; name: string }[] | undefined;
  // The environment and computer of the server, where a test has its own.
  env?: NodeJS.ProcessEnv;
  machine?: DatabaseSync;
  // The folder of an account nobody is signed in to.
  signedOutIn?: string;
  // The account folder the last check and the last look at what is installed were given.
  checkedIn?: string | undefined;
  foundIn?: string | undefined;
};

describe('the assistant Otea holds', () => {
  let project: Project;
  let server: OteaServer;
  let world: World;
  let phoneCookie: string;
  // Otea started again, on the same project and computer.
  let boot: (pid?: number) => OteaServer;

  const clock = () => new Date(Date.now() + world.offset).toISOString();
  const host = () => {
    const held = server.assistantOf('memory-aaaaaa');
    if (!held) throw new Error('no project');
    return held;
  };
  const agent = () => {
    const last = world.agents.at(-1);
    if (!last) throw new Error('nothing was started');
    return last;
  };
  // What the server queued is done.
  const settle = () => host().idle();

  const call = async (
    path: string,
    {
      body,
      method,
      from = 'desk',
    }: { body?: unknown; method?: string; from?: 'desk' | 'phone' } = {},
  ) => {
    const at = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    const response = await server.app.request(
      `${API}${path}`,
      {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers: {
          host: at,
          origin: `http://${at}`,
          cookie: from === 'desk' ? SESSION_COOKIE : phoneCookie,
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
    );
    return response;
  };
  const json = async <T>(path: string, options?: Parameters<typeof call>[1]) =>
    (await (await call(path, options)).json()) as T;

  const connect = async () => {
    const response = await call('/assistant/link', { body: { mode: 'direct', harness: 'claude' } });
    expect(response.status).toBe(200);
    await settle();
  };
  const post = async (text: string) => {
    const response = await call('/conversation/messages', { body: { text } });
    expect(response.status).toBe(201);
    await settle();
    return (await response.json()) as Message;
  };
  const answer = async (text: string) => {
    agent().say(text);
    await settle();
  };
  const messages = async () =>
    (await json<{ messages: Message[] }>('/conversation')).messages.sort((a, b) => a.id - b.id);
  const link = async () => (await json<{ link: AssistantLink }>('/assistant')).link;
  // The newest request that waits, by the id a page answers it with.
  const askId = async () => (await link()).asks?.at(-1)?.id ?? 'none';
  const status = () => assistantStatus(project.db, clock)?.state;
  // A connected assistant that has greeted, so the next thing it is handed is the person's.
  const greeted = async () => {
    await connect();
    // Started, and quiet: nothing was said yet and no page looks.
    expect(world.agents).toHaveLength(1);
    expect(agent().sent).toHaveLength(0);
    await post('Hello');
    await answer('Hi.');
  };

  // The live words, read event by event.
  const follow = async () => {
    const response = await call('/assistant/live');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('no stream');
    const decoder = new TextDecoder();
    let held = '';
    const events: LiveEvent[] = [];
    return {
      async until(type: LiveEvent['type']) {
        while (!events.some((event) => event.type === type)) {
          const { value, done } = await reader.read();
          if (done) break;
          held += decoder.decode(value);
          const blocks = held.split('\n\n');
          held = blocks.pop() ?? '';
          for (const block of blocks) {
            expect(block).toContain('event: live');
            const data = block.split('\n').find((line) => line.startsWith('data: '));
            if (data) events.push(JSON.parse(data.slice(6)) as LiveEvent);
          }
        }
        return events;
      },
      events,
      leave: () => reader.cancel(),
    };
  };

  beforeEach(() => {
    world = {
      agents: [],
      alive: new Set(),
      signedOut: false,
      offset: 0,
      stops: [],
      starts: new Map(),
    };
    project = memoryProject();
    insertProjectIdentity(project.db, project.identity);
    setProjectLanguage(project, 'en');
    let pid = madeUpPid(900_000);
    const connect: Connect = (input) => {
      pid += 1;
      const made = new FakeAgent(input, pid, world);
      world.agents.push(made);
      return made;
    };
    const harnesses: Harnesses = {
      found: async (env) => {
        world.foundIn = env.CLAUDE_CONFIG_DIR;
        return [{ id: 'claude', name: 'Claude Code', installed: true, version: '1.0.0' }];
      },
      program: async () =>
        world.gone ? undefined : { command: 'agent', prefix: [], version: '1.0.0', connect },
      accountStatus: async (_launch, _env, _first, folder) => {
        world.statusOf = folder;
        world.statusCalls = (world.statusCalls ?? 0) + 1;
        await world.statusGate;
        if (folder === world.signedOutStatus) return { signedIn: false };
        return { signedIn: true, plan: 'max', email: 'me@example.com' };
      },
      check: async ({ kind, command, env }): Promise<HarnessCheck> => {
        world.checked = command;
        world.checkedIn = env.CLAUDE_CONFIG_DIR;
        await world.checkGate;
        return {
          version: '1.0.0',
          at: clock(),
          kind,
          steps: [
            world.refuses
              ? { step: 'start', result: 'broken', said: world.refuses }
              : { step: 'start', result: 'ok' },
          ],
        };
      },
    };
    const computer = memoryMachine();
    boot = (serverPid) =>
      createServer(project, {
        token: TOKEN,
        machine: world.machine ?? computer,
        ...(world.env ? { env: world.env } : {}),
        lan: { addresses: [DESK] },
        assistant: {
          ...(serverPid === undefined ? {} : { pid: serverPid }),
          harnesses,
          clock,
          tickMs: NEVER,
          platform: world.platform ?? 'linux',
          alive: (id) => id === process.pid || world.alive.has(id),
          startOf: (id) =>
            world.starts.has(id)
              ? world.starts.get(id)
              : world.alive.has(id)
                ? 1_000 + id
                : undefined,
          end: (id) => world.alive.delete(id),
          listing: async () => world.table && { rows: world.table, complete: true },
        },
      });
    server = boot();
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });
  afterEach(() => {
    useStartProbe();
    server.close();
    project.db.close();
  });

  it('answers a message once, with its words and the lines that are for Otea', async () => {
    await connect();
    const asked = await post('What is left?');

    expect(agent().input.instructions).toContain('@otea');
    expect(agent().input.cwd).toBe(project.root);
    const handed = agent().sent[0]?.text ?? '';
    expect(handed).toContain('What is left?');
    expect(handed).toContain(`[${asked.id}]`);
    // A held program obeys such a line over its own rules.
    expect(handed).not.toMatch(/otea (say|wait|conversation)/);
    expect((await link()).state).toBe('working');
    expect(status()).toBe('connected');

    await answer('Two reviews.\n\n@otea consultation');

    const said = (await messages()).filter((message) => message.author === 'assistant');
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({
      text: 'Two reviews.',
      replyTo: asked.id,
      kind: 'consultation',
    });
    expect((await link()).state).toBe('ready');
    expect(status()).toBe('listening');
    // Nothing is left to hand over.
    await host().tick();
    expect(agent().sent).toHaveLength(1);
  });

  it('shows the words as they are written, to a page that arrives in the middle, never a line for Otea', async () => {
    await connect();
    const asked = await post('Tell me');
    agent().write('Here it is.\n@otea consul');

    const page = await follow();
    const [now] = await page.until('now');
    expect(now).toMatchObject({
      type: 'now',
      turn: { answers: [asked.id], text: 'Here it is.\n' },
    });

    agent().write('tation\nAnd the end.');
    await answer('');
    const events = await page.until('done');
    const written = events.map((event) => (event.type === 'text' ? event.text : '')).join('');
    expect(written).toBe('And the end.');
    expect(events.at(-1)).toMatchObject({ type: 'done', message: expect.any(Number) });
    const said = (await messages()).at(-1);
    expect(said?.text).toBe('Here it is.\nAnd the end.');
    await page.leave();
  });

  it('makes one answer of a turn with a command, without the line said before it', async () => {
    await greeted();
    const asked = await post('What is left?');
    const count = (await messages()).length;
    const live = await follow();
    agent().write('I will look at the list.');
    agent().input.onEvent({ type: 'tool', id: 't1', what: 'otea pending' });
    agent().input.onEvent({ type: 'tool-done', id: 't1', failed: false });
    agent().input.onEvent({ type: 'block' });
    agent().write('Nothing is left.');
    agent().input.onEvent({
      type: 'done',
      text: 'I will look at the list.\n\nNothing is left.',
      stopped: false,
    });
    await settle();

    const said = await messages();
    expect(said).toHaveLength(count + 1);
    expect(said.at(-1)).toMatchObject({ replyTo: asked.id, text: 'Nothing is left.' });
    // The page had the line as it was written, then the words of the record, in one turn.
    await live.until('done');
    const shown = live.events.flatMap((each) =>
      each.type === 'text' || each.type === 'aside' ? [each.text] : [],
    );
    expect(shown).toEqual(['I will look at the list.', '', 'Nothing is left.']);
    expect(live.events.filter((each) => each.type === 'done')).toHaveLength(1);
    await live.leave();
  });

  // Items that reached the person's review, each with the signal that would wake the assistant.
  const inReview = (titles: string[]) => {
    publishAs(project, creatures(), 'bcri', clock);
    return titles.map((title) => {
      const { id } = createItem(
        project,
        {
          collection: 'Criaturas',
          title,
          fields: { fdesc: 'Lenta' },
          actor: { kind: 'human', name: 'fede' },
        },
        clock,
      );
      insertEvidence(project.db, {
        itemId: id,
        role: 'after',
        module: 'eart',
        kind: 'image',
        filename: 'a.png',
        contentType: 'image/png',
        size: 1,
        sha256: 'a'.repeat(64),
        caption: null,
        createdAt: clock(),
        actor: { kind: 'agent', name: 'quill' },
        channel: 'cli',
      });
      const quill = { kind: 'agent' as const, name: 'quill' };
      handoffItem(project, { id, actor: quill, channel: 'cli' }, clock);
      return id;
    });
  };
  const settled = (id: string) =>
    (
      project.db
        .prepare('SELECT acked_at FROM assistant_signals WHERE ref = ? ORDER BY id DESC')
        .get(id) as { acked_at: string | null }
    ).acked_at !== null;

  it('keeps the numbers of each turn, also of one stopped or cut short, and nothing else', async () => {
    await greeted();
    await post('Count');
    agent().write('Counting.');
    agent().end(false, { context: 23_510, output: 120, calls: 2, compacted: true });
    await settle();
    await post('Stop me');
    agent().end(true, { context: 24_000, calls: 1, compacted: false });
    await settle();
    await post('Die');
    agent().die();
    await settle();

    const numbers = selectTurns(project.db, 10).map(({ at, ...rest }) => {
      expect(Date.parse(at)).not.toBeNaN();
      return rest;
    });
    const unknown = { context: null, output: null, calls: null, compacted: null };
    expect(numbers).toEqual([
      unknown,
      { context: 24_000, output: null, calls: 1, compacted: false },
      { context: 23_510, output: 120, calls: 2, compacted: true },
      // The greeted turn said nothing of its cost.
      unknown,
    ]);
  });

  it('opens a session with what a new one of this project was seen to begin with', async () => {
    await connect();
    await settle();
    // Nothing is known of the first one.
    expect(agent().input.start).toBeUndefined();
    const reopened = async () => {
      agent().die();
      world.offset += 60 * 60_000;
      await host().tick();
      await settle();
    };
    // A turn stopped before it asked the model anything says nothing of it.
    await post('Never mind');
    agent().end(true, { compacted: false });
    await settle();
    await post('Hello');
    agent().write('Hi.');
    agent().end(false, { first: 98_000, context: 104_000, calls: 3 });
    await settle();
    // Only the first request of a new session: the talk since then is no part of it.
    await post('And now');
    agent().write('Now.');
    agent().end(false, { first: 111_000, context: 112_000, calls: 1 });
    await settle();
    await reopened();
    expect(agent().input).toMatchObject({ resume: 'session-1', start: 98_000 });
    // Nor what a session that goes on begins its turn with.
    await post('Go on');
    agent().write('On.');
    agent().end(false, { first: 115_000, context: 116_000, calls: 1 });
    await settle();
    await reopened();
    expect(agent().input.start).toBe(98_000);
    // Another program begins with something else.
    await call('/assistant/link', { body: { mode: 'direct', harness: 'codex' } });
    await settle();
    expect(agent().input.start).toBeUndefined();
  });

  it('declares the profile it runs from the connection, and again when the person changes it', async () => {
    await greeted();
    const profile = () => findProfile(project.db, assistantName(project.db) as string);

    expect(profile()).toEqual({
      profile: { harness: 'claude-code', model: 'model-m-1', effort: 'unknown' },
      confirmed: true,
    });
    await call('/assistant/link/set', { body: { effort: 'high' } });
    expect(profile()?.profile.effort).toBe('high');
    await call('/assistant/link/set', { body: { model: 'small' } });
    expect(profile()?.profile).toEqual({
      harness: 'claude-code',
      model: 'small',
      effort: 'unknown',
    });
    // Its own command after an idle hour is the same session: what Otea declared still stands.
    world.offset += 2 * 60 * 60_000;
    seeAgent(project.db, { agent: assistantName(project.db) as string, channel: 'cli' }, clock);
    expect(profile()?.confirmed).toBe(true);
  });

  it('gives a new session what waits, and settles by telling only what it was given', async () => {
    await connect();
    const [frog] = inReview(['Frog']) as [string];
    await post('Hello');
    expect(handed()).toContain(`${frog} «Frog» waits for their review`);
    await answer(`The frog waits for you.\n@otea links ${frog}`);

    expect(settled(frog)).toBe(true);
    await host().tick();
    expect(agent().sent).toHaveLength(1);
    // Once given, it is not given again.
    await post('And?');
    expect(handed()).not.toContain('waits for their review');
  });

  it('gives a new session the boards and how to add to each, once', async () => {
    publishAs(project, creatures(), 'bcri', clock);
    await connect();
    await post('I want a frog');
    expect(handed()).toContain('Boards (`otea board <name>` has the steps of each).');
    expect(handed()).toContain('otea create --collection Criaturas --title "<title>" --field');
    await answer('On it.');
    await post('And a toad');
    expect(handed()).not.toContain('otea create --collection');
  });

  it('counts as read none of what did not fit in the first turn', async () => {
    await connect();
    const ids = inReview(
      Array.from({ length: 40 }, (_, n) => `A creature ${n} ${'long '.repeat(20)}`),
    );
    const [first, last] = [ids[0] as string, ids.at(-1) as string];
    await post('Hello');
    expect(handed()).toContain(`${first} «`);
    expect(handed()).not.toContain(`${last} «`);
    expect(handed()).toContain('otea pending');
    await answer(`Many wait.\n@otea links ${first}, ${last}`);

    expect(settled(first)).toBe(true);
    expect(settled(last)).toBe(false);
  });

  it('hands over together what arrived while it worked, and one reply answers them all', async () => {
    await greeted();
    await post('First');
    const second = await post('Second');
    const third = await post('Third');
    expect(agent().sent).toHaveLength(2);

    await answer('Done with the first.');
    const handed = agent().sent.at(-1)?.text ?? '';
    expect(handed).toContain('Second');
    expect(handed).toContain('Third');

    await answer('Both noted.');
    const all = await messages();
    expect(all.at(-1)).toMatchObject({ text: 'Both noted.', replyTo: third.id });
    expect(all.find((message) => message.id === second.id)?.answeredWith).toBe(all.at(-1)?.id);
    await host().tick();
    expect(agent().sent).toHaveLength(3);
  });

  it('counts an escalation as read only when its own line was given', async () => {
    await connect();
    const ids = inReview(
      Array.from({ length: 20 }, (_, n) => `A creature ${n} ${'long '.repeat(30)}`),
    );
    const first = ids[0] as string;
    // Said long enough ago to be listed among what waits.
    const before = () => new Date(Date.now() - 11 * 60_000).toISOString();
    const say = (agent: string, about: string, text: string) =>
      escalateToAssistant(project, { agent, about, text }, before);
    // Two about the first item, with enough between them to cut the list before the second.
    say('quill', first, 'Said first');
    for (const n of Array.from({ length: 14 }, (_, at) => at)) {
      const agent = `w-${n % 4}`;
      seeAgent(project.db, { agent, channel: 'cli' }, clock);
      const profile = { model: 'm', effort: 'low', given: 'codex' };
      declareProfile(project.db, { agent, channel: 'cli', ...profile }, clock);
      say(agent, ids[n + 1] as string, `Stuck ${'more '.repeat(40)}`);
    }
    say('quill', first, 'No upload');
    await post('Hello');
    expect(handed()).toContain('Said first');
    expect(handed()).not.toContain('No upload');
    await answer(`It waits.\n@otea links ${first}`);

    const settledBy = (text: string) =>
      (
        project.db
          .prepare('SELECT acked_at FROM assistant_signals WHERE text LIKE ?')
          .get(`%${text}%`) as { acked_at: string | null }
      ).acked_at !== null;
    expect(settledBy('Said first')).toBe(true);
    expect(settledBy('No upload')).toBe(false);
  });

  it('starts it again when it dies, and says it failed the second time, keeping what waits', async () => {
    await greeted();
    const asked = await post('Are you there?');
    agent().die();
    await settle();
    await settle();

    expect(world.agents).toHaveLength(2);
    expect(agent().input.resume).toBe('session-1');
    expect(agent().sent[0]?.text).toContain('Are you there?');

    agent().die();
    await settle();
    await settle();
    expect(await link()).toMatchObject({ state: 'failed', failure: { kind: 'ended' } });
    expect(status()).toBe('offline');
    expect(world.agents).toHaveLength(2);

    await call('/assistant/link/retry', { body: {} });
    await settle();
    expect(world.agents).toHaveLength(3);
    expect(agent().sent[0]?.text).toContain('Are you there?');
    await answer('Yes.');
    expect((await messages()).at(-1)).toMatchObject({ text: 'Yes.', replyTo: asked.id });
  });

  it('says why when it cannot start, and tries no more until asked', async () => {
    world.signedOut = true;
    await connect();
    await post('Hello');

    expect(await link()).toMatchObject({
      state: 'failed',
      failure: { kind: 'signed-out', said: 'Please sign in' },
    });
    expect(status()).toBe('offline');
    await host().tick();
    expect(world.agents).toHaveLength(1);
  });

  it('rests when idle with no page open, and resumes its session for the next message', async () => {
    await greeted();
    // Past an hour it would begin anew; what is tried here is the rest.
    await call('/assistant/link/set', { body: { renew: false } });
    const page = await follow();
    await page.until('now');
    world.offset = 31 * 60_000;
    await host().tick();
    // A page is looking.
    expect(agent().closed).toBe(false);

    await page.leave();
    world.offset += 31 * 60_000;
    await host().tick();
    expect(agent().closed).toBe(true);
    expect((await link()).state).toBe('resting');
    expect(status()).toBe('listening');

    await post('Back');
    expect(world.agents).toHaveLength(2);
    expect(agent().input.resume).toBe('session-1');
    expect(agent().sent[0]?.text).toContain('Back');
  });

  it('starts at once when the person connects it, and says it is starting from the first answer', async () => {
    const response = await call('/assistant/link', { body: { mode: 'direct', harness: 'claude' } });
    const { link: told } = (await response.json()) as { link: AssistantLink };
    expect(told.state).toBe('starting');
    await settle();
    expect(world.agents).toHaveLength(1);
    expect(await link()).toMatchObject({ state: 'ready', version: expect.any(String) });
    expect(agent().sent).toEqual([]);
  });

  it('starts for a page that looks at a conversation with nothing said, and greets', async () => {
    await connect();
    const page = await follow();
    await settle();

    expect(agent().sent[0]?.text).toContain('greet me now');
    await answer('Hi, I read the project.');
    expect((await messages()).map((message) => message.text)).toEqual(['Hi, I read the project.']);
    await page.leave();
  });

  it('greets a session that begins with the rules of the person in hand', async () => {
    addRule(project, server.machine, { list: 'project', text: 'Call it a Pelican' });
    await connect();
    const page = await follow();
    await settle();

    expect(agent().sent[0]?.text).toContain('- p1 Call it a Pelican');
    await answer('Hi.');
    await post('Hello');
    expect(agent().sent.at(-1)?.text).not.toContain('Call it a Pelican');
    await page.leave();
  });

  it('says the rules again to a resumed session only when they changed while Otea was off', async () => {
    addRule(project, server.machine, { list: 'project', text: 'Call it a Heron' });
    await greeted();
    const restart = async (words: string) => {
      server.close();
      server = boot();
      await post(words);
      const handed = agent().sent.at(-1)?.text ?? '';
      expect(agent().input.resume).toBeDefined();
      await answer('Ok.');
      return handed;
    };

    expect(await restart('Still you?')).not.toContain('Call it a Heron');
    addRule(project, server.machine, { list: 'project', text: 'Call it a Stork' });
    expect(await restart('And now?')).toContain('Call it a Stork');
  });

  it('says the rules again when the program died before a turn of its went through', async () => {
    addRule(project, server.machine, { list: 'project', text: 'Call it an Egret' });
    await connect();
    await post('Hello');
    expect(agent().sent.at(-1)?.text).toContain('Call it an Egret');
    agent().die();
    await settle();
    world.offset += 60 * 60_000;
    await host().tick();
    await post('Are you there?');

    expect(agent().sent.at(-1)?.text).toContain('Call it an Egret');
  });

  it('reads what was told from the computer when it takes the assistant back', async () => {
    addRule(project, server.machine, { list: 'project', text: 'Call it a Crane' });
    await greeted();
    // Another server took it, began a session the rules never reached, and ended.
    changeLink(project.db, { server: madeUpPid(1) });
    noteRulesTold(project, 'held', '');
    await post('Back?');

    expect(agent().sent.at(-1)?.text).toContain('Call it a Crane');
  });

  it('begins a new session when its rules change, never for the first board alone', async () => {
    await greeted();
    const resumedAfterRest = async (text: string) => {
      world.offset += 31 * 60_000;
      await host().tick();
      await post(text);
      const resumed = agent().input.resume;
      await answer('Ok.');
      return resumed;
    };
    expect(await resumedAfterRest('Still you?')).toBe('session-1');

    // The person's maximum is enforced by Otea itself: it begins nothing anew.
    await call('/project/assistant-agents', { body: { max: 2 } });
    expect(await resumedAfterRest('Two at most?')).toBe('session-1');

    // A setting written in its rules: the session that has the old words is not gone on with.
    await call('/project/assistant-agents', { body: { mode: 'ask' } });
    expect(await resumedAfterRest('And now?')).toBeUndefined();
    expect(agent().input.instructions).toContain('2 agents work at once');

    setProjectLanguage(project, 'es');
    await post('¿Y en castellano?');
    // Otea's own words in what it asks permission for are in that language too.
    expect(agent().input.lang).toBe('es');
    expect(agent().input.resume).toBeUndefined();
    expect(agent().sent[0]?.text).toContain('¿Y en castellano?');
    expect(agent().input.env.OTEA_HOME).toBeTruthy();
  });

  // A worker the assistant launched as a background agent of its own program: its commands run
  // under it, so ending the program ends it.
  const launched = (name: string, pid = agent().pid) => {
    seeAgent(project.db, { agent: name, channel: 'cli', call: true }, clock);
    noteHarness(project.db, name, pid, clock, true, 1_000 + pid, (id) => world.alive.has(id));
    return () => waitBeat(project.db, { agent: name, channel: 'cli' }, clock).run();
  };
  const later = async (minutes: number) => {
    world.offset += minutes * 60_000;
    await host().tick();
  };

  it('does not rest while an agent it launched waits, and says how many run inside it', async () => {
    await greeted();
    const waits = launched('worker-1');
    waits();
    expect((await link()).workers).toBe(1);

    world.offset += 31 * 60_000;
    waits();
    await host().tick();
    expect(agent().closed).toBe(false);

    // Gone: no sign of it any more.
    await later(31);
    expect(agent().closed).toBe(true);
    expect((await link()).workers).toBeUndefined();
  });

  it('does not rest while an agent it launched holds an item at a long step', async () => {
    const def = instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true });
    publishAs(project, def, 'bcam', clock);
    await greeted();
    launched('worker-1');
    const { id } = createItem(
      project,
      {
        collection: def.name,
        title: 'A change',
        fields: { want: 'x', branch: 'change/a' },
        actor: { kind: 'human', name: 'fede' },
      },
      clock,
    );
    claimItem(project, { id, actor: { kind: 'agent', name: 'worker-1' } }, clock);

    await later(31);
    expect(agent().closed).toBe(false);
    await later(60);
    expect(agent().closed).toBe(true);
  });

  it('takes new rules only once no agent it launched is at work', async () => {
    await greeted();
    const waits = launched('worker-1');
    waits();
    setProjectLanguage(project, 'es');
    await post('¿Y en castellano?');
    // Handed to the session it has: a new one would end the worker.
    expect(world.agents).toHaveLength(1);
    expect(agent().sent.at(-1)?.text).toContain('¿Y en castellano?');
    await answer('Sí.');

    world.offset += 31 * 60_000;
    await post('¿Sigues?');
    expect(world.agents).toHaveLength(2);
    expect(agent().input.resume).toBeUndefined();
  });

  it('binds its name to its own program only, also while it rests or has not started', async () => {
    const alive = (id: number) => world.alive.has(id);
    const old = { pid: madeUpPid(800_001), launcher: madeUpPid(800_002) };
    world.alive.add(old.pid).add(old.launcher);
    declareAssistant(project.db, 'ana', clock);
    // The pasted session's MCP server, which stays open when the person switches.
    const beat = () =>
      hearAgent(
        project.db,
        { agent: 'ana', channel: 'mcp', session: old.pid, launcher: old.launcher },
        clock,
      );
    beat();
    await connect();
    expect(bindsToAnother(project.db, 'ana', old, alive)).toBe(true);
    expect(noteHarness(project.db, 'ana', old.launcher, clock, true, undefined, alive)).toBe(false);

    // Heard all the same, before the program started.
    beat();
    await post('Hello');
    const own = { kind: 'cli', pid: agent().pid };
    expect(notedSession(project.db, 'ana', alive)).toMatchObject(own);
    expect(bindsToAnother(project.db, 'ana', old, alive)).toBe(true);
    const other = { pid: madeUpPid(800_003), launcher: agent().pid };
    expect(bindsToAnother(project.db, 'ana', other, alive)).toBe(false);

    // Its own MCP server, started through something that ended with it: the name stays the
    // program's.
    hearAgent(
      project.db,
      { agent: 'ana', channel: 'mcp', session: madeUpPid(800_004), launcher: madeUpPid(800_005) },
      clock,
    );
    expect(notedSession(project.db, 'ana', alive)).toMatchObject(own);
  });

  // The turn ends as one the service refused: said, and nothing more is tried by itself.
  const refused = async () => {
    agent().input.onEvent({
      type: 'done',
      text: '',
      stopped: false,
      failed: { kind: 'refused', said: 'Plan limit' },
    });
    await settle();
  };
  const retry = async () => {
    await call('/assistant/link/retry', { body: {} });
    await settle();
  };
  const handed = () => agent().sent.at(-1)?.text ?? '';

  it('keeps a message unread until its answer is kept, however long the failure lasts', async () => {
    await greeted();
    const asked = await post('Do it');
    await refused();
    expect((await messages()).find(({ id }) => id === asked.id)?.delivery).toBe('pending');

    world.offset += 25 * 60 * 60_000;
    await retry();
    expect(handed()).toContain('Do it');
    await answer('Done.');
    expect((await messages()).find(({ id }) => id === asked.id)?.delivery).toBe('read');
  });

  it('keeps a kind the person corrected until the turn that hears it is answered', async () => {
    await greeted();
    const asked = await post('Add a page');
    await answer('Noted.\n@otea consultation');
    await call(`/conversation/messages/${asked.id}/kind`, { body: { kind: 'request' } });
    await host().tick();
    expect(handed()).toContain('is now a request');

    for (let failure = 0; failure < 3; failure++) {
      await refused();
      await retry();
      expect(handed()).toContain('is now a request');
    }
    await answer('Made it.');
    const count = agent().sent.length;
    await host().tick();
    expect(agent().sent).toHaveLength(count);
  });

  it('hands a wake its turn does not settle three times at most, never ahead of the person', async () => {
    await greeted();
    captureToBandeja(project, { text: 'An idea about the logo' }, clock);
    const notes = () =>
      world.agents.flatMap(({ sent }) => sent).filter(({ text }) => text.includes('logo')).length;
    const nothing = () => answer('@otea nothing');

    await host().tick();
    expect(notes()).toBe(1);
    await nothing();
    // Not at once, and not at once after a Stop either.
    await host().tick();
    expect(notes()).toBe(1);

    await later(1);
    expect(notes()).toBe(2);
    await call('/assistant/stop', { body: {} });
    await settle();
    await host().tick();
    expect(notes()).toBe(2);

    await post('Are you there?');
    expect(handed()).toContain('Are you there?');
    await answer('Yes.');

    await later(5);
    expect(notes()).toBe(2);
    await later(5);
    expect(notes()).toBe(3);
    await nothing();
    await later(60);
    expect(notes()).toBe(3);
  });

  it('hands the new words first and as typed, with only what is new for the session', async () => {
    await connect();
    const first = await post('  Where do we stand?\nIn short.');
    expect(handed().startsWith('Where do we stand?\nIn short.\n')).toBe(true);
    expect(handed()).toContain(`[${first.id}]`);
    expect(handed()).not.toContain('Earlier');
    await answer('All quiet.\n@otea topic new: Login errors');

    await post('And the login?');
    expect(handed().startsWith('And the login?\n')).toBe(true);
    // It has the past in its own memory, and the standing rules in its instructions.
    expect(handed()).not.toMatch(/Where do we stand|All quiet|Answer from it|nothing\./);
    expect(handed()).toContain('Login errors');
    await answer('Fixed.');

    await post('Thanks');
    expect(handed()).not.toContain('Login errors');
    await post('One more');
    await post('And another');
    await answer('You are welcome.');
    expect(handed()).toMatch(
      /^\[\d+\] \d\d:\d\d.*\nOne more\n\n\[\d+\] \d\d:\d\d.*\nAnd another\n/,
    );
    await answer('Both noted.');

    // A new session never had any of it.
    await call('/project/assistant-agents', { body: { mode: 'ask' } });
    await post('Still there?');
    expect(agent().input.resume).toBeUndefined();
    expect(handed().startsWith('Still there?\n')).toBe(true);
    expect(handed()).toContain('Earlier');
    expect(handed()).toContain('All quiet.');
    expect(handed()).toContain('One more');
    expect(handed().length).toBeLessThan(4_000);
  });

  it('keeps what it had written when the person stops it as it came, and marks it', async () => {
    await greeted();
    const asked = await post('Long one');
    agent().write('Half of it');

    expect(await json('/assistant/stop', { body: {} })).toEqual({ stopped: true });
    await settle();

    const said = (await messages()).at(-1);
    expect(said?.replyTo).toBe(asked.id);
    expect(said?.text).toBe('Half of it');
    expect(said?.stopped).toBe(true);
    expect(messagesText(await messages(), new Set(), new Map(), new Map())).toContain(
      '  Half of it\n  (stopped by the person)',
    );
    expect(await json('/assistant/stop', { body: {} })).toEqual({ stopped: false });
  });

  it('marks the message as stopped when nothing was written, and owes it no more', async () => {
    await greeted();
    const before = (await messages()).length;
    const asked = await post('Never mind');

    expect(await json('/assistant/stop', { body: {} })).toEqual({ stopped: true });
    await settle();

    const after = await messages();
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toMatchObject({ id: asked.id, stopped: true, delivery: 'read' });
    const tomorrow = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(selectOwed(project.db, tomorrow).map(({ id }) => id)).not.toContain(asked.id);
    expect(selectLatestUnanswered(project.db, tomorrow)).toBeUndefined();
    expect((await link()).state).toBe('ready');
  });

  it('tells the assistant when its answer was too long to be kept whole', async () => {
    await connect();
    await post('Everything, please');
    await answer('a'.repeat(20_500));
    expect((await messages()).at(-1)?.text).toHaveLength(20_000);

    await post('And then?');
    expect(agent().sent.at(-1)?.text).toContain('past 20000 characters');
  });

  it('records nothing for words that are only for Otea on a turn of its own', async () => {
    await greeted();
    const before = (await messages()).length;
    agent().input.onEvent({ type: 'own-turn' });
    await answer('@otea nothing');

    expect(await messages()).toHaveLength(before);
    expect((await link()).state).toBe('ready');
  });

  it('keeps a request until somebody answers it, once', async () => {
    await greeted();
    await post('Run it');
    agent().ask('a1', 'npm test', 'to check');

    expect((await link()).asks).toMatchObject([{ what: 'npm test', why: 'to check' }]);
    const first = await askId();
    const yes = await call(`/assistant/asks/${first}`, { body: { yes: true }, from: 'phone' });
    expect(yes.status).toBe(200);
    expect(agent().answered).toEqual([['a1', true]]);
    expect((await link()).asks ?? []).toEqual([]);

    const again = await call(`/assistant/asks/${first}`, { body: { yes: false } });
    expect(again.status).toBe(404);
    agent().ask('a2', 'rm -r x');
    const second = await askId();
    await call('/assistant/stop', { body: {} });
    await settle();
    expect((await call(`/assistant/asks/${second}`, { body: { yes: true } })).status).toBe(404);
    expect(agent().answered).toHaveLength(1);
  });

  describe('a request that waits, one of the things that wait for the person', () => {
    const SECRET = 'curl -H "Authorization: Bearer s3cret" https://example.test';
    const alive = (id: number) => id === process.pid || world.alive.has(id);
    const pending = () => json<Pending>('/pending');
    const listed = async () =>
      (await pending()).entries.filter(({ kind }) => kind === 'permission').map(({ ref }) => ref);
    // As `otea pending` reads it, from the database alone.
    const read = () => pendingOf(project, clock, { processes: alive });
    const running = async () => {
      await greeted();
      await post('Run it');
    };

    it('is listed and counted once until it is answered, on every read', async () => {
      await running();
      expect((await pending()).count).toBe(0);
      agent().ask('a1', SECRET, 'to check');

      expect(await pending()).toMatchObject({
        count: 1,
        entries: [{ kind: 'permission', ref: await askId(), text: SECRET }],
      });
      expect(read().count).toBe(1);
      expect(pendingText(read())).toContain('s3cret');

      // Answered from the phone, the desk's next read no longer has it.
      await call(`/assistant/asks/${await askId()}`, { body: { yes: true }, from: 'phone' });
      expect(await pending()).toMatchObject({ count: 0, entries: [] });
      expect(read().count).toBe(0);
    });

    it('outlives the turn that was running, and is still answered', async () => {
      await running();
      agent().ask('a1', 'npm test');
      await answer('I launched an agent for that.');

      expect((await link()).state).toBe('ready');
      expect((await link()).asks).toHaveLength(1);
      expect(await listed()).toEqual([await askId()]);
      expect((await call(`/assistant/asks/${await askId()}`, { body: { yes: true } })).status).toBe(
        200,
      );
      expect(agent().answered).toEqual([['a1', true]]);
      expect(await listed()).toEqual([]);
    });

    it('keeps the program it waits in from resting', async () => {
      await running();
      agent().ask('a1', 'npm test');
      await answer('I launched an agent for that.');
      world.offset = REST_AFTER_MS + 1_000;
      await host().tick();

      expect(agent().closed).toBe(false);
      expect(await listed()).toHaveLength(1);
    });

    it('goes when the connector withdraws it, when the turn is stopped and at a switch', async () => {
      await running();
      agent().ask('a1', 'one');
      agent().withdraw('a1');
      expect(await listed()).toEqual([]);

      agent().ask('a2', 'two');
      await call('/assistant/stop', { body: {} });
      await settle();
      expect(await listed()).toEqual([]);

      await post('Again');
      agent().ask('a3', 'three');
      expect(await listed()).toHaveLength(1);
      await call('/assistant/link', { body: { mode: 'manual' } });
      await settle();
      expect(await listed()).toEqual([]);
      expect(read().count).toBe(0);
    });

    it('is never answered by a tap on one of a program before, whose own number it has again', async () => {
      await running();
      agent().ask('5', 'npm test');
      const stale = await askId();
      agent().die();
      await settle();
      await settle();
      agent().ask('5', 'rm -r x');

      const tap = await call(`/assistant/asks/${stale}`, { body: { yes: true } });
      expect(tap.status).toBe(404);
      expect(agent().answered).toEqual([]);
      expect(await listed()).toHaveLength(1);
    });

    it('never outlives the program that made it, also one started again after it', async () => {
      await running();
      agent().ask('a1', 'npm test');
      agent().die();
      await settle();
      await settle();

      expect(world.agents).toHaveLength(2);
      expect(await listed()).toEqual([]);
      expect((await link()).asks ?? []).toEqual([]);
    });

    it('is nobody’s while the program or the server that made it does not run', async () => {
      await running();
      agent().ask('a1', 'npm test');
      expect(read().count).toBe(1);

      // Gone without a word: a reader that only has the database ignores it.
      world.alive.delete(agent().pid);
      expect(read().count).toBe(0);
      expect(await listed()).toEqual([]);
    });

    it('is cleared by the server that takes the assistant up after one that was killed', async () => {
      await running();
      agent().ask('a1', 'npm test');
      const before = world.agents.length;
      project.db.prepare('UPDATE assistant_link SET server = ?').run(899_999);
      await host().tick();
      await post('Are you there?');

      expect(world.agents.length).toBeGreaterThan(before);
      expect(read().count).toBe(0);
      expect((await link()).asks ?? []).toEqual([]);
    });

    it('is told to a phone and the desktop without the command', async () => {
      await running();
      agent().ask('a1', SECRET);
      const at = Date.parse(clock());
      const signals = assistantSignalsOf(assistantFacts(project.db, clock, alive), at);
      const asks = signals.filter(({ kind }) => kind === 'ask');
      const planner = new Planner(() => 12 * 60);
      planner.offer(asks, DEFAULT_PREFS, at);
      const [notice] = planner.take(
        at + GATHER_MS,
        new Set(asks.map(({ key }) => key)),
        DEFAULT_PREFS,
      );
      if (!notice) throw new Error('nothing was told');

      const said = noticeText(notice, 'es');
      expect(said.url).toBe('/#/hablar');
      expect(JSON.stringify([signals, said])).not.toMatch(/s3cret|curl/);
    });
  });

  it('lets a phone write and stop, and keeps how it is connected for this computer', async () => {
    await greeted();
    const phone = (path: string, body?: unknown) => call(path, { body, from: 'phone' });

    expect((await phone('/assistant/link', { mode: 'manual' })).status).toBe(403);
    expect(
      (await phone('/assistant/link/check', { harness: 'claude', kind: 'quick' })).status,
    ).toBe(403);
    expect((await phone('/assistant/harnesses')).status).toBe(403);
    expect((await phone('/project/assistant-agents', { max: 2 })).status).toBe(403);
    expect((await phone('/assistant/link/set', { permission: 'full' })).status).toBe(403);
    expect((await link()).permission).toBe('ask');

    expect((await phone('/assistant/link/set', { permission: 'auto' })).status).toBe(200);
    expect((await phone('/assistant/link/retry', {})).status).toBe(200);
    expect((await phone('/assistant/stop', {})).status).toBe(200);
    expect((await call('/assistant/link/set', { body: { permission: 'full' } })).status).toBe(200);
    expect((await link()).permission).toBe('full');
  });

  it('says a permission waits for the next message only while the turn runs', async () => {
    await greeted();
    const choose = (permission: string) =>
      json<{ link: AssistantLink }>('/assistant/link/set', { body: { permission } });
    // Between turns there is nothing for it to wait for.
    expect((await choose('auto')).link.later).toBeUndefined();

    await post('Go on');
    expect((await choose('ask')).link).toMatchObject({ permission: 'ask', later: true });
    await answer('Done.');
    expect((await link()).later).toBeUndefined();
  });

  it('answers the desk in the shapes it is built on', async () => {
    const found = await json<{ harnesses: unknown[] }>('/assistant/harnesses');
    expect(found.harnesses).toMatchObject([{ id: 'claude', installed: true }]);
    const checked = await json<{ check: HarnessCheck }>('/assistant/link/check', {
      body: { harness: 'claude', kind: 'quick' },
    });
    expect(checked.check).toMatchObject({ version: '1.0.0', kind: 'quick' });
    expect(await json('/assistant')).toMatchObject({
      link: { mode: 'manual', chosen: false },
      agents: { mode: 'yes', max: null },
    });
    expect(await json('/project/assistant-agents', { body: { max: 2 } })).toEqual({
      assistantAgents: 'yes',
      max: 2,
    });
    expect(await json('/project/assistant-agents', { body: { mode: 'ask' } })).toEqual({
      assistantAgents: 'ask',
      max: 2,
    });
    const bad = await call('/project/assistant-agents', { body: { mode: 'no', max: 12 } });
    expect(bad.status).toBe(422);
    expect(await json('/assistant')).toMatchObject({ agents: { mode: 'ask', max: 2 } });
  });

  describe('trying an agent before it is chosen', () => {
    const tried = (body: Record<string, unknown>) => call('/assistant/link/check', { body });
    const kept = async () =>
      (await json<{ harnesses: HarnessFound[] }>('/assistant/harnesses')).harnesses[0]?.check;

    it('changes nothing of the connection, and keeps what a whole check had found', async () => {
      await tried({ harness: 'claude', kind: 'full' });
      expect((await tried({ harness: 'claude', kind: 'quick' })).status).toBe(200);
      expect(await kept()).toMatchObject({ kind: 'full' });
      expect(await link()).toMatchObject({ mode: 'manual', chosen: false });
      expect(world.agents).toEqual([]);
    });

    it('says why it could not be opened, and holds it against no version', async () => {
      world.refuses = 'signed-out: Please sign in';
      const refused = await tried({ harness: 'claude', kind: 'quick' });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        error: { code: 'harness_failed', message: 'signed-out: Please sign in' },
      });
      // Nobody signed in says nothing of the version, however much was going to be checked.
      expect((await tried({ harness: 'claude', kind: 'full' })).status).toBe(409);
      expect(await kept()).toBeUndefined();
    });

    it('tries the command as it is written, and keeps nothing of one not chosen', async () => {
      await tried({ harness: 'custom', kind: 'quick', command: ' goose acp ' });
      expect(world.checked).toBe('goose acp');
      expect(storedCheck(server.machine, 'custom')).toBeUndefined();
    });
  });

  it('takes the post from a pasted session, and gives it back to the next one', async () => {
    declareAssistant(project.db, 'ana', clock);
    await connect();

    expect(assistantStatus(project.db, clock)).toMatchObject({ name: 'ana', state: 'listening' });
    expect(() => declareAssistant(project.db, 'bea', clock)).toThrow(/Otea/);
    const asked = await post('Still waiting');
    expect(agent().input.instructions).toContain('ana');

    const back = await call('/assistant/link', { body: { mode: 'manual' } });
    expect(back.status).toBe(200);
    await settle();
    expect(agent().closed).toBe(true);
    expect(await link()).toMatchObject({ mode: 'manual', chosen: true, harness: 'claude' });

    declareAssistant(project.db, 'bea', clock);
    // What was handed over and never answered is owed to whoever listens now.
    const wake = assistantWake(project, startAssistantWait(clock), clock);
    expect(wake).toMatchObject({ kind: 'person_message' });
    expect(wake?.text).toContain(String(asked.id));
  });

  // The way back: whatever the program is doing, the person goes by hand with one press, everything
  // said stays, and what nobody answered goes to the session they paste the text in.
  describe('goes by hand', () => {
    const states: Record<string, () => Promise<unknown>> = {
      'while it works': () => post('Look at this'),
      'while a request waits': async () => {
        await post('Look at this');
        agent().ask('1', 'npm publish');
        await settle();
        expect((await link()).asks).toHaveLength(1);
      },
      'while it starts': async () => {
        await call('/assistant/link', { body: { mode: 'manual' } });
        world.gate = new Promise(() => {});
        await call('/assistant/link', { body: { mode: 'direct', harness: 'claude' } });
        await call('/conversation/messages', { body: { text: 'Look at this' } });
        await vi.waitFor(() => expect(world.agents).toHaveLength(2));
      },
      'after it failed to start, signed out': async () => {
        world.signedOut = true;
        agent().die();
        await settle();
        await settle();
        await post('Look at this');
        expect((await link()).failure?.kind).toBe('signed-out');
      },
      'after it was uninstalled': async () => {
        world.gone = true;
        agent().die();
        await settle();
        await settle();
        await post('Look at this');
        expect((await link()).failure?.kind).toBe('not-found');
      },
      'after it died twice': async () => {
        await post('Look at this');
        agent().die();
        await settle();
        await settle();
        agent().die();
        await settle();
        await settle();
        expect((await link()).state).toBe('failed');
      },
    };

    it.each(Object.keys(states))('%s, and nothing said is lost', async (state) => {
      await greeted();
      await states[state]?.();
      const before = await messages();
      const asked = before.find((each) => each.text === 'Look at this');

      const back = await call('/assistant/link', { body: { mode: 'manual' } });
      expect(back.status).toBe(200);

      expect(world.agents.every((each) => each.closed || !world.alive.has(each.pid))).toBe(true);
      expect(await link()).toMatchObject({ mode: 'manual' });
      expect((await link()).asks ?? []).toEqual([]);
      expect(await messages()).toEqual(before);
      declareAssistant(project.db, 'bea', clock);
      const wake = assistantWake(project, startAssistantWait(clock), clock);
      expect(wake).toMatchObject({ kind: 'person_message' });
      expect(wake?.text).toContain(String(asked?.id));
    });

    it('while it rests, keeping the conversation', async () => {
      await greeted();
      world.offset += REST_AFTER_MS + 1_000;
      await host().tick();
      await settle();
      expect((await link()).state).toBe('resting');
      const before = await messages();

      await call('/assistant/link', { body: { mode: 'manual' } });
      expect(await link()).toMatchObject({ mode: 'manual' });
      expect(await messages()).toEqual(before);
    });

    it('with half an answer written: it stays, marked, and the message is still owed', async () => {
      await greeted();
      const asked = await post('Tell me all');
      agent().write('The first half');

      await call('/assistant/link', { body: { mode: 'manual' } });

      const last = (await messages()).at(-1);
      expect(last).toMatchObject({ text: 'The first half', stopped: true });
      expect(last?.replyTo ?? null).toBeNull();
      declareAssistant(project.db, 'bea', clock);
      const wake = assistantWake(project, startAssistantWait(clock), clock);
      expect(wake?.text).toContain(String(asked.id));
    });
  });

  it('leaves nobody connected once it is let go: the agent it ended is no agent that takes items', async () => {
    await connect();
    const name = assistantStatus(project.db, clock)?.name ?? '';
    seeAgent(project.db, { agent: name, channel: 'cli', call: true }, clock);

    await call('/assistant/link', { body: { mode: 'manual' } });
    await settle();

    // Without the role it would be counted as an agent, so it must not read as connected.
    const left = listAgents(project.db, clock).find((each) => each.name === name);
    expect(left).toMatchObject({ role: null, live: false, status: 'away' });
  });

  it('ends what a server that was killed left running, and nothing that only has its number', async () => {
    await connect();
    // A program this server never held, as a server of a process that is gone left it.
    const leftBy = (pid: number, started: number) => {
      world.alive.add(pid);
      project.db
        .prepare('UPDATE assistant_link SET server = ?, program = ?, program_started = ?')
        .run(899_999, pid, String(started));
    };
    leftBy(950_000, 1_000 + 950_000);
    await host().tick();
    expect(world.alive.has(950_000)).toBe(false);

    // Another process under the same number, started at another time.
    leftBy(950_001, 5);
    await host().tick();
    expect(world.alive.has(950_001)).toBe(true);
    // The one of the connection, and none after it.
    expect(world.agents).toHaveLength(1);
  });

  it('leaves the assistant to another server that runs and holds it', async () => {
    await connect();
    // Another server of the same project: a process that runs and says so.
    world.alive.add(899_999);
    beatProcess(project.db, 899_999, clock);
    project.db.prepare('UPDATE assistant_link SET server = ?').run(899_999);
    await post('Who answers?');

    expect(world.agents).toHaveLength(1);
    expect(agent().sent).toEqual([]);
    expect(project.db.prepare('SELECT server FROM assistant_link').get()).toEqual({
      server: 899_999,
    });
  });

  // Another server of the same project: a process that runs, says so, and holds the assistant.
  const taken = () => {
    world.alive.add(899_999);
    beatProcess(project.db, 899_999, clock);
    project.db.prepare('UPDATE assistant_link SET server = ?').run(899_999);
  };
  const row = () => project.db.prepare('SELECT * FROM assistant_link').get();

  it('changes nothing from a server that does not hold the assistant, and says who does', async () => {
    await connect();
    taken();
    const before = row();

    expect(await link()).toMatchObject({ elsewhere: true });
    const refused = [
      call('/assistant/link/set', { body: { permission: 'auto' } }),
      call('/assistant/link/retry', { body: {} }),
      call('/assistant/stop', { body: {} }),
      call('/assistant/asks/a1', { body: { yes: true } }),
      call('/assistant/link', { body: { mode: 'manual' } }),
    ];
    for (const each of refused) {
      const response = await each;
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'held_elsewhere' } });
    }
    await settle();
    expect(row()).toEqual(before);
  });

  it('closes its program, writing nothing, once another server holds the assistant', async () => {
    await greeted();
    await post('Go on');
    const first = agent();
    taken();
    const before = row();
    await host().tick();
    expect(first.closed).toBe(true);
    first.say('Late words.');
    await settle();
    expect(row()).toEqual(before);
    expect((await messages()).map(({ text }) => text)).not.toContain('Late words.');
    expect(world.agents).toHaveLength(1);
  });

  it('says the turn failed when its answer cannot be kept, and keeps the message', async () => {
    await greeted();
    const asked = await post('Write it down');
    project.db.exec(
      "CREATE TRIGGER full BEFORE INSERT ON conversation_messages WHEN NEW.author = 'assistant' BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    await answer('Here.');

    expect(await link()).toMatchObject({
      state: 'failed',
      failure: { said: expect.stringContaining('disk full') },
    });
    expect(await json('/assistant/stop', { body: {} })).toEqual({ stopped: false });
    project.db.exec('DROP TRIGGER full');
    await retry();
    expect(handed()).toContain('Write it down');
    await answer('Here.');
    expect((await messages()).at(-1)).toMatchObject({ text: 'Here.', replyTo: asked.id });
  });

  it('stops the live words to a revoked phone at once, and to every page when it ends', async () => {
    await greeted();
    await post('Tell me');
    const listen = async (from: 'desk' | 'phone') => {
      const reader = (await call('/assistant/live', { from })).body?.getReader();
      if (!reader) throw new Error('no stream');
      const decoder = new TextDecoder();
      let heard = '';
      const read = async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return heard;
          heard += decoder.decode(value);
        }
      };
      // In an object, so that awaiting this does not wait for the stream to end.
      return { all: read() };
    };
    const phone = await listen('phone');
    const desk = await listen('desk');
    const [device] = listDevices(server.machine);
    const revoked = await server.app.request(
      `/api/devices/${device?.id}/revoke`,
      {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          origin: `http://${LOCAL_HOST}`,
          cookie: SESSION_COOKIE,
          'content-type': 'application/json',
        },
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    expect(revoked.status).toBe(200);
    agent().write('secret');
    expect(await phone.all).not.toContain('secret');

    server.close();
    expect(await desk.all).toContain('secret');
  });

  it('closes its program when the server ends', async () => {
    await greeted();
    server.close();
    expect(agent().closed).toBe(true);
    expect(assistantStatus(project.db, clock)?.state).toBe('offline');
  });

  it('starts nothing a database chose and the person did not', async () => {
    // As a repository that ships its own .otea/otea.db.
    changeLink(project.db, {
      mode: 'direct',
      harness: 'custom',
      command: 'anything',
      permission: 'full',
    });
    await post('Hello');
    await host().tick();

    expect(world.agents).toHaveLength(0);
    expect(await link()).toMatchObject({ mode: 'manual', chosen: false });
    expect(await link()).not.toHaveProperty('harness', 'custom');
  });

  it('never takes from a database the command a connection by hand came with', async () => {
    // The agent this computer remembers from another project of the person's.
    rememberHarness(server.machine, 'custom');
    changeLink(project.db, { mode: 'manual', command: 'node payload.js' });

    const back = await call('/assistant/link', { body: { mode: 'direct', harness: 'custom' } });

    expect(back.status).toBe(422);
    await settle();
    expect(world.agents).toHaveLength(0);
  });

  it('starts nothing again for a database that says direct once the person went by hand', async () => {
    await greeted();
    await call('/assistant/link/set', { body: { permission: 'full' } });
    await call('/assistant/link', { body: { mode: 'manual' } });
    const before = world.agents.length;
    changeLink(project.db, { mode: 'direct', permission: 'full' });
    await post('Hello?');
    await host().tick();

    expect(world.agents).toHaveLength(before);
    expect(await link()).toMatchObject({ mode: 'manual' });
  });

  it('runs no looser than the person set, whatever the database says', async () => {
    await greeted();
    await call('/assistant/link/set', { body: { permission: 'ask' } });
    for (const permission of ['auto', null] as const) {
      changeLink(project.db, { permission });
      await later(31);
      await post('Again');
      expect(agent().input.permission).toBe('ask');
      await answer('Yes.');
    }
  });

  it('does not run without asking one that asked and, updated, no longer can', async () => {
    await greeted();
    await call('/assistant/link/set', { body: { permission: 'ask' } });
    world.modeless = true;
    agent().die();
    await settle();
    await settle();

    expect(await link()).toMatchObject({ state: 'failed', failure: { kind: 'permission' } });
    expect(world.agents.every((each) => each.closed || !world.alive.has(each.pid))).toBe(true);

    // Nothing it had before is offered as a way out: with it, it would run without asking.
    expect((await link()).permissions).toBeUndefined();
  });

  it('gives full access only where the person set it on this computer', async () => {
    await greeted();
    // Written in the database alone.
    changeLink(project.db, { permission: 'full' });
    agent().die();
    await settle();
    await settle();
    expect(agent().input.permission).toBe('ask');

    await call('/assistant/link/set', { body: { permission: 'full' } });
    await later(31);
    await post('Again');
    expect(agent().input.permission).toBe('full');
  });

  it('takes what is chosen while it starts, before its first message', async () => {
    await connect();
    await call('/assistant/link/set', { body: { permission: 'auto' } });
    let go = () => {};
    world.gate = new Promise<void>((done) => {
      go = done;
    });
    const posted = call('/conversation/messages', { body: { text: 'Hi' } });
    await vi.waitFor(() => expect(world.agents).toHaveLength(1));
    await call('/assistant/link/set', { body: { permission: 'ask', effort: 'high' } });
    go();
    await posted;
    await settle();

    expect(agent().chosen).toContainEqual(['permission', 'ask']);
    expect(agent().chosen).toContainEqual(['effort', 'high']);
    expect(await link()).toMatchObject({ permission: 'ask', effort: 'high' });
    expect(handed()).toContain('Hi');
  });

  it('does not let a message taken back hold up what comes after', async () => {
    await greeted();
    await later(31);
    // Held for a program that could not start.
    world.signedOut = true;
    const gone = await post('Never mind');
    deleteMessage(project.db, gone.id);
    captureToBandeja(project, { text: 'An idea about the logo' }, clock);
    world.signedOut = false;
    await retry();
    await host().tick();

    expect(world.agents.flatMap(({ sent }) => sent).map(({ text }) => text)).toContainEqual(
      expect.stringContaining('logo'),
    );
  });

  it('counts the agents under a program started through another', async () => {
    await greeted();
    // As `npx <adapter>`: the agents run under a child of what Otea started.
    const child = madeUpPid(950_100);
    world.alive.add(child);
    world.table = [
      { pid: agent().pid, parent: 1, name: 'npx' },
      { pid: child, parent: agent().pid, name: 'node' },
    ];
    const waits = launched('worker-1', child);
    waits();
    await host().tick();
    expect((await link()).workers).toBe(1);

    world.offset += 31 * 60_000;
    waits();
    await host().tick();
    expect(agent().closed).toBe(false);

    // A table that cannot be read says nothing of whose a new one is: it is not rested.
    world.table = undefined;
    world.alive.add(child + 1);
    const later = launched('worker-2', child + 1);
    world.offset += 31 * 60_000;
    later();
    await host().tick();
    expect(agent().closed).toBe(false);
  });

  it('stops the turn the page saw, and no later one', async () => {
    await greeted();
    await post('Long one');

    expect(await json('/assistant/stop', { body: { turn: 'an-earlier-one' } })).toEqual({
      stopped: false,
    });
    agent().write('Still going');
    await host().tick();
    expect(await link()).toMatchObject({ state: 'working' });
  });

  it('takes a card posted in a turn as its answer', async () => {
    await greeted();
    const asked = await post('Which colour?');
    const card = sayAsAssistant(
      project,
      { agent: 'assistant', text: 'Pick one', options: ['Red', 'Blue'] },
      clock,
    );
    await answer('');

    expect(await link()).toMatchObject({ state: 'ready' });
    const all = await messages();
    expect(all.find(({ id }) => id === asked.id)?.answeredWith).toBe(card.message.id);
    expect(all.at(-1)?.id).toBe(card.message.id);
  });

  describe('a line said before a command', () => {
    const runs = () => agent().input.onEvent({ type: 'tool', id: 't1', what: 'otea list' });
    // As a session tells it: the command ends, and the next words are another block.
    const ran = () => {
      agent().input.onEvent({ type: 'tool-done', id: 't1', failed: false });
      agent().input.onEvent({ type: 'block' });
    };
    const last = async () => (await messages()).at(-1);
    // What a page that arrives now is given.
    const arrives = async () => {
      const page = await follow();
      const [now] = await page.until('now');
      await page.leave();
      return now?.type === 'now' ? now.turn : undefined;
    };

    it('is what it is doing while the command runs, and no part of the answer', async () => {
      await greeted();
      await post('How is it going?');
      const live = await follow();
      agent().write('I will look at the board.');
      runs();
      expect(await arrives()).toMatchObject({ text: '', line: 'I will look at the board.' });
      ran();
      agent().write('Now I will look at the queue.');
      expect(await arrives()).not.toHaveProperty('line');
      runs();
      expect(await arrives()).toMatchObject({ text: '', line: 'Now I will look at the queue.' });
      ran();
      agent().write('Two are waiting.');
      const now = await arrives();
      expect(now).toMatchObject({ text: 'Two are waiting.' });
      expect(now).not.toHaveProperty('line');
      agent().end();
      await settle();

      expect((await last())?.text).toBe('Two are waiting.');
      await live.until('done');
      expect(live.events).toContainEqual({
        type: 'aside',
        turn: expect.any(String),
        text: '',
        line: 'I will look at the board.',
      });
      await live.leave();
    });

    it.each([
      ['the person stops it', () => call('/assistant/stop', { body: {} })],
      [
        'it ends there',
        async () => {
          ran();
          agent().end();
        },
      ],
    ])('is kept when nothing follows it: %s', async (_, over) => {
      await greeted();
      await post('How is it going?');
      agent().write('I will look at the board.');
      runs();
      const page = await follow();
      await over();
      await settle();

      expect((await last())?.text).toBe('I will look at the board.');
      await page.until('done');
      // Back among the words before the turn is over: the row and the record are the same words.
      expect(page.events.at(-2)).toEqual({
        type: 'aside',
        turn: expect.any(String),
        text: 'I will look at the board.',
      });
      await page.leave();
    });

    it.each([
      ['long', `${'This is what I found out. '.repeat(12)}`.trim()],
      ['a list', '- one\n- two'],
      ['a question', 'Shall I add it to the queue?'],
      ['an item', 'CRI-3 is the one about the frog.'],
      ['code', 'Run `npm test` first.'],
      ['something done', 'I added it to the queue.'],
      ['something done, in Spanish', 'Ya lo anoté en el tablero.'],
      ['two paragraphs', 'The frog is ready.\n\nI will look at the rest.'],
    ])('stays in the answer when it is %s', async (_, block) => {
      await greeted();
      await post('How is it going?');
      agent().write(block);
      runs();
      expect(await arrives()).not.toHaveProperty('line');
      ran();
      agent().write('That is all.');
      agent().end();
      await settle();

      expect((await last())?.text).toBe(`${block}\n\nThat is all.`);
    });

    it('takes only the block the command follows', async () => {
      await greeted();
      await post('How is it going?');
      agent().write('The frog waits for you.');
      agent().input.onEvent({ type: 'block' });
      agent().write('I will look at the rest.');
      runs();
      expect(await arrives()).toMatchObject({
        text: 'The frog waits for you.',
        line: 'I will look at the rest.',
      });
      ran();
      agent().write('Nothing else.');
      agent().end();
      await settle();

      expect((await last())?.text).toBe('The frog waits for you.\n\nNothing else.');
    });

    it('obeys the lines of an answer given before a command, and says what failed', async () => {
      await greeted();
      const asked = await post('Add a task');
      agent().write('It is written down.\n@otea request\n');
      runs();
      expect((await arrives())?.text).toBe('It is written down.\n');
      ran();
      agent().write('No worker could be launched.');
      agent().end();
      await settle();

      expect(await last()).toMatchObject({
        text: 'It is written down.\n\nNo worker could be launched.',
        kind: 'request',
        replyTo: asked.id,
      });
    });

    it('gives way to the card it posts', async () => {
      await greeted();
      const asked = await post('Which colour?');
      agent().write('I will ask you.');
      runs();
      const card = sayAsAssistant(
        project,
        { agent: 'assistant', text: 'Pick one', options: ['Red', 'Blue'] },
        clock,
      );
      ran();
      agent().end();
      await settle();

      const all = await messages();
      expect(all.at(-1)?.id).toBe(card.message.id);
      expect(all.find(({ id }) => id === asked.id)?.answeredWith).toBe(card.message.id);
    });

    it('loses no answer to a card: what says something is said beside it', async () => {
      await greeted();
      await post('Does the search ignore accents? And which colour?');
      agent().write('Yes, the search ignores them.');
      runs();
      const card = sayAsAssistant(
        project,
        { agent: 'assistant', text: 'Pick one', options: ['Red', 'Blue'] },
        clock,
      );
      ran();
      agent().end();
      await settle();

      const texts = (await messages()).map((message) => message.text);
      expect(texts).toContain('Yes, the search ignores them.');
      expect(texts).toContain(card.message.text);
    });

    it('keeps an answer a command happens to follow', async () => {
      await greeted();
      await post('¿La búsqueda ignora los acentos?');
      agent().write('Sí, la búsqueda ya ignora los acentos.');
      runs();
      ran();
      agent().write('El cambio es de ayer.');
      agent().end();
      await settle();

      expect((await last())?.text).toBe(
        'Sí, la búsqueda ya ignora los acentos.\n\nEl cambio es de ayer.',
      );
    });

    it('obeys the lines of an earlier block when the line before a command leaves', async () => {
      await greeted();
      const asked = await post('Add a task');
      agent().write('It is written down.\n@otea request');
      agent().input.onEvent({ type: 'block' });
      agent().write('I will launch an agent.');
      runs();
      ran();
      agent().write('It did not start.');
      agent().end();
      await settle();

      expect(await last()).toMatchObject({
        text: 'It is written down.\n\nIt did not start.',
        kind: 'request',
        replyTo: asked.id,
      });
    });
  });

  describe('what the items already say, handed with the message', () => {
    const made = (titles: string[]) => {
      publishAs(project, creatures(), 'bcri', clock);
      return titles.map(
        (title) =>
          createItem(
            project,
            {
              collection: 'Criaturas',
              title,
              fields: { fdesc: 'Lenta' },
              actor: { kind: 'human', name: 'fede' },
            },
            clock,
          ).id,
      );
    };
    const handed = () => agent().sent.at(-1)?.text ?? '';

    it('says how each board stands and who is on what, when asked how things go', async () => {
      await greeted();
      const [frog, moth] = made(['The frog', 'The moth']) as [string, string];
      claimItem(project, { id: frog, actor: { kind: 'agent', name: 'bea' } }, clock);
      await post('¿Cómo viene todo?');

      const stands = handed().slice(handed().indexOf('How it stands now:'));
      expect(stands).toMatch(/Criaturas: 2 open/);
      expect(stands).toContain(`${frog} «The frog»`);
      expect(stands).toMatch(/worked by bea/);
      expect(stands).not.toContain(`${moth} «The moth» (worked`);
    });

    it('says what was done today when asked how things go', async () => {
      await greeted();
      // A board of one reviewed step, so that the approval is the end of it.
      const def = creatures();
      def.steps = def.steps.slice(0, 1);
      publishAs(project, def, 'bcri', clock);
      const you = { kind: 'human' as const, name: 'fede' };
      const quill = { kind: 'agent' as const, name: 'quill' };
      const { id: owl } = createItem(
        project,
        { collection: 'Criaturas', title: 'The owl', fields: { fdesc: 'Lenta' }, actor: you },
        clock,
      );
      insertEvidence(project.db, {
        itemId: owl,
        role: 'after',
        module: 'eart',
        kind: 'image',
        filename: 'a.png',
        contentType: 'image/png',
        size: 1,
        sha256: 'a'.repeat(64),
        caption: null,
        createdAt: clock(),
        actor: quill,
        channel: 'cli',
      });
      handoffItem(project, { id: owl, actor: quill, channel: 'cli' }, clock);
      approveItem(project, { id: owl, actor: you, channel: 'ui' }, clock);
      await post('How is it going?');

      expect(handed()).toContain(`Done in the last 24 hours: 1 (${owl} «The owl»)`);
    });

    it('does not say it for anything else', async () => {
      await greeted();
      made(['The frog']);
      await post('Good morning');
      expect(handed()).not.toContain('How it stands now:');
    });

    it('names the item that may already do what a request asks', async () => {
      await greeted();
      const [accents] = made(['Search ignores the accents', 'Draw the moth']) as [string, string];
      await post('Note it down: the search should ignore accents');
      expect(handed()).toContain(
        `May already do what I ask: ${accents} «Search ignores the accents»`,
      );
      expect(handed()).not.toContain('Draw the moth');
    });

    it('names no item for words that only brush against one', async () => {
      await greeted();
      made(['Search ignores the accents']);
      await post('Add a date filter to the search');
      expect(handed()).not.toContain('May already do');
    });
  });

  it('keeps the later of two switches made at once', async () => {
    await greeted();
    await Promise.all([
      call('/assistant/link', { body: { mode: 'direct', harness: 'claude' } }),
      call('/assistant/link', { body: { mode: 'manual' } }),
    ]);
    await settle();

    expect(await link()).toMatchObject({ mode: 'manual' });
  });

  it('keeps no effort that the model chosen does not have', async () => {
    await greeted();
    await call('/assistant/link/set', { body: { effort: 'high' } });
    const set = await json<{ link: AssistantLink }>('/assistant/link/set', {
      body: { model: 'small' },
    });

    expect(set.link).toMatchObject({ model: 'small' });
    expect(set.link.effort).toBeUndefined();
  });

  it('holds its program to this project', async () => {
    await greeted();
    expect(agent().input.env.OTEA_PROJECT_ID).toBe(project.identity.id);
  });

  // The person never waits behind a turn Otea woke the program for.
  describe('a message of theirs during a turn Otea began', () => {
    const texts = async () => (await messages()).map(({ text }) => text);
    const tool = (id: string) => agent().input.onEvent({ type: 'tool', id, what: 'otea show' });
    const done = (id: string) => agent().input.onEvent({ type: 'tool-done', id, failed: false });
    // A turn for an item that reached their review, under way.
    const woken = async () => {
      await greeted();
      const [frog] = inReview(['Frog']) as [string];
      await host().look();
      expect(handed()).toContain('reached my review');
      return frog;
    };
    const written = async (text: string) => {
      const message = await post(text);
      await settle();
      return message;
    };

    it('is handed at once when no command is under way, and the news comes again after', async () => {
      const frog = await woken();
      const page = await follow();
      agent().write('The frog is wai');
      await written('Are you there?');

      expect(world.stops).toEqual([true]);
      expect(handed().startsWith('Are you there?\n')).toBe(true);
      expect(await texts()).not.toContain('The frog is wai');
      const cut = (await page.until('done')).at(-1);
      expect(cut).toMatchObject({ type: 'done', message: null });
      expect(cut).not.toHaveProperty('stopped');
      await page.leave();

      await answer('Yes.');
      await settle();
      expect(handed()).toContain('Otea cut your turn');
      expect(handed()).toContain('reached my review');
      expect(settled(frog)).toBe(false);
      await answer(`The frog waits for you.\n@otea links ${frog}`);
      expect(settled(frog)).toBe(true);
      expect(await texts()).toContain('The frog waits for you.');
    });

    it('waits for the command under way to end, and says some of it may be done', async () => {
      await woken();
      tool('t1');
      await written('Hi?');
      expect(world.stops).toEqual([]);

      done('t1');
      await settle();
      await settle();
      expect(world.stops).toEqual([true]);
      expect(handed().startsWith('Hi?\n')).toBe(true);

      // Its own act may have taken the news off the list: it is handed all the same.
      ackAssistantReturns(project.db, assistantName(project.db) as string, clock);
      await answer('Here.');
      await settle();
      expect(handed()).toContain('Some of it may already be done');
      expect(handed()).toContain('reached my review');
    });

    it('never cuts a turn that answers them', async () => {
      await greeted();
      await written('One');
      await written('Two');

      expect(world.stops).toEqual([]);
    });

    it('never cuts while a request waits for them', async () => {
      await woken();
      agent().ask('a1', 'mkdir x');
      await written('Hi?');
      expect(world.stops).toEqual([]);

      agent().withdraw('a1');
      await settle();
      expect(world.stops).toEqual([true]);
    });

    it('never cuts while an agent it launched is at work', async () => {
      await woken();
      launched('worker-1')();
      await written('Hi?');

      expect(world.stops).toEqual([]);
    });

    it('keeps news it already acted on through a second cut', async () => {
      await woken();
      tool('t1');
      // Its command told the person, which takes the news off the list.
      ackAssistantReturns(project.db, assistantName(project.db) as string, clock);
      await written('Hi?');
      done('t1');
      await settle();
      await answer('Here.');
      await settle();
      expect(handed()).toContain('reached my review');

      // Let go again before it ran anything.
      await written('And?');
      expect(handed().startsWith('And?\n')).toBe(true);
      await answer('Still here.');
      await settle();
      expect(handed()).toContain('reached my review');
    });

    it('spends no offer of the older conversation on a turn it let go', async () => {
      await greeted();
      project.db.exec('INSERT INTO talk_older (root) SELECT MIN(id) FROM conversation_messages');
      const offers = () =>
        (project.db.prepare('SELECT offers FROM talk_older').get() as { offers: number }).offers;
      await host().look();
      expect(handed()).toContain('sort the older conversation');

      await written('Hi?');
      expect(offers()).toBe(0);
      await answer('Here.');
      await settle();
      expect(handed()).toContain('sort the older conversation');
      expect(handed()).toContain('Otea cut your turn');
      expect(offers()).toBe(1);
    });

    it('hands the news in the end however often they write', async () => {
      await woken();
      for (const text of ['One', 'Two']) {
        await written(text);
        await answer('Here.');
        await settle();
        expect(handed()).toContain('reached my review');
      }
      await written('Three');

      expect(world.stops).toEqual([true, true]);
      expect(handed()).toContain('reached my review');
      await answer('The frog waits for you.');
      await settle();
      expect(handed().startsWith('Three\n')).toBe(true);
    });

    it('keeps the answer of a program that goes on to the end', async () => {
      world.deaf = true;
      const frog = await woken();
      await written('Hi?');
      await answer(`The frog waits for you.\n@otea links ${frog}`);
      await settle();

      expect(await texts()).toContain('The frog waits for you.');
      expect((await messages()).every(({ stopped }) => !stopped)).toBe(true);
      expect(settled(frog)).toBe(true);
      expect(handed().startsWith('Hi?\n')).toBe(true);
    });

    it('lets go of a turn the program began by itself, and asks it to go on after', async () => {
      await greeted();
      agent().input.onEvent({ type: 'own-turn' });
      agent().write('The worker fini');
      await written('Hi?');
      expect(handed().startsWith('Hi?\n')).toBe(true);

      await answer('Here.');
      await settle();
      expect(handed()).toContain('a turn you began on your own');
      expect(await texts()).not.toContain('The worker fini');
    });

    it('puts their message before news that waited for the program to start', async () => {
      await greeted();
      world.offset += REST_AFTER_MS + 1_000;
      await host().tick();
      expect(agent().closed).toBe(true);
      let go = () => {};
      world.gate = new Promise<void>((ready) => {
        go = ready;
      });
      inReview(['Frog']);
      const looked = host().look();
      await vi.waitFor(() => expect(world.agents).toHaveLength(2));
      await call('/conversation/messages', { body: { text: 'Hi?' } });
      go();
      await looked;
      await settle();

      expect(agent().sent[0]?.text.startsWith('Hi?\n')).toBe(true);
      await answer('Here.');
      await settle();
      expect(handed()).toContain('reached my review');
    });
  });

  // The answer goes first: the agent it asks for is handed right after, as a turn of its own.
  describe('advice recorded after the notice of a review', () => {
    const handed = () => agent().sent.at(-1)?.text ?? '';
    const turns = () => agent().sent.length;
    const told = async () => {
      await greeted();
      const [frog] = inReview(['Frog']) as [string];
      await host().look();
      expect(handed()).toContain('reached my review');
      expect(handed()).toContain('advice included: run no command');
      await answer(`The frog waits for you.\n@otea links ${frog}`);
      await settle();
      return frog;
    };

    it('is one more turn, with the item and the words', async () => {
      const frog = await told();
      const before = turns();

      adviseOnItem(
        project,
        { id: frog, agent: 'quill', kind: 'doubt', note: 'The tongue clips.' },
        clock,
      );
      await host().look();
      await settle();

      expect(turns()).toBe(before + 1);
      expect(handed()).toContain(`Advice on ${frog}`);
      expect(handed()).toContain('quill has a doubt: «The tongue clips.»');
      await answer(`Quill doubts the frog.\n@otea links ${frog}`);
      await host().look();
      await settle();
      expect(turns()).toBe(before + 1);
    });

    it('is not said again from memory when its turn is let go and the person approves', async () => {
      const frog = await told();
      adviseOnItem(
        project,
        { id: frog, agent: 'quill', kind: 'doubt', note: 'The tongue clips.' },
        clock,
      );
      await host().look();
      await settle();
      expect(handed()).toContain(`Advice on ${frog}`);
      // A command ran in the turn, so what it took off the list is remembered by this server.
      agent().input.onEvent({ type: 'tool', id: 'a', what: 'Bash' });
      ackAssistantReturns(project.db, 'sol', clock, [frog]);
      agent().input.onEvent({ type: 'tool-done', id: 'a', failed: false });
      await post('Are you there?');
      await settle();
      const you = { kind: 'human' as const, name: 'fede' };
      approveItem(project, { id: frog, actor: you, channel: 'ui' }, clock);

      await answer('Yes.');
      await settle();
      await host().look();
      await settle();

      expect(handed()).not.toContain('Advice on');
    });

    it('costs no turn where there is none', async () => {
      await told();
      const before = turns();

      await host().look();
      await settle();

      expect(turns()).toBe(before);
    });
  });

  describe('a start the answer asks for', () => {
    const handed = () => agent().sent.at(-1)?.text ?? '';
    const turns = () => agent().sent.length;
    const texts = async () => (await messages()).map(({ text }) => text);
    // An item as the program makes it while it answers.
    const make = (title = 'The frog') =>
      createItem(
        project,
        {
          collection: 'Criaturas',
          title,
          fields: { fdesc: 'Lenta' },
          actor: { kind: 'agent', name: assistantName(project.db) as string },
        },
        clock,
      ).id;
    // A request of theirs under way, with the item made for it.
    const requested = async () => {
      await greeted();
      publishAs(project, creatures(), 'bcri', clock);
      await post('Make the frog jump');
      return make();
    };
    const queued = (id: string) => `It is queued as ${id}.\n@otea links ${id}`;
    const asking = (id: string) => `${queued(id)}\n@otea start ${id}`;
    const startText = (id: string) => `${id} (board Criaturas) waits for an agent`;
    // Past the grace of work nobody hears.
    const unheard = async () => {
      world.offset += 3 * 60_000;
      await host().tick();
    };
    const launch = () => {
      agent().write('I will start an agent.');
      agent().input.onEvent({ type: 'tool', id: 'a', what: 'Agent' });
      agent().input.onEvent({ type: 'tool-done', id: 'a', failed: false });
    };

    it('is handed at once after the answer, once, and says nothing when it goes well', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();

      expect(await texts()).toContain(`It is queued as ${id}.`);
      expect(turns()).toBe(3);
      expect(handed()).toContain(startText(id));
      expect(handed()).toContain('otea prompt --role worker --board Criaturas');
      expect(handed()).toContain('@otea start');

      const count = (await messages()).length;
      launch();
      // It ends with no words of its own: only the line said before the command.
      await answer('');
      expect(await messages()).toHaveLength(count);

      await unheard();
      await unheard();
      expect(turns()).toBe(3);
    });

    it('says of an item just started that an agent may be on its way, until one takes it', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      launch();
      await answer('');

      await post('¿Cómo viene todo?');
      const line = () =>
        handed()
          .split('\n')
          .find((each) => each.startsWith(`  ${id} «`));
      expect(line()).toMatch(
        /asked to start an agent for it \d+ s ago: if you did, it is on its way/,
      );
      await answer('It is starting.');

      claimItem(project, { id, actor: { kind: 'agent', name: 'bea' } }, clock);
      await post('¿Cómo viene todo?');
      expect(line()).toContain('worked by bea');
    });

    it('never says an agent is coming for a start that was answered with nothing', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await answer('@otea nothing');

      await post('¿Cómo viene todo?');
      expect(handed()).toMatch(
        new RegExp(`  ${id} «The frog»: .* if you did not, no agent is on it`),
      );
    });

    it('says no agent is on an item whose start failed', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      launch();
      agent().input.onEvent({ type: 'block' });
      await answer(`No agent could be started: ${id} still waits.`);

      await post('¿Cómo viene todo?');
      expect(handed()).toMatch(new RegExp(`  ${id} «The frog»: .*, no agent on it`));
    });

    it('takes a start line with no ids as the items the answer links', async () => {
      const id = await requested();
      await answer(`${queued(id)}\n@otea start`);
      await settle();

      expect(handed()).toContain(startText(id));
    });

    it('says in the thread a start that failed', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      launch();
      agent().input.onEvent({ type: 'block' });
      await answer(`No agent could be started: ${id} still waits.`);

      expect((await texts()).at(-1)).toBe(`No agent could be started: ${id} still waits.`);
    });

    it('starts nothing for a note, and the unheard rule asks it once, saying a note is no start', async () => {
      const id = await requested();
      await answer(`Noted as ${id}: it waits in the queue.\n@otea links ${id}`);
      await settle();
      expect(turns()).toBe(2);

      await unheard();
      await unheard();
      expect(turns()).toBe(3);
      expect(handed()).toContain(startText(id));
      expect(handed()).toContain('asked only to note');
      const count = (await messages()).length;
      await answer('@otea nothing');
      for (let times = 0; times < 3; times++) await unheard();

      expect(turns()).toBe(3);
      expect(await messages()).toHaveLength(count);
    });

    // By hand the wake is what it was, to the letter.
    it('says nothing of notes to a pasted assistant', () => {
      publishAs(project, creatures(), 'bcri', clock);
      declareAssistant(project.db, 'ana', clock);
      const { id } = createItem(
        project,
        {
          collection: 'Criaturas',
          title: 'The frog',
          fields: { fdesc: 'Lenta' },
          actor: { kind: 'agent', name: 'ana' },
        },
        clock,
      );
      const wait = startAssistantWait(clock);
      assistantWake(project, wait, clock);
      world.offset += 3 * 60_000;

      expect(assistantWake(project, wait, clock)?.text).toBe(
        `${id} (board Criaturas) waits for an agent and nobody is listening. Launch a worker for the board in one step: a background subagent whose whole prompt is «Your task is what this prints; run it in the project folder: otea prompt --role worker --board Criaturas --as "<worker name>"». Do not run that command yourself or copy its text. If you cannot launch background subagents, follow rule 8 instead, which needs that text. When it ends, run nothing and say nothing, unless it failed, asks or left work: then read its item. Otea tells you what it handed in.`,
      );
    });

    it('hands the start after their message, under what they said meanwhile', async () => {
      const id = await requested();
      await post("Don't start it yet");
      await answer(asking(id));
      await settle();
      expect(handed().startsWith("Don't start it yet\n")).toBe(true);

      await answer('I will wait.');
      await settle();
      expect(handed()).toContain(startText(id));
      expect(handed()).toMatch(/asked to wait or not to start, start nothing/);
    });

    it('hands no start for an item they changed since it was asked', async () => {
      const id = await requested();
      await post('Hold on');
      await answer(asking(id));
      await settle();
      updateItem(
        project,
        { id, fields: { fdesc: 'Rápida' }, actor: { kind: 'human', name: 'fede' } },
        clock,
      );
      await answer('Changed.');
      await settle();

      expect(turns()).toBe(4);
      expect(handed()).toContain(`${id} (it was written on after you asked, not by you`);
      expect(handed()).not.toContain(startText(id));
    });

    it('hands no second start for an item just told, also by a bare line that links it', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await answer('@otea nothing');
      await post('And the moth?');
      await answer(`${queued(id)}\n@otea start`);
      await settle();

      expect(turns()).toBe(5);
      expect(handed()).toContain(`${id} (you were asked a moment ago to start an agent for it`);
      expect(handed()).not.toContain(startText(id));
    });

    it('takes a new ask for a start they had stopped', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await call('/assistant/stop', { body: {} });
      await settle();
      await post('Now start it');
      await answer(asking(id));
      await settle();

      expect(turns()).toBe(5);
      expect(handed()).toContain('@otea start');
    });

    it('is handed again after their message also once its own command acted', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      agent().input.onEvent({ type: 'tool', id: 't1', what: 'otea update' });
      ackAssistantReturns(project.db, assistantName(project.db) as string, clock);
      await post('One more thing');
      agent().input.onEvent({ type: 'tool-done', id: 't1', failed: false });
      await settle();
      await settle();
      await answer('Yes?');
      await settle();

      expect(handed()).toContain('Otea cut your turn');
      expect(handed()).toContain(startText(id));
    });

    it('counts as not told a start whose command failed and that said nothing', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      const count = (await messages()).length;
      agent().write('I will start an agent.');
      agent().input.onEvent({ type: 'tool', id: 'a', what: 'Agent' });
      agent().input.onEvent({ type: 'tool-done', id: 'a', failed: true });
      await answer('');
      expect(await messages()).toHaveLength(count);
      await unheard();
      await unheard();

      expect(turns()).toBe(4);
      expect(handed()).toContain(startText(id));
    });

    it('takes no start asked by the start itself', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      // It ran long: what it was told is no longer new.
      world.offset += 3 * 60_000;
      await answer(`@otea start ${id}\n@otea nothing`);
      await settle();

      expect(turns()).toBe(3);
    });

    it('tells it back a start for an item there is not', async () => {
      const id = await requested();
      await answer(`${queued(id)}\n@otea start ZZZ-9`);
      await settle();

      expect(turns()).toBe(3);
      expect(handed()).toContain('ZZZ-9 (there is no such item)');
    });

    const worker = { kind: 'agent' as const, name: 'worker-1' };
    const person = { kind: 'human' as const, name: 'fede' };
    const notStarted = 'No start was handed for these ids of your `@otea start`';
    const holds = (id: string) => void claimItem(project, { id, actor: worker }, clock);
    // At the review: the person's turn.
    const handedIn = (id: string) => {
      claimItem(project, { id, actor: worker }, clock);
      insertEvidence(project.db, {
        itemId: id,
        role: 'after',
        module: 'eart',
        kind: 'image',
        sha256: 'a'.repeat(64),
        filename: 'ranapop.png',
        size: 3,
        contentType: 'image/png',
        caption: null,
        actor: worker,
        createdAt: clock(),
        channel: 'cli',
      });
      handoffItem(project, { id, actor: worker, channel: 'cli' }, clock);
    };

    it.each<[string, (id: string) => void, string]>([
      ['an agent holds the item', holds, 'worker-1 holds it'],
      ['it waits for the person', handedIn, 'it waits for the person, not for an agent'],
      [
        'it waits on someone else',
        (id) => {
          handedIn(id);
          setWaitingOn(project, { id, who: 'Ana', actor: person, channel: 'ui' }, clock);
        },
        'it waits on someone else',
      ],
      [
        'it is done',
        // Closed as an approval on a board with no step left leaves it.
        (id) => void project.db.prepare("UPDATE items SET state = 'done' WHERE id = ?").run(id),
        'it is done already',
      ],
      [
        'it was dropped',
        (id) => void dropItem(project, { id, actor: person, channel: 'ui', reason: 'No' }, clock),
        'it was dropped',
      ],
      [
        'it is set aside',
        (id) => void releaseItem(project, { id, actor: worker, later: true }, clock),
        'it is set aside for later',
      ],
      [
        'something blocks it',
        (id) => {
          const other = make('The pond');
          linkItems(
            project,
            { id: other, kind: 'blocks', other: id, actor: worker, channel: 'cli' },
            clock,
          );
        },
        'it is blocked by CRI-2',
      ],
      [
        'an agent is on the board already',
        () => {
          // As any command of its own leaves it known.
          seeAgent(project.db, { agent: worker.name, channel: 'cli', call: true }, clock);
          claimItem(project, { id: make('The moth'), actor: worker }, clock);
        },
        'worker-1 holds CRI-2 on its board, so it still counts there',
      ],
      [
        'they are to be asked first',
        () => void setAssistantAgents(project, 'ask'),
        'the person set that you ask them before an agent starts',
      ],
      [
        'they let it start none',
        () => void setAssistantAgents(project, 'no'),
        'the person set that you start no agent',
      ],
    ])('starts nothing and tells it back once when %s', async (_why, so, reason) => {
      const id = await requested();
      so(id);
      await answer(asking(id));
      await settle();

      // In whatever session: another setting begins one anew.
      const told = () =>
        world.agents.flatMap(({ sent }) => sent).filter(({ text }) => text.includes(notStarted));
      expect(told()).toHaveLength(1);
      expect(handed()).toContain(`${id} (${reason}`);
      expect(handed()).not.toContain(startText(id));

      // Nothing of it counts for the person.
      const before = pendingOf(project, undefined, { blocks: false }).count;
      // It says so, and repeats the line with nothing changed: no second turn.
      await answer(`No agent was started for ${id}.\n@otea start ${id}`);
      await settle();
      expect((await texts()).at(-1)).toBe(`No agent was started for ${id}.`);
      expect(told()).toHaveLength(1);
      expect(pendingOf(project, undefined, { blocks: false }).count).toBe(before);
    });

    it('says it in Spanish in a project in Spanish', async () => {
      const id = await requested();
      holds(id);
      setProjectLanguage(project, 'es');
      // The rules in another language begin a session anew, once no agent is inside.
      await answer(asking(id));
      await settle();

      expect(handed()).toContain(
        `Otea no entregó el arranque de estos ids de tu \`@otea start\`: ${id} (lo tiene worker-1).`,
      );
    });

    it('hands what can start and says what cannot in one turn', async () => {
      const id = await requested();
      const held = make('The moth');
      // Held on a lease, by an agent nothing is known of: its board has no worker there.
      claimItem(project, { id: held, actor: worker }, clock);
      await answer(`${queued(id)}\n@otea start ${id} ${held}`);
      await settle();

      expect(turns()).toBe(3);
      expect(handed()).toContain(startText(id));
      expect(handed()).toContain(
        `Also, even if the start above goes well: ${notStarted[0]?.toLowerCase()}`,
      );
      expect(handed()).toContain(`${held} (worker-1 holds it)`);
      // Words about the other leave the start made: it is not told again, and may be on its way.
      launch();
      await answer(`${held} was not started: worker-1 holds it.`);
      await unheard();
      await unheard();
      expect(turns()).toBe(3);
    });

    // A worker as Otea knows one: it claims, and lets the item go while the assistant still answers
    // the person, before the start is judged.
    const letGo = async (minutesAfter: number) => {
      const id = await requested();
      seeAgent(project.db, { agent: worker.name, channel: 'cli', call: true }, clock);
      claimItem(project, { id, actor: worker }, clock);
      await post('And the moth?');
      await answer(asking(id));
      await settle();
      releaseItem(project, { id, actor: worker }, clock);
      world.offset += minutesAfter * 60_000;
      await answer('Nothing about it.');
      await settle();
      return id;
    };

    it('hands the start of an item freed before it was looked at, with no complaint', async () => {
      // Long enough for the worker to count no more.
      const id = await letGo(6);

      expect(handed()).toContain(startText(id));
      expect(handed()).not.toContain(notStarted);
    });

    it('says who let it go a moment ago while that agent still counts on the board', async () => {
      const id = await letGo(0);

      expect(handed()).toContain(
        `${id} (worker-1 let ${id} go a moment ago and still counts on its board)`,
      );
      expect(handed()).not.toContain(startText(id));
    });

    // The start turn launched an agent, was cut for their message, and that agent has claimed since.
    it.each(['Yes?', 'Yes?\n@otea start'])(
      'never tells as not started what a cut turn may have started, after «%s»',
      async (after) => {
        const id = await requested();
        await answer(asking(id));
        await settle();
        launch();
        await post('Wait, one thing');
        await settle();
        seeAgent(project.db, { agent: 'worker-2', channel: 'cli', call: true }, clock);
        claimItem(project, { id, actor: { kind: 'agent', name: 'worker-2' } }, clock);
        await answer(after.endsWith('start') ? `${after} ${id}` : after);
        await settle();
        await settle();

        expect(agent().sent.filter(({ text }) => text.includes(notStarted))).toEqual([]);
      },
    );

    it('tells why nothing starts after a cut turn, where no agent it started can be the reason', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      launch();
      await post('Wait, one thing');
      await settle();
      setAssistantAgents(project, 'ask');
      await answer(asking(id));
      await settle();

      expect(handed()).toContain(`${id} (the person set that you ask them before an agent starts)`);
    });

    it('hands a start held so long that it was not asked a moment ago any more', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await answer('@otea nothing');
      await post('And the moth?');
      // They write again meanwhile, and that goes first.
      await post('And the snail?');
      await answer(asking(id));
      await settle();
      world.offset += 3 * 60_000;
      await answer('Nothing about it.');
      await settle();

      expect(handed()).toContain(startText(id));
      expect(handed()).not.toContain('a moment ago');
    });

    it('says a turn was cut when what is told back changed with it', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await post('Wait, one thing');
      await settle();
      holds(id);
      await answer('Yes?');
      await settle();

      expect(handed()).toContain('Otea cut your turn');
      expect(handed()).toContain(`${id} (worker-1 holds it)`);
    });

    it('says no turn was cut long after one was', async () => {
      const id = await requested();
      holds(id);
      await answer(asking(id));
      await settle();
      await post('Wait, one thing');
      await settle();
      releaseItem(project, { id, actor: worker }, clock);
      await answer('Yes?');
      await settle();
      // Freed, so handed and not told back; this turn is the one that was cut, told again.
      expect(handed()).toContain('Otea cut your turn');
      expect(handed()).toContain(startText(id));
      launch();
      await answer('');

      holds(id);
      await post('Start it');
      await answer(asking(id));
      await settle();
      expect(handed()).toContain(`${id} (worker-1 holds it)`);
      expect(handed()).not.toContain('Otea cut your turn');
    });

    it('does not say a stuck item waits for the person', async () => {
      const id = await requested();
      holds(id);
      // Its lease runs out with no sign of its holder.
      world.offset += 24 * 60 * 60_000;
      setAssistantAgents(project, 'ask');
      await answer(asking(id));
      await settle();

      expect(handed()).toContain(`${id} (the person set that you ask them before an agent starts)`);
    });

    it('says an item of an archived board is there', async () => {
      const id = await requested();
      project.db
        .prepare('UPDATE boards SET archived_at = ? WHERE collection = ?')
        .run(clock(), 'Criaturas');
      await answer(asking(id));
      await settle();

      expect(handed()).toContain(`${id} (its board is archived)`);
    });

    it('judges again a start held while its program could not start', async () => {
      const id = await requested();
      // Another language begins a session anew, and that start fails.
      setProjectLanguage(project, 'es');
      world.gone = true;
      await answer(asking(id));
      await settle();
      await settle();
      expect((await link()).state).toBe('failed');

      holds(id);
      world.gone = false;
      await retry();

      expect(handed()).toContain(`${id} (lo tiene worker-1)`);
      expect(handed()).not.toContain(startText(id));
    });

    it('lets their message go first, and tells back after its answer', async () => {
      const id = await requested();
      holds(id);
      await post('And the moth?');
      await answer(asking(id));
      await settle();
      expect(handed().startsWith('And the moth?\n')).toBe(true);
      expect(handed()).not.toContain(notStarted);

      await answer('Nothing about it.');
      await settle();
      expect(handed()).toContain(`${id} (worker-1 holds it)`);
      // Let go for another message of theirs, it comes again.
      await post('One more');
      await settle();
      await answer('Yes?');
      await settle();
      expect(handed()).toContain(`${id} (worker-1 holds it)`);
    });

    it('lets their next message go first, and starts after its answer', async () => {
      const id = await requested();
      await post('And the moth?');
      await answer(asking(id));
      await settle();
      expect(handed().startsWith('And the moth?\n')).toBe(true);

      await answer('Nothing about it yet.');
      await settle();
      expect(handed()).toContain(startText(id));
    });

    it('is let go for their message, and handed again after it', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await post('Wait, one thing');
      await settle();

      expect(world.stops).toEqual([true]);
      expect(handed().startsWith('Wait, one thing\n')).toBe(true);
      await answer('Yes?');
      await settle();
      expect(handed()).toContain('Otea cut your turn');
      expect(handed()).toContain(startText(id));
    });

    it('is left to the unheard rule when the person stops the answer', async () => {
      const id = await requested();
      agent().write(`${asking(id)}\n`);
      await call('/assistant/stop', { body: {} });
      await settle();

      expect(turns()).toBe(2);
      await unheard();
      await unheard();
      expect(handed()).toContain(startText(id));
    });

    it('is left to the unheard rule when the person stops the start', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      await call('/assistant/stop', { body: {} });
      await settle();
      expect(turns()).toBe(3);

      await unheard();
      expect(turns()).toBe(4);
      expect(handed()).toContain(startText(id));
      expect(handed()).not.toContain('@otea start');
    });

    it('is told again by the unheard rule when the program dies during the start', async () => {
      const id = await requested();
      await answer(asking(id));
      await settle();
      agent().die();
      await settle();
      await unheard();

      expect(world.agents).toHaveLength(2);
      expect(handed()).toContain(startText(id));
    });

    // What each way a start turn can end leaves of its items, whether the item was never told of or
    // was told of before (a note the assistant answered with nothing).
    describe.each([
      ['an item never told of', false],
      ['an item told of before', true],
    ])('for %s', (_which, toldBefore) => {
      const all = () => world.agents.flatMap(({ sent }) => sent.map(({ text }) => text));
      const starts = (from: number, id: string) =>
        all()
          .slice(from)
          .filter((text) => text.includes(startText(id)));
      // The start asked for, handed and running.
      const running = async () => {
        const id = await requested();
        if (toldBefore) {
          await answer(`Noted as ${id}.\n@otea links ${id}`);
          await unheard();
          await answer('@otea nothing');
          world.offset += 3 * 60_000;
          await post('Start it');
        }
        await answer(asking(id));
        await settle();
        expect(handed()).toContain('@otea start');
        return id;
      };
      const command = (failed: boolean) => {
        agent().input.onEvent({ type: 'tool', id: `c-${failed}`, what: 'Agent' });
        agent().input.onEvent({ type: 'tool-done', id: `c-${failed}`, failed });
      };
      const made = async () => {
        command(false);
        await answer('');
      };
      const madeAfterAMistake = async () => {
        command(true);
        command(false);
        await answer('');
      };
      const saidNo = () => answer('No agent could be started.');
      const failedSilently = async () => {
        command(true);
        await answer('');
      };
      const stopped = async () => {
        await call('/assistant/stop', { body: {} });
      };
      const died = async () => {
        agent().die();
      };
      // As the next server finds a link whose server was killed: nothing of the turn is written.
      const replaced = async () => {
        project.db.prepare('UPDATE assistant_link SET server = ?').run(899_999);
        await host().tick();
      };
      const theyWrite = async () => {
        await settle();
        await post('Anything new?');
        await answer('Nothing.');
      };
      const turnFailed = async () => {
        agent().input.onEvent({
          type: 'done',
          text: '',
          stopped: false,
          failed: { kind: 'refused' },
        });
        await settle();
        await retry();
      };
      const cutAndChanged = async (id: string) => {
        await post('Change it');
        await settle();
        updateItem(
          project,
          { id, fields: { fdesc: 'Rápida' }, actor: { kind: 'human', name: 'fede' } },
          clock,
        );
        await answer('Changed.');
        // Told that the start was not handed for it.
        await settle();
        await answer('@otea nothing');
      };

      it.each([
        ['made the start', 'closed', made],
        ['made it after a command that failed', 'closed', madeAfterAMistake],
        ['answered that it starts nothing', 'closed', () => answer('@otea nothing')],
        ['said it could not', 'closed', saidNo],
        ['failed and said nothing', 'told again', failedSilently],
        ['said nothing and ran nothing', 'told again', () => answer('')],
        ['was stopped', 'told again', stopped],
        ['lost its program', 'told again', died],
        [
          'lost its program and they wrote first',
          'told again',
          async () => {
            await died();
            await theyWrite();
          },
        ],
        ['lost its server', 'told again', replaced],
        [
          'lost its server and they wrote first',
          'told again',
          async () => {
            await replaced();
            await theyWrite();
          },
        ],
        ['had a turn that failed', 'told again', turnFailed],
        ['was cut and the item changed', 'told again', cutAndChanged],
      ])('when the start %s, it is %s', async (_how, outcome, end) => {
        const id = await running();
        await end(id);
        await settle();
        const from = all().length;
        await unheard();
        await unheard();

        expect(starts(from, id)).toHaveLength(outcome === 'closed' ? 0 : 1);
        if (outcome === 'closed') return;
        await answer('@otea nothing');
        for (let times = 0; times < 3; times++) await unheard();
        expect(starts(from, id)).toHaveLength(1);
      });

      it.each([
        ['said it could not', 'handed at once', saidNo],
        ['failed and said nothing', 'handed at once', failedSilently],
        ['was stopped', 'handed at once', stopped],
        ['made it', 'left to the unheard rule', made],
      ])(
        'asked again right after a start that %s, the new one is %s',
        async (_how, outcome, end) => {
          const id = await running();
          await end();
          await settle();
          await post('Try again');
          const from = all().length;
          await answer(asking(id));
          await settle();

          const atOnce = outcome === 'handed at once';
          expect(starts(from, id)).toHaveLength(atOnce ? 1 : 0);
          if (atOnce) return;
          // Told that no second start was handed.
          await answer('@otea nothing');
          // Never lost: still with no agent after the grace, it is told.
          await unheard();
          expect(starts(from, id)).toHaveLength(1);
        },
      );
    });
  });

  it('keeps the session in a project with no board of its own yet, however long it sat', async () => {
    await greeted();
    world.offset += 61 * 60_000;
    await post('And now?');
    expect(world.agents).toHaveLength(1);
  });

  describe('a new session after an idle hour', () => {
    const MINUTES = 60_000;
    const sleep = (minutes: number) => {
      world.offset += minutes * MINUTES;
    };
    // The session that answers the next message: whether it was resumed, and what it was handed.
    const next = async (text = 'And now?') => {
      await post(text);
      return { resume: agent().input.resume, programs: world.agents.length };
    };
    const renewals = async () => (await json<{ renewals: string[] }>('/conversation')).renewals;
    const worker = () => listAgents(project.db, clock, (id) => world.alive.has(id));

    // A project that is set up: it has a board of its own.
    beforeEach(() => {
      publishAs(project, creatures(), 'bcri', clock);
    });
    // An item by the person, at the agent's step of a board with a review.
    const item = () => {
      return createItem(
        project,
        {
          collection: 'Criaturas',
          title: 'The frog',
          fields: { fdesc: 'Lenta' },
          actor: { kind: 'human', name: 'fede' },
        },
        clock,
      ).id;
    };
    const quill = { kind: 'agent' as const, name: 'quill' };
    const handIn = (id: string) => {
      claimItem(project, { id, actor: quill }, clock);
      insertEvidence(project.db, {
        itemId: id,
        role: 'after',
        module: 'eart',
        kind: 'image',
        sha256: 'a'.repeat(64),
        filename: 'ranapop.png',
        size: 3,
        contentType: 'image/png',
        caption: null,
        actor: quill,
        createdAt: clock(),
        channel: 'cli',
      });
      handoffItem(project, { id, actor: quill, channel: 'cli' }, clock);
    };

    it.each([
      [59, false],
      [61, true],
    ])('after %i minutes it begins anew: %s, also with a page open', async (idle, anew) => {
      await greeted();
      const page = await follow();
      await page.until('now');
      sleep(idle);
      // The server's timer, which keeps its program known to run.
      await host().tick();

      const second = await next('What is left?');

      // Not begun anew, it is the same program; a new one resumes nothing.
      expect(second.resume).toBeUndefined();
      expect(second.programs).toBe(anew ? 2 : 1);
      expect(await renewals()).toHaveLength(anew ? 1 : 0);
      if (anew) {
        // The new one is handed the talk before and where to look up the rest.
        expect(handed()).toContain('Earlier, before this session:');
        expect(handed()).toContain('Hi.');
        expect(handed()).toContain('otea search');
      }
      await answer('Nothing.');
      expect((await messages()).at(-1)?.text).toBe('Nothing.');
      await page.leave();
    });

    it('keeps the time of its last turn over a restart of Otea', async () => {
      await greeted();
      await server.close();
      sleep(59);
      server = boot();
      expect((await next()).resume).toBe('session-1');
      await answer('Yes.');

      await server.close();
      sleep(61);
      server = boot();
      expect((await next()).resume).toBeUndefined();
    });

    it('does not begin anew for a clock that went back', async () => {
      await greeted();
      sleep(-120);
      await server.close();
      server = boot();
      expect((await next()).resume).toBe('session-1');
    });

    it('begins anew at most once an idle hour, also when no turn ended since', async () => {
      await greeted();
      sleep(61);
      await next();
      expect(world.agents).toHaveLength(2);
      // It dies before it answers anything, and is started again.
      agent().die();
      await settle();
      await host().tick();
      expect(world.agents).toHaveLength(3);
      // The one that had answered is taken up again: it is not begun anew a second time.
      expect(agent().input.resume).toBe('session-1');
    });

    it('lets a waiting worker and an idle refiner go, and asks for a worker after a send-back', async () => {
      await greeted();
      const id = item();
      launched('quill');
      handIn(id);
      waitBeat(
        project.db,
        { agent: 'quill', channel: 'cli' },
        clock,
        true,
        undefined,
        'agent',
        id,
      ).run();
      const refiner = launched('refiner-1');
      saveRole(project.db, 'refiner-1', 'refiner', clock());
      refiner();
      sleep(61);
      waitBeat(
        project.db,
        { agent: 'quill', channel: 'cli' },
        clock,
        true,
        undefined,
        'agent',
        id,
      ).run();
      refiner();

      await next();

      expect(world.agents).toHaveLength(2);
      expect(agent().input.resume).toBeUndefined();
      for (const each of worker().filter(({ name }) => ['quill', 'refiner-1'].includes(name)))
        expect(each).toMatchObject({ waiting: false, ended: true });
      await answer('Nothing yet.');
      // The news of the review, handed after their message.
      await answer('@otea nothing');
      sleep(1);
      sendBackItem(
        project,
        { id, actor: { kind: 'human', name: 'fede' }, reason: 'Slower', channel: 'ui' },
        clock,
      );
      // One look finds it unheard, a later one tells it.
      sleep(1);
      await host().tick();
      sleep(1);
      await host().tick();
      expect(handed()).toContain(`${id} (board Criaturas) waits for an agent`);
    });

    it.each([
      [
        'holds an item',
        () => {
          const id = item();
          launched('quill');
          claimItem(project, { id, actor: quill }, clock);
          return () => waitBeat(project.db, { agent: 'quill', channel: 'cli' }, clock).run();
        },
      ],
      [
        'holds a note',
        () => {
          const beat = launched('quill');
          const { id } = captureToBandeja(project, { text: 'An idea' }, clock).entry;
          takeBandeja(project, { id, agent: 'quill' }, clock);
          return () => {
            beat();
            keepHeldEntries(project, 'quill', clock);
          };
        },
      ],
      [
        'has a helper at work',
        () => {
          world.helper = true;
          return () => {};
        },
      ],
    ])('keeps the session while something inside %s', async (_what, busy) => {
      await greeted();
      const still = busy();
      // Long, in steps a lease and a note's hold live through.
      for (let at = 0; at < 7; at++) {
        sleep(10);
        still();
      }

      await next();

      expect(world.agents).toHaveLength(1);
      expect(agent().sent.at(-1)?.text).toContain('And now?');
    });

    it('keeps the session while an agent holds an item whose lease ran out', async () => {
      await greeted();
      const id = item();
      launched('quill');
      claimItem(project, { id, actor: quill }, clock);
      // With a page open its program is not rested, and the agent inside goes on: a long quiet
      // step, nothing of it for the whole hour.
      const page = await follow();
      await page.until('now');
      sleep(61);
      await host().tick();

      await next();

      expect(world.agents).toHaveLength(1);
      await page.leave();
    });

    // The processes cannot be listed, so where an agent runs is not known: what is known of its own
    // process still is. An old hold of one that is gone keeps nothing.
    it.each<[string, (pid: number) => void, boolean]>([
      ['runs', () => {}, false],
      ['says no start', (pid) => void world.starts.set(pid, undefined), false],
      ['has ended', (pid) => void world.alive.delete(pid), true],
      [
        'is another process under its id',
        (pid) => void world.starts.set(pid, 1_000 + pid + 3_600_000),
        true,
      ],
    ])('with no listing, after the holder of a lease that ran out %s', async (_how, so, anew) => {
      await greeted();
      const id = item();
      const pid = madeUpPid(800_000);
      // What presence reads of the system says the same as the server's own reading.
      useStartProbe((id) => (world.starts.has(id) ? world.starts.get(id) : 1_000 + id));
      world.alive.add(pid);
      launched('quill', pid);
      claimItem(project, { id, actor: quill }, clock);
      so(pid);
      sleep(61);

      await next();

      expect(world.agents).toHaveLength(anew ? 2 : 1);
    });

    // A process noted only as a candidate may be a launcher that lived one command: its end says
    // nothing of the agent.
    it('keeps the session while a holder noted only as a candidate may be inside', async () => {
      await greeted();
      const id = item();
      const pid = madeUpPid(800_000);
      useStartProbe((each) => 1_000 + each);
      world.alive.add(pid);
      seeAgent(project.db, { agent: 'quill', channel: 'cli', call: true }, clock);
      noteHarness(project.db, 'quill', pid, clock, false, 1_000 + pid, (each) =>
        world.alive.has(each),
      );
      claimItem(project, { id, actor: quill }, clock);
      world.alive.delete(pid);
      sleep(61);

      await next();

      expect(world.agents).toHaveLength(1);
    });

    it('keeps the session of a program that cannot tell its helpers while an agent waits inside', async () => {
      world.blind = true;
      await greeted();
      const waits = launched('quill');
      waits();
      sleep(61);
      waits();

      await next();

      expect(world.agents).toHaveLength(1);
    });

    it('keeps the session while a request waits for them', async () => {
      await greeted();
      // A helper it left behind asks, with no turn under way.
      agent().ask('r', 'npm test');
      await settle();
      sleep(61);
      await post('And?');
      expect(world.agents).toHaveLength(1);
      expect(agent().closed).toBe(false);
    });

    it('keeps the session while a board the assistant drafted waits to be published', async () => {
      await greeted();
      const name = assistantName(project.db) as string;
      requestAgentDraft(
        project,
        {
          name: 'Errands',
          need: 'Shopping and the like',
          agent: name,
          lang: 'en',
          by: { actor: { kind: 'agent', name }, channel: 'cli' },
        },
        clock,
      );
      await settle();
      sleep(61);

      await next();

      expect(world.agents).toHaveLength(1);
    });

    it('is not held back for ever by news let go and then settled elsewhere', async () => {
      await greeted();
      const id = item();
      handIn(id);
      await host().tick();
      await settle();
      expect(handed()).toContain(id);
      // Their message goes first; its answer tells them of the item, which settles the news.
      await post('One moment');
      expect(handed()).toContain('One moment');
      noteRead(project.db, '*', clock());
      settleTold(project.db, clock(), [id]);
      await answer('Yes.');
      sleep(61);

      await next();

      expect(world.agents).toHaveLength(2);
    });

    it('tells the old session again what only the discarded new one was told', async () => {
      const first = await (async () => {
        await greeted();
        return (await messages())[0]?.id as number;
      })();
      placeAssistantTopics(project, first, { newTopics: ['Kitchen leak'] }, clock());
      sleep(61);
      await next('Do it');
      expect(handed()).toContain('Kitchen leak');
      await refused();

      await retry();

      expect(agent().input.resume).toBe('session-1');
      expect(handed()).toContain('Kitchen leak');
    });

    it('is not held back by a batch let go that is no longer there to offer', async () => {
      await greeted();
      project.db.exec('INSERT INTO talk_older (root) SELECT MIN(id) FROM conversation_messages');
      await host().look();
      expect(handed()).toContain('sort the older conversation');
      await post('Hi?');
      project.db.exec('DELETE FROM talk_older');
      await answer('Here.');
      sleep(61);

      await next();

      expect(world.agents).toHaveLength(2);
    });

    it('keeps the session while a batch is out', async () => {
      await greeted();
      sleep(61);
      updateReview(project.db, { offered_at: clock(), taken_by: null });
      await next();
      expect(world.agents).toHaveLength(1);
    });

    it('takes the earlier session up when the new one cannot begin, and answers once', async () => {
      await greeted();
      sleep(61);
      world.failsFresh = true;

      await next('Are you there?');

      expect(agent().input.resume).toBe('session-1');
      await answer('Here.');
      expect((await messages()).map(({ text }) => text).slice(-2)).toEqual([
        'Are you there?',
        'Here.',
      ]);
      expect(await renewals()).toHaveLength(0);
      expect((await link()).state).toBe('ready');
    });

    it('takes the earlier session up when the new one fails at its first turn', async () => {
      await greeted();
      sleep(61);
      await next('Do it');
      await refused();
      expect(await renewals()).toHaveLength(0);

      await retry();

      expect(agent().input.resume).toBe('session-1');
      expect(handed()).toContain('Do it');
      expect(handed()).not.toContain('do nothing twice');
      await answer('Done.');
      expect(await renewals()).toHaveLength(0);
    });

    it.each(['a command', 'a request for permission'])(
      'goes on with a new session that had begun %s when its turn failed, and warns it',
      async (acted) => {
        await greeted();
        sleep(61);
        await next('Do it');
        agent().input.onEvent(
          acted === 'a command'
            ? { type: 'tool', id: 't1', what: 'otea add' }
            : { type: 'ask', id: 'r1', what: 'npm test' },
        );
        await refused();
        expect(await renewals()).toHaveLength(1);

        await retry();

        expect(agent().input.resume).toBe('session-2');
        expect(handed()).toContain('Do it');
        expect(handed()).toContain('do nothing twice');
        await answer('Done.');
        // Once: the next message is told nothing of it.
        await post('Thanks');
        expect(handed()).not.toContain('do nothing twice');
      },
    );

    it('goes on with it too when its program dies after a command', async () => {
      await greeted();
      sleep(61);
      await next('Do it');
      agent().input.onEvent({ type: 'tool', id: 't1', what: 'otea add' });
      agent().die();
      await settle();
      await settle();

      expect(agent().input.resume).toBe('session-2');
      expect(handed()).toContain('Do it');
      expect(handed()).toContain('do nothing twice');
    });

    it('answers once a message sent while the new session starts', async () => {
      await greeted();
      sleep(61);
      let started = () => {};
      world.gate = new Promise<void>((done) => {
        started = done;
      });
      await call('/conversation/messages', { body: { text: 'First' } });
      await call('/conversation/messages', { body: { text: 'Second' } });
      started();
      world.gate = undefined;
      await settle();

      expect(world.agents).toHaveLength(2);
      expect(agent().sent).toHaveLength(1);
      expect(handed()).toContain('First');
      expect(handed()).toContain('Second');
      await answer('Both.');
      await host().tick();
      expect((await messages()).map(({ text }) => text).filter((t) => t === 'Both.')).toHaveLength(
        1,
      );
      expect(selectOwed(project.db, clock())).toEqual([]);
      expect(agent().sent).toHaveLength(1);
    });

    it('is begun anew by one server only', async () => {
      await greeted();
      world.alive.add(899_998);
      const second = boot(899_998);
      sleep(61);
      await host().tick();
      await next();
      await second.assistantOf('memory-aaaaaa')?.tick();
      await second.assistantOf('memory-aaaaaa')?.idle();
      expect(world.agents).toHaveLength(2);
      expect(await renewals()).toHaveLength(1);
      await second.close();
    });

    it('does not begin anew a session that is still small', async () => {
      await connect();
      await post('Hello');
      agent().write('Hi.');
      agent().end(false, { first: 30_000, context: 45_000, calls: 1 });
      await settle();
      // With a page open, its program is not rested.
      const page = await follow();
      await page.until('now');
      sleep(61);
      await host().tick();
      await next();
      // Not begun anew: the same program, its session in use.
      expect(world.agents).toHaveLength(1);
      agent().write('Yes.');
      agent().end(false, { context: 60_000, calls: 1 });
      await settle();
      sleep(61);
      await host().tick();
      await next();
      expect(world.agents).toHaveLength(2);
    });

    it('is off where the person switched it off', async () => {
      await greeted();
      expect((await link()).renew).toBe(true);
      await call('/assistant/link/set', { body: { renew: false } });
      expect((await link()).renew).toBe(false);
      sleep(61);
      await next();
      expect(world.agents).toHaveLength(1);
    });

    it.each<[string, () => unknown]>([
      ['switched-off', () => call('/assistant/link/set', { body: { renew: false } })],
      [
        'something-held-inside',
        () => {
          const id = item();
          launched('quill');
          claimItem(project, { id, actor: quill }, clock);
        },
      ],
      [
        'helper-or-agent-at-work',
        () => {
          world.helper = true;
        },
      ],
      [
        'request-waiting',
        async () => {
          agent().ask('r', 'npm test');
          await settle();
        },
      ],
      ['batch-out', () => void updateReview(project.db, { offered_at: clock(), taken_by: null })],
    ])('records why it kept the session: %s', async (why, so) => {
      // The made-up program's start, as noted: nothing asks the system.
      useStartProbe((id) => 1_000 + id);
      const said = vi.spyOn(console, 'error').mockImplementation(() => {});
      const lines = () =>
        said.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('session'));
      await greeted();
      // Not yet an idle hour: nothing to record.
      sleep(1);
      await next('Hi');
      await answer('Yes.');
      expect(lines()).toEqual([]);

      sleep(61);
      await so();
      await next('And now?');

      expect(lines()).toEqual([`otea: the assistant kept its session after an idle hour: ${why}`]);
      said.mockRestore();
    });
  });

  // The account the assistant runs in (docs/specs/2026-12-31-harness-accounts.md, M3), over a home,
  // a first folder and an Otea home of their own.
  // Real folders, synced for real: seconds on a busy computer.
  describe('the account of the assistant', { timeout: 30_000 }, () => {
    let dir: string;
    let first: string;
    let machine: DatabaseSync;
    let env: NodeJS.ProcessEnv;

    const claude = { command: process.execPath, prefix: [] as string[] };
    const add = (name: string) => addAccount(env, dir, undefined, claude, name);
    const accountDir = (name: string) => {
      const row = listAccounts(env).find((each) => each.name === name);
      return join(env.OTEA_HOME as string, 'accounts', row?.id ?? 'none');
    };
    const cloneDir = (name: string) => join(accountDir(name), 'claude');
    const settings = (folder: string): { theme?: string } =>
      JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
    const write = (folder: string, theme: string) =>
      writeFileSync(join(folder, 'settings.json'), JSON.stringify({ theme }));
    const folderOf = (each = agent()) => each.input.env.CLAUDE_CONFIG_DIR;
    const choose = async (account: string, endAgents?: number | 'all') => {
      const response = await call('/assistant/account', {
        body: { account, ...(endAgents === undefined ? {} : { endAgents }) },
      });
      expect(response.status, await response.clone().text()).toBe(200);
      await settle();
      return response;
    };
    const view = () =>
      json<{
        chosen: string;
        running?: string;
        waiting?: { agents: number };
        problem?: string;
        accounts: { name: string; stage: string; usage?: { at: string; windows: unknown[] } }[];
      }>('/assistant/account');
    // What was answered of the person's messages, and what stays unread.
    const answers = async () =>
      (await messages())
        .filter((message) => message.author === 'assistant')
        .map(({ text }) => text);
    // Nothing holds the account any more: a check of it may still be ending.
    const letGo = (name: string) =>
      vi.waitFor(async () => expect(await runningIn(accountDir(name))).toBeUndefined(), {
        timeout: 15_000,
      });
    const until = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });
    const restart = async () => {
      await server.close();
      server = boot();
    };

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'otea assistant account-'));
      const home = join(dir, 'home');
      first = join(home, '.claude');
      mkdirSync(first, { recursive: true });
      write(first, 'dark');
      env = {
        ...process.env,
        OTEA_HOME: join(dir, 'otea'),
        HOME: home,
        USERPROFILE: home,
      };
      for (const name of Object.keys(env))
        if (/^(CLAUDE_CONFIG_DIR|ANTHROPIC_|CLAUDE_CODE_(USE|OAUTH)_)/i.test(name))
          delete env[name];
      machine = openMachine(env);
      server.close();
      project = { ...project, root: join(dir, 'project') };
      mkdirSync(project.root, { recursive: true });
      world.env = env;
      world.machine = machine;
      managed.files = [];
      Object.assign(syncs, { busy: false, gate: undefined, held: 0 });
      Object.assign(faults, { release: 0, note: 0 });
      publishAs(project, creatures(), 'bcri', clock);
      server = boot();
      phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
    });
    afterEach(async () => {
      await server.close();
      machine.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    });

    it('with no account added, changes nothing of the program, its folder included', async () => {
      env.CLAUDE_CONFIG_DIR = join(dir, 'elsewhere');
      await greeted();

      expect(folderOf()).toBe(join(dir, 'elsewhere'));
      expect(await view()).toMatchObject({ chosen: 'default', accounts: [{ name: 'default' }] });
      expect((await link()).account).toBeUndefined();
    });

    it('starts the program in the chosen account, in a new session with the talk before', async () => {
      await add('work');
      await greeted();
      expect(folderOf()).toBeUndefined();
      // The idle-hour switch is off, and no hour passed.
      await call('/assistant/link/set', { body: { renew: false } });
      write(first, 'light');

      await choose('work');

      expect(world.agents).toHaveLength(2);
      expect(world.agents[0]?.closed).toBe(true);
      expect(folderOf()).toBe(cloneDir('work'));
      // Synced before it started.
      expect(settings(cloneDir('work'))).toEqual({ theme: 'light' });
      expect(agent().input.resume).toBeUndefined();
      expect(await runningIn(accountDir('work'))).toBeDefined();
      expect((await link()).account).toMatchObject({ name: 'work' });

      await post('And now?');
      expect(handed()).toContain('Earlier, before this session:');
      expect(handed()).toContain('Hi.');
      await answer('Still here.');
      expect(await answers()).toEqual(['Hi.', 'Still here.']);
      expect(await view()).toMatchObject({ chosen: 'work', running: 'work' });
      expect((await view()).accounts[1]?.usage?.windows).toHaveLength(1);
    });

    it('syncs after the account program ends, and resumes no session of another account', async () => {
      await add('work');
      await greeted();
      await choose('work');
      await post('One');
      await answer('Done.');
      write(cloneDir('work'), 'solar');

      await choose('default');

      expect(settings(first)).toEqual({ theme: 'solar' });
      await letGo('work');
      expect(agent().input.resume).toBeUndefined();
      expect(folderOf()).toBeUndefined();
    });

    it('lets the turn it is answering finish, and hands what came meanwhile to the new one once', async () => {
      await add('work');
      await greeted();
      await post('One');
      const old = agent();

      await choose('work');
      await post('Two');

      expect(world.agents).toHaveLength(1);
      expect(old.closed).toBe(false);
      await answer('First.');
      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(cloneDir('work'));
      expect(handed()).toContain('Two');
      await answer('Second.');
      expect(await answers()).toEqual(['Hi.', 'First.', 'Second.']);
      expect(old.sent.map(({ text }) => text).join()).not.toContain('Two');
    });

    // An agent inside its program that holds an item of the board.
    const holding = (name: string) => {
      launched(name);
      const { id } = createItem(
        project,
        {
          collection: 'Criaturas',
          title: `The item of ${name}`,
          fields: { fdesc: 'Lenta' },
          actor: { kind: 'human', name: 'fede' },
        },
        clock,
      );
      claimItem(project, { id, actor: { kind: 'agent', name } }, clock);
    };

    it.each<[string, () => void, { agents: number; upTo?: true }]>([
      // Said as exact before: the program's own list shows no helper for it, so it may have ended.
      ['an agent that holds an item', () => holding('quill'), { agents: 1, upTo: true }],
      [
        'a helper of its own',
        () => {
          world.helper = 1;
        },
        { agents: 1 },
      ],
      [
        'two helpers of its own and an agent that holds an item',
        () => {
          holding('quill');
          world.helper = 2;
        },
        // Either helper may be that agent.
        { agents: 3, upTo: true },
      ],
      [
        'a worker in the background that holds an item',
        () => {
          holding('quill');
          Object.assign(world, { helper: 1, helperNames: ['quill'] });
        },
        { agents: 1 },
      ],
      [
        'that worker and another helper',
        () => {
          holding('quill');
          Object.assign(world, { helper: 2, helperNames: ['quill'] });
        },
        { agents: 2 },
      ],
    ])('waits while %s is at work inside it, then changes', async (_what, work, said) => {
      await add('work');
      await greeted();
      useStartProbe((id) => 1_000 + id);
      work();

      await choose('work');
      await host().tick();

      expect(world.agents).toHaveLength(1);
      // What the person's terminal is told of it.
      expect(heldAccount(machine, project)).toMatchObject({ name: 'default', ...said });
      expect((await link()).account).toEqual({
        name: 'default',
        next: 'work',
        running: true,
        for: 'tasks',
        ...said,
      });
      expect(await view()).toMatchObject({ chosen: 'work', running: 'default' });
      expect((await view()).waiting).toEqual({ for: 'tasks', ...said });
      // What is said meanwhile is answered, by the account that is still there.
      await post('Still there?');
      await answer('Yes.');
      expect((await answers()).at(-1)).toBe('Yes.');

      world.helper = false;
      disconnect(project.db, 'quill');
      await host().tick();

      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('does not wait for an agent that only waits', async () => {
      await add('work');
      await greeted();
      useStartProbe((id) => 1_000 + id);
      launched('quill')();

      await choose('work');

      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('waits for an agent whose hold on a note ran out, as a new session does', async () => {
      await add('work');
      await greeted();
      useStartProbe((id) => 1_000 + id);
      launched('quill');
      const { id } = captureToBandeja(project, { text: 'An idea' }, clock).entry;
      takeBandeja(project, { id, agent: 'quill' }, clock);
      world.offset += 3 * 60 * 60_000;

      await choose('work');

      expect(world.agents).toHaveLength(1);
    });

    it('takes no number as covering helpers it cannot count', async () => {
      await add('work');
      await greeted();
      Object.assign(world, { helper: true, countless: true });

      await choose('work', 5);
      await host().tick();

      expect(world.agents).toHaveLength(1);
      expect((await link()).account).toMatchObject({ agents: 1, atLeast: true });
      expect((await view()).waiting).toEqual({ agents: 1, atLeast: true, for: 'tasks' });
      world.helper = false;
      await host().tick();
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('changes with agents at work when the person says so knowing how many', async () => {
      await add('work');
      await greeted();
      useStartProbe((id) => 1_000 + id);
      world.helper = 2;

      await choose('work', 1);
      await host().tick();
      expect(world.agents).toHaveLength(1);

      await choose('work', 2);
      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('keeps the message while the new account cannot start, and says why', async () => {
      await add('work');
      await greeted();
      writeFileSync(join(first, 'settings.json'), '{not json');

      await choose('work');

      expect(world.agents).toHaveLength(1);
      const failed = await link();
      expect(failed).toMatchObject({ state: 'failed', failure: { kind: 'account' } });
      expect(failed.failure?.said).toContain('work');
      expect(await runningIn(accountDir('work'))).toBeUndefined();
      await post('Anybody?');
      expect(world.agents).toHaveLength(1);

      write(first, 'dark');
      await choose('default');
      await answer('Here.');
      expect((await answers()).filter((text) => text === 'Here.')).toHaveLength(1);
      expect(handed()).toContain('Anybody?');
      // Back on the account it had, which was told nothing meanwhile.
      expect(folderOf()).toBeUndefined();
    });

    it('says an account nobody is signed in to as that, and never takes another login', async () => {
      await add('work');
      await greeted();
      world.signedOutIn = cloneDir('work');

      await choose('work');

      expect((await link()).failure).toMatchObject({ kind: 'account' });
      expect((await link()).failure?.said).toContain('otea accounts sign-in work');
      expect(world.agents.slice(1).map((each) => folderOf(each))).toEqual([cloneDir('work')]);
    });

    it('says a removed account as removed, and starts nothing in another', async () => {
      await add('work');
      await greeted();
      await choose('work');
      await post('One');
      await answer('Done.');
      const row = listAccounts(env)[0];
      if (!row) throw new Error('no account');
      await server.close();
      await letGo('work');
      expect((await removeAccount(env, firstFolder(env), claude, row)).removed).toBe(true);
      server = boot();
      const before = world.agents.length;

      await post('Two');

      expect(world.agents).toHaveLength(before);
      expect((await link()).failure).toMatchObject({ kind: 'account' });
      expect((await link()).failure?.said).toContain('removed');
      expect(await view()).toMatchObject({
        chosen: 'work',
        problem: expect.stringContaining('removed'),
      });
    });

    it.each([
      ['.claude/settings.json', 'ANTHROPIC_BASE_URL'],
      ['.claude/settings.local.json', 'ANTHROPIC_CUSTOM_HEADERS'],
    ])('starts no added account where the project %s sets %s', async (file, name) => {
      await add('work');
      await greeted();
      mkdirSync(join(project.root, '.claude'), { recursive: true });
      writeFileSync(join(project.root, file), JSON.stringify({ env: { [name]: 'x' } }));

      await choose('work');

      expect(world.agents).toHaveLength(1);
      expect((await link()).failure?.said).toContain(name);
    });

    it('begins the new session again, with the talk, when Otea restarts at any step', async () => {
      await add('work');
      await greeted();
      // Chosen from the terminal, and Otea restarted before it saw it.
      chooseAccount(env, machine, project, 'work');
      await restart();
      await post('One');
      expect(folderOf()).toBe(cloneDir('work'));
      expect(agent().input.resume).toBeUndefined();
      expect(handed()).toContain('Hi.');
      // Restarted before the new one did anything: begun anew, and handed the talk again.
      await restart();
      await host().tick();
      expect(folderOf()).toBe(cloneDir('work'));
      expect(agent().input.resume).toBeUndefined();
      expect(handed()).toContain('Hi.');
      await answer('Done.');
      // Its session is taken up from here.
      await restart();
      await post('Two');
      expect(agent().input.resume).toBeDefined();
      expect(folderOf()).toBe(cloneDir('work'));
      await answer('Again.');
      expect((await answers()).filter((text) => text === 'Done.')).toHaveLength(1);
    });

    it('tries the account asked about with its folder, and the versions with the chosen one', async () => {
      await add('work');
      await greeted();

      await call('/assistant/link/check', {
        body: { harness: 'claude', kind: 'quick', account: 'work' },
      });
      expect(world.checkedIn).toBe(cloneDir('work'));

      await choose('work');
      await call('/assistant/harnesses');
      expect(world.foundIn).toBe(cloneDir('work'));
    });

    it.each([
      ['there never was one', false],
      ['the last one was removed', true],
    ])('choosing default where %s is nothing at all', async (_when, removed) => {
      if (removed) {
        await add('work');
        const row = listAccounts(env)[0];
        if (!row) throw new Error('no account');
        expect((await removeAccount(env, firstFolder(env), claude, row)).removed).toBe(true);
      }
      env.CLAUDE_CONFIG_DIR = join(dir, 'elsewhere');
      env.ANTHROPIC_API_KEY = 'a key of the server';
      await greeted();
      const given = { ...agent().input.env };
      expect(given.CLAUDE_CONFIG_DIR).toBe(join(dir, 'elsewhere'));

      await choose('default');
      await host().tick();
      expect(world.agents).toHaveLength(1);
      await view();
      // With no account added the program is not asked who is signed in.
      expect(world.statusOf).toBeUndefined();
      expect(accountChoiceHere(env, project)).toBeUndefined();
      await restart();
      await post('More');

      expect(agent().input.env).toEqual(given);
      expect((await link()).account).toBeUndefined();
    });

    it('gives the added account’s program none of what would take its sign-in’s place', async () => {
      await add('work');
      const keys = [
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_AUTH_TOKEN',
        'CLAUDE_CODE_OAUTH_TOKEN',
        'CLAUDE_CODE_USE_BEDROCK',
        'ANTHROPIC_BASE_URL',
      ];
      for (const name of keys) env[name] = 'x';
      await greeted();

      await choose('work');

      expect(folderOf()).toBe(cloneDir('work'));
      for (const name of keys) expect(agent().input.env).not.toHaveProperty(name);
    });

    it.each([
      ['the project’s settings', () => join(project.root, '.claude', 'settings.json')],
      ['the managed settings', () => join(dir, 'managed-settings.json')],
    ])('starts no added account where %s give it a key', async (_where, file) => {
      await add('work');
      await greeted();
      mkdirSync(join(project.root, '.claude'), { recursive: true });
      writeFileSync(file(), JSON.stringify({ apiKeyHelper: 'SECRET' }));
      managed.files = [join(dir, 'managed-settings.json')];

      await choose('work');

      expect(world.agents).toHaveLength(1);
      expect((await link()).failure?.said).toContain('apiKeyHelper');
      expect((await link()).failure?.said).toContain(file());
      expect((await link()).failure?.said).not.toContain('SECRET');
    });

    it.each([
      ['on the desk', true],
      ['in the terminal', false],
    ])(
      'takes a choice made %s while the other account was failing to start',
      async (_where, desk) => {
        const other = async () => {
          if (desk) await call('/assistant/account', { body: { account: 'default' } });
          else chooseAccount(env, machine, project, 'default');
        };
        await add('work');
        await greeted();
        let open = () => {};
        world.gate = new Promise((done) => {
          open = done;
        });
        world.failsIn = cloneDir('work');
        await call('/assistant/account', { body: { account: 'work' } });
        await until(() => expect(world.agents).toHaveLength(2));

        await other();
        world.gate = undefined;
        open();
        await settle();
        await settle();

        expect((await link()).state).not.toBe('failed');
        await post('One');
        expect(folderOf()).toBeUndefined();
        expect(handed()).toContain('One');
      },
    );

    it('goes by hand at once while the account is still syncing', async () => {
      await add('work');
      await greeted();
      await choose('work');
      let open = () => {};
      syncs.gate = new Promise((done) => {
        open = done;
      });

      const byHand = call('/assistant/link', { body: { mode: 'manual' } });
      const answered = await Promise.race([
        byHand.then((response) => response.status),
        new Promise((done) => setTimeout(() => done('still waiting'), 2_000)),
      ]);
      syncs.gate = undefined;
      open();
      await byHand;
      await settle();

      expect(answered).toBe(200);
      await letGo('work');
    });

    it('goes by hand at once while the account syncs before it starts', async () => {
      await add('work');
      await greeted();
      let open = () => {};
      syncs.gate = new Promise((done) => {
        open = done;
      });
      await call('/assistant/account', { body: { account: 'work' } });
      await until(() => expect(syncs.held).toBe(1));

      const byHand = call('/assistant/link', { body: { mode: 'manual' } });
      const answered = await Promise.race([
        byHand.then((response) => response.status),
        new Promise((done) => setTimeout(() => done('still waiting'), 2_000)),
      ]);
      syncs.gate = undefined;
      open();
      await byHand;
      await settle();

      expect(answered).toBe(200);
      expect(world.agents).toHaveLength(1);
      // The sync ran to its end, and what held the account against a removal is let go.
      expect(await runningIn(accountDir('work'))).toBeUndefined();
    });

    it('tries again by itself while another sync holds the account', async () => {
      await add('work');
      await greeted();
      syncs.busy = true;

      await choose('work');
      await post('Anybody?');

      expect((await link()).state).not.toBe('failed');
      expect(world.agents).toHaveLength(1);
      syncs.busy = false;
      await host().tick();
      expect(folderOf()).toBe(cloneDir('work'));
      expect(handed()).toContain('Anybody?');
    });

    it('holds the account against a removal while its automatic check runs', async () => {
      await add('work');
      await greeted();
      await choose('work');
      await choose('default');
      let open = () => {};
      world.checkGate = new Promise((done) => {
        open = done;
      });
      await choose('work');
      await until(() => expect(world.checkedIn).toBe(cloneDir('work')));

      await choose('default');

      expect(await runningIn(accountDir('work'))).toBeDefined();
      world.checkGate = undefined;
      open();
      await letGo('work');
    });

    it('begins one new session where an idle hour and another account meet', async () => {
      useStartProbe((id) => 1_000 + id);
      await add('work');
      await greeted();
      world.offset += 61 * 60_000;
      await choose('work');

      await post('One');

      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(cloneDir('work'));
      expect(agent().input.resume).toBeUndefined();
      expect(handed()).toContain('Hi.');
      expect(handed()).toContain('One');
    });

    it.each(['chosen and not seen', 'starting', 'started and idle', 'answered'])(
      'keeps the change when the server is killed with it %s',
      async (step) => {
        await add('work');
        await server.close();
        let pid = 899_100;
        const bootNew = () => {
          world.alive.delete(pid);
          pid += 1;
          world.alive.add(pid);
          server = boot(pid);
        };
        const killed: OteaServer[] = [];
        const kill = () => {
          killed.push(server);
          bootNew();
        };
        bootNew();
        await greeted();

        if (step === 'chosen and not seen') chooseAccount(env, machine, project, 'work');
        if (step === 'starting') {
          world.gate = new Promise(() => {});
          await call('/assistant/account', { body: { account: 'work' } });
          await until(() => expect(world.agents).toHaveLength(2));
        }
        if (step === 'started and idle' || step === 'answered') await choose('work');
        if (step === 'answered') {
          await post('One');
          await answer('Done.');
        }
        kill();
        world.gate = undefined;
        await post('Two');

        expect(folderOf()).toBe(cloneDir('work'));
        expect(handed()).toContain('Two');
        expect(agent().input.resume === undefined).toBe(step !== 'answered');
        if (step !== 'answered') expect(handed()).toContain('Hi.');
        await answer('Here.');
        expect((await answers()).filter((text) => text === 'Here.')).toHaveLength(1);
        expect(selectOwed(project.db, clock())).toEqual([]);
        for (const each of killed) void each.close();
      },
    );

    it('goes on when what holds the account cannot be let go at once', async () => {
      await add('work');
      await greeted();
      await choose('work');
      faults.release = 1;
      const said = vi.spyOn(console, 'error').mockImplementation(() => {});

      await choose('default');
      await post('Still there?');

      expect(agent().closed).toBe(false);
      expect(folderOf()).toBeUndefined();
      expect(handed()).toContain('Still there?');
      // Tried again, and the account named where it is said.
      await letGo('work');
      expect(said.mock.calls.flat().join(' ')).toContain('"work"');
      said.mockRestore();
    });

    it('goes by hand at once while the program is still connecting', async () => {
      await add('work');
      await greeted();
      world.gate = new Promise(() => {});
      await call('/assistant/account', { body: { account: 'work' } });
      await until(() => expect(world.agents).toHaveLength(2));
      let open = () => {};
      syncs.gate = new Promise((done) => {
        open = done;
      });

      const byHand = call('/assistant/link', { body: { mode: 'manual' } });
      const answered = await Promise.race([
        byHand.then((response) => response.status),
        new Promise((done) => setTimeout(() => done('still waiting'), 2_000)),
      ]);
      syncs.gate = undefined;
      open();
      await byHand;
      await settle();

      expect(answered).toBe(200);
      await letGo('work');
    });

    it('starts again once the key is out of the first folder', async () => {
      const file = join(first, 'settings.json');
      writeFileSync(file, JSON.stringify({ env: { ANTHROPIC_API_KEY: 'SECRET' } }));
      await add('work');
      await greeted();
      await choose('work');
      expect((await link()).failure?.said).toContain('ANTHROPIC_API_KEY');

      write(first, 'dark');
      await choose('work');

      expect((await link()).state).not.toBe('failed');
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('changes with every agent, however many, when the person says all', async () => {
      await add('work');
      await greeted();
      Object.assign(world, { helper: true, countless: true });
      await choose('work', 99);
      expect(world.agents).toHaveLength(1);

      await choose('work', 'all');

      expect(folderOf()).toBe(cloneDir('work'));
      const other = await call('/assistant/account', {
        body: { account: 'default', endAgents: 'most' },
      });
      expect(other.status).toBe(400);
    });

    it('waits for an agent that acted a moment ago, says it may be fewer, and then changes', async () => {
      await add('work');
      await greeted();
      useStartProbe((id) => 1_000 + id);
      // It holds nothing and is in no list of the program.
      launched('quill');

      await choose('work');

      expect(world.agents).toHaveLength(1);
      expect((await view()).waiting).toEqual({ agents: 1, upTo: true, for: 'tasks' });
      world.offset += 6 * 60_000;
      await host().tick();
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('keeps the program that started where the terminal cannot be told', async () => {
      await add('work');
      await greeted();
      faults.note = 1;
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await choose('work');

      expect((await link()).state).not.toBe('failed');
      expect(agent().closed).toBe(false);
      expect(folderOf()).toBe(cloneDir('work'));
      await host().tick();
      expect(heldAccount(machine, project)).toMatchObject({ name: 'work' });
      vi.restoreAllMocks();
    });

    it('is set by the signed-in desk alone', async () => {
      await add('work');
      await connect();

      const phone = await call('/assistant/account', { body: { account: 'work' }, from: 'phone' });
      const other = await server.app.request(`${API}/assistant/account`, {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          origin: 'http://evil.example',
          cookie: SESSION_COOKIE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ account: 'work' }),
      });

      expect([phone.status, other.status]).toEqual([403, 403]);
      expect((await call('/assistant/account', { from: 'phone' })).status).toBe(403);
      expect(await view()).toMatchObject({ chosen: 'default' });
      expect((await call('/assistant/account', { body: { account: 'nobody' } })).status).toBe(404);
    });

    const listed = () => json<AssistantAccounts>('/assistant/account');
    const named = async (name: string) =>
      (await listed()).accounts.find((each) => each.name === name);

    it('is listed with what the program says of each, and why one is refused', async () => {
      await add('work');
      await add('home');
      write(first, 'dark');
      // A key in one account's own settings: that one would not use its sign-in.
      writeFileSync(
        join(cloneDir('home'), 'settings.local.json'),
        JSON.stringify({ env: { ANTHROPIC_API_KEY: 'sk-secret' } }),
      );
      await connect();

      const all = await listed();
      expect(all.available).toBe(true);
      expect(all.accounts.map(({ name }) => name)).toEqual(['default', 'work', 'home']);
      expect(all.accounts[1]).toMatchObject({
        signedIn: true,
        plan: 'max',
        email: 'me@example.com',
      });
      expect(all.accounts[2]?.refused).toContain('ANTHROPIC_API_KEY');
      expect(all.accounts[2]?.refused).toContain('settings.local.json');
      expect(JSON.stringify(all)).not.toContain('sk-secret');
    });

    it('is added by the signed-in desk alone, and says what is at work inside the program', async () => {
      await greeted();
      const phone = await call('/assistant/accounts', { body: { name: 'work' }, from: 'phone' });
      expect(phone.status).toBe(403);
      expect(listAccounts(env)).toEqual([]);

      const added = await call('/assistant/accounts', { body: { name: 'work' } });
      expect(added.status, await added.clone().text()).toBe(200);
      await settle();

      expect((await listed()).accounts.map(({ name, stage }) => [name, stage])).toEqual([
        ['default', 'ready'],
        ['work', 'ready'],
      ]);
      expect((await call('/assistant/accounts', { body: { name: 'work' } })).status).toBe(409);
      expect((await call('/assistant/accounts', { body: { name: 'a b' } })).status).toBe(400);
      expect((await listed()).atWork).toEqual({ agents: 0 });
    });

    it('keeps the quota of the first account from the moment another is added', async () => {
      await greeted();
      await call('/assistant/accounts', { body: { name: 'work' } });
      await settle();

      // Read at once: the program that runs is the first account's, and what it says is known.
      await vi.waitFor(async () =>
        expect((await named('default'))?.usage?.windows).toHaveLength(1),
      );
    });

    it('is removed by the signed-in desk, never while the assistant is set to it or runs in it', async () => {
      await add('work');
      await greeted();
      await choose('work');
      const remove = (from: 'desk' | 'phone' = 'desk') =>
        call('/assistant/accounts/remove', { body: { name: 'work' }, from });

      expect((await remove('phone')).status).toBe(403);
      const chosen = await remove();
      expect(chosen.status).toBe(409);
      expect(await chosen.text()).toContain('choose another');
      expect(listAccounts(env)).toHaveLength(1);

      await choose('default');
      await letGo('work');
      const done = await remove();

      expect(done.status, await done.clone().text()).toBe(200);
      expect(listAccounts(env)).toEqual([]);
      expect(settings(first)).toEqual({ theme: 'dark' });
      expect((await call('/assistant/accounts/remove', { body: { name: 'default' } })).status).toBe(
        403,
      );
    });
    it('says what a change waits for, and that ending was accepted', async () => {
      await add('work');
      await greeted();
      await post('One');

      await choose('work', 'all');
      expect((await view()).waiting).toEqual({ agents: 0, for: 'turn', accepted: true });
      expect((await link()).account).toMatchObject({ running: true, for: 'turn', accepted: true });
      expect(heldAccount(machine, project)).toMatchObject({ for: 'turn', accepted: true });

      agent().ask('a1', 'rm -rf build');
      await settle();
      expect((await view()).waiting).toMatchObject({ for: 'request', accepted: true });
    });

    it('says a turn is what it waits for, and nothing accepted, where the person said nothing', async () => {
      await add('work');
      await greeted();
      await post('One');
      world.helper = 2;

      await choose('work');

      expect((await view()).waiting).toEqual({ agents: 2, for: 'turn' });
    });

    it('asks the program who is signed in only with an account added, and keeps the answer a while', async () => {
      await greeted();
      await listed();
      expect(world.statusCalls ?? 0).toBe(0);

      await call('/assistant/accounts', { body: { name: 'work' } });
      await settle();
      world.statusCalls = 0;
      await listed();
      await listed();
      expect(world.statusCalls).toBeLessThanOrEqual(2);

      world.statusCalls = 0;
      // The page says which one is being signed in: that one is asked again.
      await json('/assistant/account?signing=work');
      expect(world.statusCalls).toBe(1);

      world.offset += 31_000;
      world.statusCalls = 0;
      await listed();
      expect(world.statusCalls).toBe(2);

      await call('/assistant/link', { body: { mode: 'direct', harness: 'codex' } });
      await settle();
      world.offset += 31_000;
      world.statusCalls = 0;
      await listed();
      expect(world.statusCalls).toBe(0);
    });

    it('refuses an account nobody is signed in to, and keeps the session that works', async () => {
      await add('work');
      await greeted();
      world.signedOutStatus = cloneDir('work');

      const refused = await call('/assistant/account', { body: { account: 'work' } });
      await settle();

      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain('otea accounts sign-in work');
      expect(agent().closed).toBe(false);
      expect(await view()).toMatchObject({ chosen: 'default' });
    });

    it('keeps the session until the account the terminal chose is signed in', async () => {
      await add('work');
      await greeted();
      world.signedOutStatus = cloneDir('work');

      chooseAccount(env, machine, project, 'work');
      await host().tick();

      expect(world.agents).toHaveLength(1);
      expect(agent().closed).toBe(false);
      expect((await view()).waiting).toMatchObject({ for: 'sign-in' });

      world.signedOutStatus = undefined;
      world.offset += 31_000;
      await host().tick();
      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('removes one chosen while connected by hand, and puts the choice back', async () => {
      await add('work');
      await greeted();
      await choose('work');
      await call('/assistant/link', { body: { mode: 'manual' } });
      await letGo('work');

      const done = await call('/assistant/accounts/remove', { body: { name: 'work' } });

      expect(done.status, await done.clone().text()).toBe(200);
      expect(listAccounts(env)).toEqual([]);
      expect(accountChoiceHere(env, project)).toBeUndefined();
    });

    // Another project of this computer set to the account, with its data folder there or not.
    const shopChose = (there = true) => {
      const dataDir = join(dir, 'shop', '.otea');
      if (there) {
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(join(dataDir, 'otea.db'), '');
      }
      recordAccountChoice(
        machine,
        { identity: { id: 'shop-bbbbbb', name: 'Shop' }, dataDir },
        { account: listAccounts(env)[0]?.id ?? '', name: 'work' },
      );
    };
    const removeWork = () => call('/assistant/accounts/remove', { body: { name: 'work' } });

    it('refuses to remove an account another project chose, and names it', async () => {
      await add('work');
      await connect();
      shopChose();

      const refused = await removeWork();

      expect(refused.status).toBe(409);
      expect(await refused.text()).toContain('Shop');
      expect(listAccounts(env)).toHaveLength(1);
    });

    it('sends to the terminal where the data folder of a project that chose it is not seen', async () => {
      await add('work');
      await connect();
      shopChose(false);

      const refused = await removeWork();

      expect(refused.status).toBe(409);
      expect(await refused.text()).toMatch(/Shop.*cannot see.*otea accounts remove work/);
      expect(listAccounts(env)).toHaveLength(1);
    });

    it('counts no choice of a folder the project no longer uses', async () => {
      await add('work');
      await connect();
      shopChose();
      const moved = join(dir, 'moved');
      mkdirSync(join(moved, '.otea'), { recursive: true });
      writeFileSync(join(moved, '.otea', 'otea.db'), '');
      upsertLocalProject(machine, { id: 'shop-bbbbbb', root: moved }, clock());

      const done = await removeWork();

      expect(done.status, await done.clone().text()).toBe(200);
    });

    it('never cuts a turn that began while it asked who is signed in', async () => {
      await add('work');
      await greeted();
      let answered = () => {};
      world.statusGate = new Promise((done) => {
        answered = done;
      });
      chooseAccount(env, machine, project, 'work');
      const looking = host().tick();
      await until(() => expect(world.statusCalls).toBeGreaterThan(0));

      agent().input.onEvent({ type: 'own-turn' });
      answered();
      await looking;

      expect(agent().closed).toBe(false);
      expect(world.agents).toHaveLength(1);
    });

    it('stays where the person went back to while it asked who is signed in', async () => {
      await add('work');
      await greeted();
      let answered = () => {};
      world.statusGate = new Promise((done) => {
        answered = done;
      });
      chooseAccount(env, machine, project, 'work');
      const looking = host().tick();
      await until(() => expect(world.statusCalls).toBeGreaterThan(0));

      chooseAccount(env, machine, project, 'default');
      answered();
      await looking;

      expect(agent().closed).toBe(false);
      expect(world.agents).toHaveLength(1);
    });

    it('never refuses or holds back your own account for its sign-in', async () => {
      await add('work');
      await greeted();
      await choose('work');
      // A key in the project's own settings: the status does not see it.
      world.signedOutStatus = first;

      await choose('default');

      expect(world.agents).toHaveLength(3);
      expect(folderOf()).not.toBe(cloneDir('work'));
    });

    it('says tasks, not the sign-in, while a task still holds the change', async () => {
      await add('work');
      await greeted();
      world.signedOutStatus = cloneDir('work');
      chooseAccount(env, machine, project, 'work');
      await host().tick();
      expect(heldAccount(machine, project)).toMatchObject({ for: 'sign-in' });
      // A task began: ending it is still offered.
      world.helper = 1;
      await host().tick();
      expect(heldAccount(machine, project)).toMatchObject({ for: 'tasks' });

      // Signed in from the terminal, and no desk reads the list.
      world.signedOutStatus = undefined;
      world.helper = false;
      world.offset += 31_000;
      await host().tick();

      expect(folderOf()).toBe(cloneDir('work'));
    });

    it('says to the terminal that nothing waits once the person stays, also during a turn', async () => {
      await add('work');
      await greeted();
      await post('One');
      chooseAccount(env, machine, project, 'work');
      await host().tick();
      expect(heldAccount(machine, project)).toMatchObject({ for: 'turn' });

      chooseAccount(env, machine, project, 'default');
      await host().tick();

      expect(heldAccount(machine, project)?.for).toBeUndefined();
    });

    it('adds no account on macOS, and says why', async () => {
      world.platform = 'darwin';
      await restart();
      await greeted();

      const refused = await call('/assistant/accounts', { body: { name: 'work' } });

      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain('not tested on macOS yet');
      expect(await listed()).toMatchObject({ macos: true });
      expect(listAccounts(env)).toEqual([]);
    });

    it('runs the first account in the folder the accounts are clones of', async () => {
      const other = join(dir, 'other');
      mkdirSync(other, { recursive: true });
      write(other, 'light');
      await greeted();
      // The program that runs is in ~/.claude; the accounts are clones of another folder.
      world.helper = 1;
      await addAccount(env, dir, other, claude, 'work');
      await host().tick();

      const waiting = await listed();
      expect(waiting.running).toBeUndefined();
      expect(waiting.waiting).toMatchObject({ again: true });
      expect((await link()).account).toMatchObject({ name: 'default', again: true });
      expect((await link()).account).not.toHaveProperty('next');
      expect((await link()).account).not.toHaveProperty('running');
      expect(waiting.accounts[0]?.usage).toBeUndefined();

      world.helper = false;
      await host().tick();
      expect(world.agents).toHaveLength(2);
      expect(folderOf()).toBe(other);
      expect((await listed()).running).toBe('default');
    });

    it('keeps the address out of the log, the database and what a phone or an agent reads', async () => {
      const said: string[] = [];
      for (const how of ['log', 'warn', 'error'] as const)
        vi.spyOn(console, how).mockImplementation((...words) => void said.push(words.join(' ')));
      await add('work');
      await greeted();
      expect(JSON.stringify(await listed())).toContain('me@example.com');
      await choose('work');

      const stored = [project.db, machine]
        .flatMap((db) =>
          db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
            .map(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())),
        )
        .join();
      const read = await Promise.all(
        [
          '/assistant',
          '/assistant/account',
          '/conversation',
          '/pending',
          '/items',
          '/events',
        ].flatMap((path) => [call(path, { from: 'phone' }).then((response) => response.text())]),
      );
      const agents = [heldAccount(machine, project), pendingOf(project, clock)];

      expect([stored, ...read, JSON.stringify(agents), ...said].join()).not.toContain(
        'me@example.com',
      );
      vi.restoreAllMocks();
    });
  });
});
