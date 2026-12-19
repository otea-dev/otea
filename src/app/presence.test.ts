import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../core/item.ts';
import { findAgent, markMcpAsked } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import type { Context } from './context.ts';
import { createItem, listItems } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import {
  beatProcess,
  CLI_HARNESS,
  claimName,
  endListening,
  endProcess,
  endWaiter,
  endWaiting,
  hearAgent,
  listAgents,
  mcpLoaded,
  nameFor,
  noteCall,
  offerName,
  ownerGone,
  presenceSignature,
  quietVoices,
  seeAgent,
  startProcess,
  waitBeat,
} from './presence.ts';
import { declareProfile } from './profile.ts';
import { memoryContext } from './testing.ts';

const ana: Actor = { kind: 'human', name: 'ana' };
const claude: Actor = { kind: 'agent', name: 'claude' };

const T0 = '2026-01-01T00:00:00.000Z';
const T0_20S = '2026-01-01T00:00:20.000Z';
const T1 = '2026-01-01T00:01:00.000Z';
const T5 = '2026-01-01T00:05:00.000Z';
const T5_1S = '2026-01-01T00:05:01.000Z';
const T1_31S = '2026-01-01T00:01:31.000Z';
const T2 = '2026-01-01T00:02:00.000Z';
const T2_31S = '2026-01-01T00:02:31.000Z';
const T30 = '2026-01-01T00:30:00.000Z';

const at = (time: string) => () => time;

// Every process runs: the sessions these tests name (101, 202) stand for open MCP servers.
const running = () => true;

// A process id that runs (this test's own) under which no Otea process beats, as one the system
// gave to an unrelated process once the Otea process that had it ended.
const reused = process.pid;

const CLAUDE_CODE = { name: 'claude-code', version: '2.1.0' };

describe('agent presence', () => {
  let ctx: Context;

  beforeEach(() => {
    ctx = memoryContext();
  });

  afterEach(() => ctx.db.close());

  describe('seeAgent', () => {
    it('records the harness an MCP client names and when the agent was seen', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));

      expect(findAgent(ctx.db, 'claude')).toEqual({
        name: 'claude',
        harness: 'claude-code',
        harnessVersion: '2.1.0',
        lastSeen: T0,
        connectedAt: T0,
        // Heard through the MCP server: its harness loaded Otea's server.
        mcpAt: T0,
        mcpAskedAt: null,
        folder: null,
        // A sighting that is no command it ran is no act (P1-R3-8).
        actedAt: null,
        boundAt: null,
      });
    });

    it('writes nothing when seen again within half a minute with the same harness', () => {
      const sighting = { agent: 'claude', channel: 'mcp' as const, harness: CLAUDE_CODE };
      expect(seeAgent(ctx.db, sighting, at(T0))).toBe(true);

      expect(seeAgent(ctx.db, sighting, at(T0_20S))).toBe(false);
      expect(findAgent(ctx.db, 'claude')?.lastSeen).toBe(T0);
    });

    it('writes at once when the harness changes', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      const codex = { name: 'codex', version: '1.0.0' };

      expect(
        seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: codex }, at(T0_20S)),
      ).toBe(true);
      expect(findAgent(ctx.db, 'claude')).toMatchObject({ harness: 'codex', lastSeen: T0_20S });
    });

    it('names the cli as the harness of an agent only seen at the command line', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', harness: CLI_HARNESS }, at(T0));

      expect(findAgent(ctx.db, 'claude')).toMatchObject({ harness: 'cli', harnessVersion: null });
    });

    it('keeps the MCP client of an agent that also runs the cli', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', harness: CLI_HARNESS }, at(T1));

      expect(findAgent(ctx.db, 'claude')).toMatchObject({ harness: 'claude-code', lastSeen: T1 });
    });

    it('lets an MCP client replace the cli', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', harness: CLI_HARNESS }, at(T0));
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T1));

      expect(findAgent(ctx.db, 'claude')?.harness).toBe('claude-code');
    });

    it('keeps the known harness when an MCP client names none', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp' }, at(T1));

      expect(findAgent(ctx.db, 'claude')).toMatchObject({ harness: 'claude-code', lastSeen: T1 });
    });
  });

  describe('listAgents', () => {
    beforeEach(() => {
      addCollection(ctx, { name: 'tasks' });
      const task = { collection: 'tasks', fields: { description: 'Details' }, actor: ana };
      createItem(ctx, { ...task, title: 'First' }, at(T0));
      createItem(ctx, { ...task, title: 'Second' }, at(T0));
    });

    it('lists no one before an agent is seen, and never the human', () => {
      expect(listAgents(ctx.db, at(T0))).toEqual([]);
    });

    // A command-line agent at work between its commands: connected, so the desk never says nobody
    // is there while it delivers (P1-11), but never listening; gone once it stops acting.
    it('counts an agent that acted lately as connected, never as listening', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T0));

      expect(listAgents(ctx.db, at(T0))[0]).toMatchObject({ live: true, listening: false });
      // P1-11: ended subagents stayed connected for minutes; a call counts for 90 seconds.
      expect(listAgents(ctx.db, at(T1_31S))[0]).toMatchObject({ live: false, listening: false });
    });

    // P2S-R2-7, P8-R2-7, P3C-R2-11: after its session was killed (or the computer restarted), an
    // agent stayed «escuchando» for minutes, and «trabajando» until its lease ran out.
    describe('a listener whose process is gone', () => {
      const alive = (pids: number[]) => (pid: number) => pids.includes(pid);

      it('stops counting a wait killed with its session at once', () => {
        waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: 500 }, at(T0)).run();

        expect(listAgents(ctx.db, at(T0_20S), alive([500]))[0]).toMatchObject({
          live: true,
          listening: true,
          waiting: true,
        });
        expect(listAgents(ctx.db, at(T0_20S), alive([]))[0]).toMatchObject({
          live: false,
          listening: false,
          waiting: false,
        });
      });

      it('counts an agent whose session ended as gone, though it still holds a lease', () => {
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
        claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));

        expect(listAgents(ctx.db, at(T1), alive([101]))[0]).toMatchObject({ live: true });
        expect(listAgents(ctx.db, at(T1), alive([]))[0]).toMatchObject({
          live: false,
          listening: false,
          holding: ['TASKS-1'],
        });
      });

      it('keeps an agent that acted after its listener ended', () => {
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
        seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T1));

        expect(listAgents(ctx.db, at(T1), alive([]))[0]).toMatchObject({
          live: true,
          listening: false,
        });
      });

      it('leaves nothing to watch once a wait ends on its own', () => {
        waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: 500 }, at(T0)).run();
        endWaiter(ctx.db, 'claude', 500);

        expect(listAgents(ctx.db, at(T0_20S), alive([]))[0]).toMatchObject({ live: true });
      });

      it('says its session ended once every listener it was heard through is gone', () => {
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
        seeAgent(ctx.db, { agent: 'cli', channel: 'cli', call: true }, at(T0));

        const agents = (pids: number[]) => listAgents(ctx.db, at(T0_20S), alive(pids));
        expect(agents([101]).find((a) => a.name === 'claude')?.sessionEnded).toBe(false);
        expect(agents([]).find((a) => a.name === 'claude')?.sessionEnded).toBe(true);
        // Heard through none: nothing tells.
        expect(agents([]).find((a) => a.name === 'cli')?.sessionEnded).toBe(false);
      });
    });

    // P7-R3-10: after /exit the desk said «1 trabajando» for 15 minutes, the lease's lifetime: a
    // command-line agent whose last wait had found its work is heard through no listener, and its
    // lease alone kept it connected. P7-R2-9: between two items it holds nothing, and «Nadie está
    // escuchando» flapped red though it called Otea moments before.
    describe('an agent connected only while its session is heard', () => {
      it('notes when it last ran a command, never a listener beat', () => {
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
        expect(listAgents(ctx.db, at(T0), running)[0]?.actedAt).toBeNull();

        seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T1));
        expect(listAgents(ctx.db, at(T1), running)[0]?.actedAt).toBe(T1);
      });

      it('no longer counts a holder connected once it was not heard for a listening window', () => {
        seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
        claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));

        expect(listAgents(ctx.db, at(T2))[0]).toMatchObject({ live: true, holding: ['TASKS-1'] });
        expect(listAgents(ctx.db, at(T5))[0]).toMatchObject({
          live: false,
          holding: ['TASKS-1'],
          sessionEnded: false,
        });
      });

      it('no longer counts a holder connected once its last wait found its work and it went quiet', () => {
        claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));
        waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: 500 }, at(T0)).run();
        endWaiter(ctx.db, 'claude', 500);

        expect(listAgents(ctx.db, at(T5), () => false)[0]).toMatchObject({ live: false });
      });

      it('keeps a holder connected while a listener of it is heard, however long since its call', () => {
        seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
        claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T5));

        expect(listAgents(ctx.db, at(T5_1S), running)[0]).toMatchObject({
          live: true,
          actedAt: T0,
        });
      });

      it('counts an agent that called Otea within the listening window as connected, holding nothing', () => {
        waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: 500 }, at(T0)).run();
        endWaiter(ctx.db, 'claude', 500);
        seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T2));

        // Its wait's beat is long past, its last call 100 seconds ago.
        const later = listAgents(ctx.db, at('2026-01-01T00:03:40.000Z'), () => false)[0];
        expect(later).toMatchObject({ live: true, listening: false });
        expect(listAgents(ctx.db, at('2026-01-01T00:04:31.000Z'), () => false)[0]).toMatchObject({
          live: false,
        });
      });
    });

    it('stops counting an agent listening once its listener ends, unless another heard it since', () => {
      const heard = hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
      endListening(ctx.db, 'claude', heard);
      expect(listAgents(ctx.db, at(T0_20S), running)[0]).toMatchObject({ listening: false });

      const first = hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
      hearAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T0_20S));
      endListening(ctx.db, 'claude', first);
      expect(listAgents(ctx.db, at(T0_20S), running)[0]).toMatchObject({ listening: true });
    });

    it('counts an agent live while it listens: an open MCP server or a wait hears it', () => {
      hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));

      expect(listAgents(ctx.db, at(T2))).toEqual([
        {
          name: 'claude',
          harness: 'claude-code',
          harnessVersion: '2.1.0',
          connectedAt: T0,
          holding: [],
          lastSeen: T0,
          live: true,
          status: 'connected',
          quietSince: null,
          listening: true,
          waiting: false,
          attending: false,
          waitsOn: null,
          waitsItem: null,
          waitsForPerson: false,
          role: null,
          profile: null,
          profileConfirmed: false,
          profileChangedAt: null,
          mcpAt: T0,
          mcpMissing: false,
          mcp: null,
          folder: null,
          actedAt: null,
          boundAt: null,
          heardAt: T0,
          sessionEnded: false,
          ended: false,
          there: false,
        },
      ]);
      expect(listAgents(ctx.db, at(T2_31S))[0]).toMatchObject({ live: false, listening: false });
    });

    // otea connect --as notes it asked for MCP: until it is heard through the server, the desk warns.
    it('flags an agent that asked for MCP and was never heard through it', () => {
      markMcpAsked(ctx.db, 'claude', T0);
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T2));
      expect(listAgents(ctx.db, at(T2))[0]).toMatchObject({ mcpAt: null, mcpMissing: true });

      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T5));
      expect(listAgents(ctx.db, at(T5))[0]).toMatchObject({ mcpAt: T5, mcpMissing: false });
    });

    // P2S-R2-6, P4-R2-3: «MCP sin conectar» was tied to the name that ran connect, so a session
    // that took another name stopped warning though its harness still had not loaded the server.
    describe('MCP by harness', () => {
      const as = (agent: string, harness: string) =>
        declareProfile(
          ctx.db,
          { agent, channel: 'cli', given: harness, model: 'claude-haiku-4-5', effort: 'high' },
          at(T0),
        );
      const mcp = (name: string) => listAgents(ctx.db, at(T2)).find((a) => a.name === name)?.mcp;

      it('warns for every agent of the harness that asked for MCP and never loaded it', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        as('espiga-2', 'Claude Code');
        seeAgent(ctx.db, { agent: 'espiga-2', channel: 'cli', harness: CLI_HARNESS }, at(T1));
        as('oc', 'opencode');
        seeAgent(ctx.db, { agent: 'oc', channel: 'cli', harness: CLI_HARNESS }, at(T1));

        expect(mcp('espiga-2')).toBe('missing');
        expect(listAgents(ctx.db, at(T2)).find((a) => a.name === 'espiga-2')?.mcpMissing).toBe(
          true,
        );
        expect(mcp('oc')).toBeNull();
      });

      // P6-R2-10, P4-R2-10: the harness loaded the server, the agent uses the command line.
      it('says MCP is unused, not missing, while a server the harness loaded runs', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        mcpLoaded(ctx.db, { name: 'claude-code', version: '2.1.0' }, at(T1), 101);

        const alive = (pid: number) => pid === 101;
        const agents = listAgents(ctx.db, at(T2), alive);
        expect(agents.find((a) => a.name === 'espiga')?.mcp).toBe('unused');
        expect(agents[0]?.mcpMissing).toBe(false);
      });

      // P4-R3-7: a session with no MCP at all read «conectado por CLI, MCP sin usar», because an
      // earlier session of that harness had loaded the server.
      it('says MCP is missing once the server the harness loaded has ended', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        mcpLoaded(ctx.db, { name: 'claude-code', version: '2.1.0' }, at(T1), 101);
        hearAgent(
          ctx.db,
          { agent: 'espiga', channel: 'mcp', harness: CLAUDE_CODE, session: 101 },
          at(T1),
        );
        as('espiga-2', 'claude-code');
        seeAgent(ctx.db, { agent: 'espiga-2', channel: 'cli', harness: CLI_HARNESS }, at(T2));

        const gone = listAgents(ctx.db, at(T2), () => false);
        expect(gone.find((a) => a.name === 'espiga-2')?.mcp).toBe('missing');
        const running = listAgents(ctx.db, at(T2), (pid) => pid === 101);
        expect(running.find((a) => a.name === 'espiga-2')?.mcp).toBe('unused');
      });

      it('says nothing once the agent is heard through the server', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        hearAgent(ctx.db, { agent: 'espiga', channel: 'mcp', harness: CLAUDE_CODE }, at(T1));

        expect(mcp('espiga')).toBeNull();
      });

      // P3C-R3-12: the load was noted with the MCP server's process id; once the session exited,
      // Windows gave that id to an unrelated process, and the desk kept «MCP sin usar».
      it('says MCP is missing once the server stopped beating, though its process id runs again', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        mcpLoaded(ctx.db, CLAUDE_CODE, at(T0), reused);

        expect(listAgents(ctx.db, at(T1))[0]?.mcp).toBe('unused');
        expect(listAgents(ctx.db, at(T5))[0]?.mcp).toBe('missing');
        beatProcess(ctx.db, reused, at(T5));
        expect(listAgents(ctx.db, at(T5_1S))[0]?.mcp).toBe('unused');
      });

      it('says MCP is missing at once when the server ended, though its process id runs again', () => {
        as('espiga', 'claude-code');
        markMcpAsked(ctx.db, 'espiga', T0);
        mcpLoaded(ctx.db, CLAUDE_CODE, at(T0), reused);
        endProcess(ctx.db, reused);

        expect(listAgents(ctx.db, at(T0_20S))[0]?.mcp).toBe('missing');
      });
    });

    // P3C-R3-12: the same process-id check backed listeners. This test's own process stands for
    // the unrelated one the system gave the ended listener's id to: it runs, but beats for no one.
    describe('a listener whose process id the system gave to another process', () => {
      it('counts an agent whose server stopped beating as gone, though it holds a lease', () => {
        hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: reused }, at(T0));
        claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));

        expect(listAgents(ctx.db, at(T1))[0]).toMatchObject({ live: true, listening: true });
        expect(listAgents(ctx.db, at(T5))[0]).toMatchObject({
          live: false,
          holding: ['TASKS-1'],
        });
      });

      it('counts an agent whose wait was killed as gone, though it holds a lease', () => {
        claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));
        waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: reused }, at(T0)).run();

        expect(listAgents(ctx.db, at(T1))[0]).toMatchObject({ live: true, waiting: true });
        expect(listAgents(ctx.db, at(T5))[0]).toMatchObject({
          live: false,
          holding: ['TASKS-1'],
        });
      });
    });

    it('hears an agent on every beat of its wait', () => {
      const beat = waitBeat(ctx.db, { agent: 'claude', channel: 'cli' }, at(T5));
      expect(beat.everyMs).toBeLessThanOrEqual(60_000);

      beat.run();

      expect(listAgents(ctx.db, at(T5_1S))[0]).toMatchObject({
        live: true,
        listening: true,
        waiting: true,
      });
    });

    it('counts only a wait as waiting: an open MCP server listens, its idle agent hears nothing', () => {
      hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T5));
      expect(listAgents(ctx.db, at(T5_1S), running)[0]).toMatchObject({
        listening: true,
        waiting: false,
      });

      const beat = waitBeat(ctx.db, { agent: 'claude', channel: 'mcp' }, at(T5));
      const heard = beat.run();
      expect(listAgents(ctx.db, at(T5_1S), running)[0]).toMatchObject({ waiting: true });

      endWaiting(ctx.db, 'claude', heard);
      expect(listAgents(ctx.db, at(T5_1S), running)[0]).toMatchObject({
        listening: true,
        waiting: false,
      });
    });

    it('keeps the leases of a waiting agent alive on every beat: it waits on, it did not go quiet', () => {
      claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));
      claimItem(ctx, { id: 'TASKS-2', actor: claude, ttlMs: 60 * 60_000 }, at(T0));

      waitBeat(ctx.db, { agent: 'claude', channel: 'cli' }, at(T5)).run();

      const leases = listItems(ctx, {}, at(T5)).map(({ id, lease }) => [id, lease?.expiresAt]);
      expect(leases).toEqual([
        ['TASKS-1', '2026-01-01T00:20:00.000Z'],
        ['TASKS-2', '2026-01-01T01:00:00.000Z'],
      ]);
    });

    it('stops counting a wait as waiting a listening window after its last beat', () => {
      waitBeat(ctx.db, { agent: 'claude', channel: 'cli' }, at(T0)).run();

      expect(listAgents(ctx.db, at(T2_31S))[0]).toMatchObject({ waiting: false });
    });

    // P7-R3-10: the lease alone no longer keeps it connected, as it did for the lease's lifetime.
    it('lists the items an agent holds a live lease on, though it went quiet on them', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      claimItem(ctx, { id: 'TASKS-2', actor: claude, ttlMs: 60 * 60_000 }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));

      expect(listAgents(ctx.db, at(T30))).toEqual([
        expect.objectContaining({
          name: 'claude',
          harness: 'claude-code',
          holding: ['TASKS-1', 'TASKS-2'],
          lastSeen: T0,
          live: false,
        }),
      ]);
    });

    it('drops expired and released leases from what an agent holds', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp' }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));
      claimItem(ctx, { id: 'TASKS-2', actor: claude, ttlMs: 60 * 60_000 }, at(T0));
      releaseItem(ctx, { id: 'TASKS-2', actor: claude }, at(T0));

      expect(listAgents(ctx.db, at(T30))[0]).toMatchObject({ holding: [], live: false });
    });

    it('sorts live agents first, then the most recently seen', () => {
      seeAgent(ctx.db, { agent: 'old', channel: 'cli' }, at(T0));
      seeAgent(ctx.db, { agent: 'holder', channel: 'cli' }, at(T0));
      const holder: Actor = { kind: 'agent', name: 'holder' };
      claimItem(ctx, { id: 'TASKS-1', actor: holder, ttlMs: 60 * 60_000 }, at(T0));
      // At work on it: it called a minute ago (a lease alone keeps no agent connected, P7-R3-10).
      seeAgent(
        ctx.db,
        { agent: 'holder', channel: 'cli', call: true },
        at('2026-01-01T00:29:00.000Z'),
      );
      hearAgent(ctx.db, { agent: 'recent', channel: 'cli' }, at(T30));
      seeAgent(ctx.db, { agent: 'gone', channel: 'cli' }, at(T1));

      const names = listAgents(ctx.db, at(T30)).map(({ name, live }) => [name, live]);

      expect(names).toEqual([
        ['recent', true],
        ['holder', true],
        ['gone', false],
        ['old', false],
      ]);
    });
  });

  describe('connection and profile', () => {
    it('keeps when the agent connected while it stays, and starts again after it was away', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T0));
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T1));
      expect(findAgent(ctx.db, 'claude')?.connectedAt).toBe(T0);

      seeAgent(ctx.db, { agent: 'claude', channel: 'cli' }, at(T30));
      expect(findAgent(ctx.db, 'claude')?.connectedAt).toBe(T30);
    });

    it('starts a new connection with a new MCP session', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      seeAgent(
        ctx.db,
        { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE, newSession: true },
        at(T0_20S),
      );
      expect(findAgent(ctx.db, 'claude')?.connectedAt).toBe(T0_20S);
    });

    it('lists the profile the agent declared, whether it is confirmed, and when it last changed', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      const mcp = { agent: 'claude', channel: 'mcp' as const, harness: CLAUDE_CODE };
      declareProfile(ctx.db, { ...mcp, model: 'claude-opus-5-5', effort: 'high' }, at(T0));
      expect(listAgents(ctx.db, at(T1))[0]).toMatchObject({
        profile: {
          harness: 'claude-code',
          model: 'claude-opus-5-5',
          effort: 'high',
          family: 'opus',
        },
        profileConfirmed: true,
        profileChangedAt: null,
      });

      declareProfile(ctx.db, { ...mcp, model: 'claude-sonnet-5', effort: 'medium' }, at(T1));
      expect(listAgents(ctx.db, at(T1))[0]).toMatchObject({
        profile: { model: 'claude-sonnet-5', effort: 'medium' },
        profileChangedAt: T1,
      });
    });

    it('tells the stream when a profile is declared', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp', harness: CLAUDE_CODE }, at(T0));
      const before = presenceSignature(ctx.db, at(T0));
      const mcp = { agent: 'claude', channel: 'mcp' as const, harness: CLAUDE_CODE };
      declareProfile(ctx.db, { ...mcp, model: 'claude-opus-5-5', effort: 'high' }, at(T0));

      expect(presenceSignature(ctx.db, at(T0))).not.toBe(before);
    });
  });

  describe('claimName', () => {
    const mcp = { agent: 'claude', channel: 'mcp' as const, harness: CLAUDE_CODE };
    const alive = (pids: number[]) => (pid: number) => pids.includes(pid);

    it('refuses a name another open MCP session works under, telling how to take another', () => {
      hearAgent(ctx.db, { ...mcp, session: 101 }, at(T0));

      expect(() => claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1))).toThrow(
        'Another session works as claude right now: give this one its own name, passing as "claude-2" on every call (no other agent or session has that name), and declare its profile under it',
      );
      expect(() => claimName(ctx.db, 'claude', 101, alive([101, 202]), at(T1))).not.toThrow();
    });

    // P6-R2-1, P8-R2-4: two sessions refused one name must not both move to the same "-2".
    it('names a free name: never a known agent, nor one just handed to another session', () => {
      hearAgent(ctx.db, { ...mcp, session: 101 }, at(T0));
      seeAgent(ctx.db, { agent: 'claude-2', channel: 'cli', harness: CLI_HARNESS }, at(T0));

      expect(() => claimName(ctx.db, 'claude', 202, alive([101, 202, 303]), at(T1))).toThrow(
        'passing as "claude-3"',
      );
      expect(() => claimName(ctx.db, 'claude', 303, alive([101, 202, 303]), at(T1))).toThrow(
        'passing as "claude-4"',
      );
      // The same session refused again is told the same name.
      expect(() => claimName(ctx.db, 'claude', 202, alive([101, 202, 303]), at(T1))).toThrow(
        'passing as "claude-3"',
      );
    });

    it('takes the name once that session closed or went quiet', () => {
      hearAgent(ctx.db, { ...mcp, session: 101 }, at(T0));

      expect(() => claimName(ctx.db, 'claude', 202, alive([202]), at(T1))).not.toThrow();
      expect(() => claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T5))).not.toThrow();
    });

    it('gives the name to a new server the same harness started, and refuses the old one then', () => {
      hearAgent(ctx.db, { ...mcp, session: 101, launcher: 9 }, at(T0));

      expect(() =>
        claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 9, true),
      ).not.toThrow();
      hearAgent(ctx.db, { ...mcp, session: 202, launcher: 9 }, at(T1));
      expect(() => claimName(ctx.db, 'claude', 101, alive([101, 202]), at(T1), 9, false)).toThrow(
        'Another session works as claude right now',
      );
    });

    it('never gives the name to a new server another harness started', () => {
      hearAgent(ctx.db, { ...mcp, session: 101, launcher: 9 }, at(T0));

      expect(() => claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 10, true)).toThrow(
        'Another session works as claude right now',
      );
    });

    // P8-R3-1: a harness that starts its server through a shell of its own (OpenCode's `cmd /c`)
    // gives each server another parent, and reloading its config leaves the old server running.
    describe('a new server of the same harness, under another launcher', () => {
      const OPENCODE = { name: 'opencode', version: '2.3.2' };
      const T0_40S = '2026-01-01T00:00:40.000Z';

      beforeEach(() => {
        startProcess(ctx.db, 101, at(T0));
        hearAgent(ctx.db, { ...mcp, harness: OPENCODE, session: 101, launcher: 9 }, at(T0));
        noteCall(ctx.db, 101, at(T0));
        startProcess(ctx.db, 202, at(T0_20S));
      });

      it('takes the name once the old server served no call since the new one started', () => {
        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 10, true, 'opencode'),
        ).not.toThrow();
        hearAgent(ctx.db, { ...mcp, harness: OPENCODE, session: 202, launcher: 10 }, at(T1));
        expect(() =>
          claimName(ctx.db, 'claude', 101, alive([101, 202]), at(T1), 9, false, 'opencode'),
        ).toThrow('Another session works as claude right now');
      });

      it('refuses it while the old server served a call since the new one started', () => {
        noteCall(ctx.db, 101, at(T0_40S));

        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 10, true, 'opencode'),
        ).toThrow('Another session works as claude right now');
      });

      it('refuses it while the old server holds a call open, such as a wait', () => {
        startProcess(ctx.db, 303, at(T0));
        hearAgent(ctx.db, { ...mcp, harness: OPENCODE, session: 303, launcher: 9 }, at(T0));
        noteCall(ctx.db, 303, at(T0), 1);

        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([202, 303]), at(T1), 10, true, 'opencode'),
        ).toThrow('Another session works as claude right now');
        noteCall(ctx.db, 303, at(T0_20S), -1);
        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([202, 303]), at(T1), 10, true, 'opencode'),
        ).toThrow('Another session works as claude right now');
      });

      it('refuses it to a server of another harness, or on a call that is not its first', () => {
        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 10, true, 'claude-code'),
        ).toThrow('Another session works as claude right now');
        expect(() =>
          claimName(ctx.db, 'claude', 202, alive([101, 202]), at(T1), 10, false, 'opencode'),
        ).toThrow('Another session works as claude right now');
      });
    });

    // P3C-R3-12: the session that ended left its server's process id, now another process's.
    it('takes the name once that session ended, though its process id runs again', () => {
      hearAgent(ctx.db, { ...mcp, session: reused }, at(T0));
      endProcess(ctx.db, reused);

      expect(() => claimName(ctx.db, 'claude', 202, undefined, at(T0_20S))).not.toThrow();
    });

    it('leaves a name a command-line wait listens under to the MCP session too', () => {
      hearAgent(ctx.db, { agent: 'claude', channel: 'cli', harness: CLI_HARNESS }, at(T0));

      expect(() => claimName(ctx.db, 'claude', 202, alive([202]), at(T1))).not.toThrow();
    });
  });

  // One status per agent for every surface: after a handoff the agent was still «trabajando» for the
  // listening window, and one working a long step over the command line read as nobody connected.
  describe('status', () => {
    beforeEach(() => {
      addCollection(ctx, { name: 'tasks' });
      const task = { collection: 'tasks', fields: { description: 'Details' }, actor: ana };
      createItem(ctx, { ...task, title: 'First' }, at(T0));
    });

    it('is working while it holds an item', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));

      expect(listAgents(ctx.db, at(T0_20S), running)[0]?.status).toBe('working');
    });

    it('is no longer working once it handed its work off, though it called Otea a moment ago', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));
      releaseItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0_20S));
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0_20S));

      expect(listAgents(ctx.db, at(T1), running)[0]?.status).toBe('connected');
    });

    it('is listening while it waits, and a call that takes no item does not make it work', () => {
      waitBeat(ctx.db, { agent: 'claude', channel: 'cli', waiter: 500 }, at(T0)).run();
      expect(listAgents(ctx.db, at(T0_20S), running)[0]?.status).toBe('listening');

      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T2));
      expect(listAgents(ctx.db, at(T2), running)[0]?.status).toBe('listening');
    });

    // F2 (field study 3): «sin señal» in red while a worker ran slow commands, and it delivered.
    // A live lease is the promise of work; a step with no otea call is still work for a while.
    it('is still working on a long step with no call, while its lease lives and it was heard lately', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));

      expect(listAgents(ctx.db, at(T5))[0]).toMatchObject({ live: false, status: 'working' });
    });

    it('is silent, not away, once a long while passes with no sign of it, nothing says ended', () => {
      seeAgent(ctx.db, { agent: 'claude', channel: 'cli', call: true }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude, ttlMs: 60 * 60_000 }, at(T0));

      expect(listAgents(ctx.db, at(T30))[0]).toMatchObject({ live: false, status: 'silent' });
    });

    it('is away once its session ended, whatever it still holds', () => {
      hearAgent(ctx.db, { agent: 'claude', channel: 'mcp', session: 101 }, at(T0));
      claimItem(ctx, { id: 'TASKS-1', actor: claude }, at(T0));

      expect(listAgents(ctx.db, at(T1), () => false)[0]?.status).toBe('away');
    });
  });

  // After a mid-session rename the old name stayed connected: the server beat it for as long as the
  // session was open, as «the agent this session is». A rename is told by the agent (whoami or
  // profile under the new name, `named`), never guessed from how the names look.
  describe('a rename mid-session', () => {
    it.each([
      ['a name that is no subagent of it', 'claude-orquestador'],
      ['a number after it', 'claude-2'],
      ['an unrelated name', 'mender'],
    ])('lets the old name go quiet once the agent took %s, and keeps the new one', (_, next) => {
      const calls = new Map([
        ['claude', 0],
        [next, 100_000],
      ]);
      expect(quietVoices(calls, 'claude', 170_000, new Set([next]))).toEqual(['claude']);
    });

    // Each case has the old name idle past the window and a signalled name quiet too: only the
    // order of their last calls says whether the signalled one replaced it. A rule that looks at
    // the signal alone, or at idleness alone, drops `claude` in every one of them.
    it.each([
      ['called before it', 50_000],
      ['called at the very moment of its last call', 100_000],
    ])('keeps the session own name while the new one %s', (_, newAt) => {
      const calls = new Map([
        ['claude', 100_000],
        ['claude-2', newAt],
      ]);
      const quiet = quietVoices(calls, 'claude', 400_000, new Set(['claude-2']));
      expect(quiet).not.toContain('claude');
      expect(quiet).toEqual(['claude-2']);
    });

    // Guide rule 2: every subagent declares its profile under its own name, so a dispatch fills the
    // server with names. None of them is a rename (only whoami says so, and the server tells
    // `named` of nothing else): the lead that dispatched stays the session however long it idles.
    it('keeps the lead while its subagents work and it idles past the listening window', () => {
      const calls = new Map([
        ['lead', 0],
        ['lead-scout', 300_000],
        ['explorer', 310_000],
      ]);
      expect(quietVoices(calls, 'lead', 400_000, new Set())).toEqual([]);
      expect(quietVoices(calls, 'lead', 1_000_000, new Set())).toEqual(['lead-scout', 'explorer']);
    });

    it('keeps the old name for a window while it may still call', () => {
      const calls = new Map([
        ['claude', 100_000],
        ['claude-2', 120_000],
      ]);
      expect(quietVoices(calls, 'claude', 170_000, new Set(['claude-2']))).toEqual([]);
    });

    // Guessing from names broke these: a subagent called through the same server, which never told
    // the server a rename, must not move «the agent this session is».
    it('never moves the session from a subagent that kept the old prefix', () => {
      const calls = new Map([
        ['claude', 0],
        ['claude-scout', 100_000],
      ]);
      expect(quietVoices(calls, 'claude', 170_000)).toEqual([]);
      expect(quietVoices(calls, 'claude', 1_000_000)).toEqual(['claude-scout']);
    });

    it('never moves the session from a subagent with no prefix, however its calls alternate', () => {
      const calls = new Map([
        ['claude', 0],
        ['explorer', 100_000],
      ]);
      expect(quietVoices(calls, 'claude', 170_000)).toEqual([]);
      calls.set('claude', 160_000);
      calls.set('explorer', 165_000);
      expect(quietVoices(calls, 'claude', 400_000)).toEqual(['explorer']);
    });
  });

  // P1-11: an MCP server heard every agent that ever called through it on each beat, so its
  // ended subagents stayed «conectado · ahora mismo» while the session was open.
  describe('quietVoices', () => {
    const calls = new Map([
      ['lead', 0],
      ['lead-scout', 100_000],
      ['lead-fixer', 10_000],
    ]);

    it('names the subagents that have not called within the listening window', () => {
      expect(quietVoices(calls, 'lead', 170_000)).toEqual(['lead-fixer']);
    });

    it('never names the agent the session is', () => {
      expect(quietVoices(calls, 'lead', 1_000_000)).toEqual(['lead-scout', 'lead-fixer']);
    });
  });

  describe('ownerGone', () => {
    const alive = (pids: number[]) => (pid: number) => pids.includes(pid);

    it.each<[string, number, number, number[], number[] | undefined, boolean]>([
      [
        'holds while the process that started the wait still runs',
        500,
        500,
        [500],
        undefined,
        false,
      ],
      ['is gone once that process ended', 500, 500, [], undefined, true],
      ['is gone once the wait was handed to another parent', 500, 1, [500], undefined, true],
      [
        'is gone once any process of the chain that started it ended, though its parent runs',
        500,
        500,
        [500, 600],
        [500, 600, 700],
        true,
      ],
      ['holds while its whole chain runs', 500, 500, [500, 600, 700], [500, 600, 700], false],
      ['never calls a wait started with parent 1 orphaned', 1, 1, [], undefined, false],
      ['never calls a wait started with parent 0 orphaned', 0, 0, [], undefined, false],
    ])('%s', (_, pid, parent, pids, chain, gone) => {
      expect(ownerGone(pid, parent, alive(pids), chain)).toBe(gone);
    });
  });

  describe('presenceSignature', () => {
    it('changes when an agent is seen anew, and not as time alone passes', () => {
      const before = presenceSignature(ctx.db, at(T0));
      seeAgent(ctx.db, { agent: 'claude', channel: 'mcp' }, at(T0));
      const after = presenceSignature(ctx.db, at(T0));

      expect(after).not.toBe(before);
      expect(presenceSignature(ctx.db, at(T30))).toBe(after);
    });
  });

  // otea whoami: a harness that keeps one MCP server for its new sessions asks through the server
  // its agent was heard by; a server whose harness was killed is no session.
  describe('nameFor', () => {
    const FOLDER = 'D:/work/shorty';
    const heardThrough = (session: number) =>
      hearAgent(
        ctx.db,
        { agent: 'bigp', channel: 'mcp', harness: { name: 'opencode' }, session, folder: FOLDER },
        at(T0),
      );

    it('never gives a name another open session listens under', () => {
      heardThrough(101);
      expect(
        nameFor(ctx.db, { folder: FOLDER, harness: 'opencode' }, at(T0), () => true).name,
      ).toBeNull();
    });

    // P8-R2-5, P4-R2-3: a restart within minutes was told the name was taken, or that it acted
    // moments ago, and took a new one.
    it('gives back the name of a session whose wait was killed, saying nothing of moments ago', () => {
      waitBeat(ctx.db, { agent: 'oc', channel: 'cli', waiter: 500, folder: FOLDER }, at(T0)).run();

      const advice = nameFor(
        ctx.db,
        { folder: FOLDER, harness: 'opencode' },
        at(T0_20S),
        () => false,
      );
      expect(advice).toMatchObject({ name: 'oc', lately: false });
    });

    it('gives it to the server it was heard through, and when that server is gone', () => {
      heardThrough(101);
      const ask = (session: number | undefined, alive: boolean) =>
        nameFor(ctx.db, { folder: FOLDER, harness: 'opencode', session }, at(T0), () => alive).name;
      expect(ask(101, true)).toBe('bigp');
      expect(ask(202, false)).toBe('bigp');
    });
  });

  // P6-R2-1: two sessions started together both asked otea whoami, both were told the one name,
  // and both worked under it. whoami hands a name to one session at a time.
  describe('offerName', () => {
    const FOLDER = 'D:/work/shorty';
    beforeEach(() => {
      seeAgent(
        ctx.db,
        { agent: 'ana', channel: 'cli', harness: CLI_HARNESS, folder: FOLDER },
        at('2025-12-31T23:00:00.000Z'),
      );
    });
    const ask = (time: string, session?: number) =>
      offerName(ctx.db, { folder: FOLDER, harness: 'claude-code', session }, at(time), () => true);

    it('hands sessions asking at once distinct names', () => {
      expect(ask(T0)).toMatchObject({ name: 'ana', suggested: null });
      expect(ask(T0_20S)).toMatchObject({ name: null, suggested: 'ana-2' });
      expect(ask(T1)).toMatchObject({ name: null, suggested: 'ana-3' });
    });

    it('tells an MCP session that asks again the name it was handed', () => {
      expect(ask(T0, 101).name).toBe('ana');
      expect(ask(T0_20S, 101).name).toBe('ana');
      expect(ask(T1, 202)).toMatchObject({ name: null, suggested: 'ana-2' });
      expect(ask(T2, 202)).toMatchObject({ name: null, suggested: 'ana-2' });
    });

    it('hands the name out again once no session took it for a while', () => {
      expect(ask(T0).name).toBe('ana');
      expect(ask(T5_1S).name).toBe('ana');
    });

    it('counts a name handed out as taken for other sessions', () => {
      ask(T0);
      expect(ask(T0_20S).working).toContain('ana');
    });

    // P3C-R3-12: the MCP server the name was handed to ended, and its process id is another's now.
    it('hands the name out again once the server it was handed to ended, though its id runs again', () => {
      const asking = (session: number, time: string) =>
        offerName(ctx.db, { folder: FOLDER, harness: 'claude-code', session }, at(time));
      expect(asking(reused, T0).name).toBe('ana');
      endProcess(ctx.db, reused);

      expect(asking(202, T0_20S).name).toBe('ana');
    });

    // P4-R3-2: a session that took the name, worked and ended with /exit (its MCP server and its
    // wait gone, a lease still held) left the name «taken by a session working now» for minutes,
    // and a restart was handed ana-2; or it was told the name acted moments ago, and asked the
    // person which name to take.
    describe('once the session it was handed to ended', () => {
      const gone = () => false;
      const work = (session?: number) => {
        hearAgent(
          ctx.db,
          { agent: 'ana', channel: 'mcp', harness: CLAUDE_CODE, session: 101, folder: FOLDER },
          at(T0_20S),
        );
        waitBeat(
          ctx.db,
          { agent: 'ana', channel: 'cli', waiter: 500, folder: FOLDER },
          at(T0_20S),
        ).run();
        claimItem(ctx, { id: 'TASKS-1', actor: { kind: 'agent', name: 'ana' } }, at(T0_20S));
        seeAgent(ctx.db, { agent: 'ana', channel: 'cli', folder: FOLDER }, at(T1));
        return session;
      };
      const restart = (session?: number) =>
        offerName(ctx.db, { folder: FOLDER, harness: 'claude-code', session }, at(T2), gone);

      beforeEach(() => {
        addCollection(ctx, { name: 'tasks' });
        const task = { collection: 'tasks', fields: { description: 'Details' }, actor: ana };
        createItem(ctx, { ...task, title: 'First' }, at(T0));
      });

      it('gives it back to a command-line whoami, with no word of moments ago', () => {
        ask(T0);
        work();
        expect(restart()).toMatchObject({ name: 'ana', lately: false, suggested: null });
      });

      it('gives it back when it was handed to an MCP server now gone', () => {
        ask(T0, 101);
        work(101);
        expect(restart(202)).toMatchObject({ name: 'ana', lately: false, suggested: null });
      });

      it('still hands another name while that session runs', () => {
        ask(T0);
        work();
        const later = offerName(
          ctx.db,
          { folder: FOLDER, harness: 'claude-code' },
          at(T2),
          (pid) => pid === 101,
        );
        expect(later).toMatchObject({ name: null, suggested: 'ana-2' });
      });
    });
  });
});
