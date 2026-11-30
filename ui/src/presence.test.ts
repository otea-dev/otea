import { describe, expect, it } from 'vitest';
import { workersOf } from './listening.ts';
import { type Agent, actedWith, liveAgents, parseAgents } from './presence.ts';
import { agentRows } from './shell/topbar-model.ts';

const agent = (name: string, o: Partial<Agent> = {}): Agent => ({
  name,
  harness: 'Claude Code',
  holding: [],
  lastSeen: '2026-11-03T10:00:00Z',
  live: true,
  ...o,
});

describe('liveAgents', () => {
  it('keeps the connected ones, the most recently seen first', () => {
    const agents = [
      agent('old', { lastSeen: '2026-11-03T09:00:00Z' }),
      agent('gone', { live: false, lastSeen: '2026-11-03T11:00:00Z' }),
      agent('new', { lastSeen: '2026-11-03T10:30:00Z' }),
    ];
    expect(liveAgents(agents).map((each) => each.name)).toEqual(['new', 'old']);
  });
});

describe('parseAgents', () => {
  // The desk read an agent that handed off as at work because the status the server sent never
  // reached it: the parser dropped the field.
  it('keeps the status the server says, and drops one it does not know', () => {
    const agents = [
      { name: 'a', lastSeen: 'x', status: 'listening' },
      { name: 'b', lastSeen: 'x', status: 'dancing' },
    ];
    const [a, b] = parseAgents({ agents });
    expect(a?.status).toBe('listening');
    expect(b?.status).toBeUndefined();
  });

  it('reads the payload and leaves out what it cannot read', () => {
    const body = {
      agents: [
        {
          name: 'claude-a',
          harness: 'Claude Code',
          holding: ['WORK-1'],
          lastSeen: 'x',
          live: true,
        },
        { name: 'cli', harness: null, holding: [1, 'BUGS-2'], lastSeen: 'y', live: false },
        { harness: 'Codex', lastSeen: 'z' },
        null,
      ],
    };
    expect(parseAgents(body)).toEqual([
      { name: 'claude-a', harness: 'Claude Code', holding: ['WORK-1'], lastSeen: 'x', live: true },
      { name: 'cli', harness: null, holding: ['BUGS-2'], lastSeen: 'y', live: false },
    ]);
  });

  it('reads the profile, its confirmation, when it changed and when the agent connected', () => {
    const profile = { harness: 'claude-code', model: 'opus', effort: 'high', family: 'opus' };
    const body = {
      agents: [
        {
          name: 'claude-a',
          harness: 'claude-code',
          harnessVersion: '2.1.4',
          connectedAt: 'c',
          holding: [],
          lastSeen: 'x',
          live: true,
          profile,
          profileConfirmed: false,
          profileChangedAt: 'p',
        },
        { name: 'pi-e', harness: 'pi', lastSeen: 'y', profile: { model: 3 } },
      ],
    };
    expect(parseAgents(body)).toEqual([
      {
        name: 'claude-a',
        harness: 'claude-code',
        harnessVersion: '2.1.4',
        connectedAt: 'c',
        holding: [],
        lastSeen: 'x',
        live: true,
        profile,
        profileConfirmed: false,
        profileChangedAt: 'p',
      },
      { name: 'pi-e', harness: 'pi', holding: [], lastSeen: 'y', live: true, profile: null },
    ]);
  });

  // P7-R3-10, P7-R2-9: whether it called Otea lately, and whether its session ended.
  it('reads when it last ran a command and whether its session ended', () => {
    const body = {
      agents: [
        { name: 'a', lastSeen: 'x', actedAt: 'c', sessionEnded: true },
        { name: 'b', lastSeen: 'y', actedAt: null, sessionEnded: 'no' },
      ],
    };
    expect(parseAgents(body)).toEqual([
      expect.objectContaining({ name: 'a', actedAt: 'c', sessionEnded: true }),
      expect.objectContaining({ name: 'b', actedAt: null, sessionEnded: false }),
    ]);
  });

  // Truth audit (fc-rows): Hablar said «sec está escuchando» while the agents menu listed the same
  // session as «conectado · libre; verá lo nuevo cuando vuelva a esperar». The parser dropped the
  // role the server sends, so the desk could not tell the assistant from a worker and the menu and
  // the pill counted it as one. The assistant has its own place; one source says who it is.
  it('keeps the role the server says, so the assistant is no worker of the menu', () => {
    const body = {
      agents: [
        { name: 'sec', lastSeen: 'x', role: 'assistant', status: 'connected' },
        { name: 'wk', lastSeen: 'x', role: null, status: 'working', holding: ['PEN-2'] },
        { name: 'ref', lastSeen: 'x', role: 'refiner' },
        { name: 'odd', lastSeen: 'x', role: 'captain' },
      ],
    };
    const agents = parseAgents(body);
    expect(agents.map((each) => each.role ?? null)).toEqual(['assistant', null, 'refiner', null]);
    expect(workersOf(agents).map((each) => each.name)).toEqual(['wk', 'odd']);
    expect(agentRows(workersOf(agents), [], Date.now()).map((row) => row.name)).not.toContain(
      'sec',
    );
  });

  it('reads anything else as nobody', () => {
    expect(parseAgents(null)).toEqual([]);
    expect(parseAgents({ agents: 'no' })).toEqual([]);
  });
});

describe('actedWith', () => {
  const opus = { harness: 'claude-code', model: 'opus', effort: 'high', family: 'opus' };
  const sonnet = { harness: 'claude-code', model: 'sonnet', effort: 'medium', family: 'sonnet' };
  const by = (name: string, profile?: typeof opus, via?: string) => ({
    actor: { kind: 'agent' as const, name },
    data: via ? { via } : {},
    ...(profile ? { profile } : {}),
  });

  it('reads the profile the agent last acted with, not the one it declares now', () => {
    const now = [agent('claude-d', { profile: sonnet })];
    expect(actedWith('claude-d', [by('claude-d', opus), by('codex-b')], now)).toEqual(opus);
  });

  // P3C-R2-5: a closed item's «lo hizo» showed the profile of its later events (a merge under
  // another model), not the one the work was handed off under.
  it('reads first the profile the doer handed the work off under, when the server gives it', () => {
    const now = [agent('claude-d', { profile: sonnet })];
    expect(actedWith('claude-d', [by('claude-d', sonnet)], now, opus)).toEqual(opus);
  });

  it('falls back on what it declares now, and leaves out a decision it relayed', () => {
    const now = [agent('claude-d', { profile: sonnet })];
    expect(actedWith('claude-d', [by('claude-d', opus, 'you')], now)).toEqual(sonnet);
    expect(actedWith('nobody', [], now)).toBeNull();
  });
});
