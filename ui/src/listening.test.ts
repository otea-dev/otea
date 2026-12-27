import { describe, expect, it } from 'vitest';
import { ago, item as fixture, inMinutes, NOW } from './derive/fixtures.ts';
import { setLanguage } from './i18n/i18n.ts';
import {
  anyoneWaits,
  connectedAgents,
  goneHolder,
  handsToAgent,
  hearing,
  noAgents,
  shownAssistant,
  unheard,
  unheardLead,
  unheardWords,
  waitingForAnAgent,
  whoStarts,
  workingAgents,
} from './listening.ts';
import type { Agent } from './presence.ts';
import { agentCounts, agentRows, pillSummary } from './shell/topbar-model.ts';
import type { Item } from './types.ts';

const agent = (name: string, o: Partial<Agent> = {}): Agent => ({
  name,
  harness: 'Claude Code',
  holding: [],
  lastSeen: ago(0.5),
  live: true,
  waiting: false,
  ...o,
});

const item = (o: Partial<Item> = {}): Item =>
  fixture({ id: 'TASK-1', turn: 'agent', lease: null, ...o });

// The one judgement every surface that offers the worker's text reads.
describe('who starts the workers', () => {
  const app = (state: 'listening' | 'connected' | 'offline', mode?: 'yes' | 'ask' | 'no') => ({
    assistant: { name: 'quill', state } as never,
    ...(mode ? { agentsLimit: { mode, max: null } } : {}),
  });

  it('is the assistant while it is here and the project lets it, else the person', () => {
    expect(whoStarts(app('listening', 'yes'))).toBe('assistant');
    // Held by Otea, one that rests is started by the next thing for it; no setting reads as yes.
    expect(
      whoStarts({ ...app('connected'), assistantLink: { mode: 'direct', chosen: true } }),
    ).toBe('assistant');
    expect(whoStarts(app('listening', 'ask'))).toBe('asks');
    expect(whoStarts(app('listening', 'no'))).toBe('off');
    expect(whoStarts(app('offline', 'yes'))).toBe('you');
    expect(whoStarts({ assistant: null })).toBe('you');
    // What was read of a computer nobody reaches is not news.
    expect(whoStarts({ ...app('listening'), pcLost: true })).toBe('you');
  });

  // B49: at the person's maximum nobody is to start one, whoever starts them: a claim would be
  // refused. The server says so; the desk counts nothing.
  it('says full to everyone once the server says the maximum is reached', () => {
    const full = (mode: 'yes' | 'ask' | 'no', state: 'listening' | 'offline' = 'listening') =>
      whoStarts({ ...app(state), agentsLimit: { mode, max: 1, full: true } });
    expect(full('yes')).toBe('full');
    expect(full('ask')).toBe('full');
    expect(full('no')).toBe('full');
    expect(full('yes', 'offline')).toBe('full');
    expect(whoStarts({ agentsLimit: { mode: 'yes', max: 1, full: true } })).toBe('full');
    // Idle in its chat: the person is no more asked to open a session.
    const manual = { assistantLink: { mode: 'manual' as const, chosen: true } };
    expect(
      whoStarts({
        ...app('connected'),
        ...manual,
        agentsLimit: { mode: 'yes', max: 1, full: true },
      }),
    ).toBe('full');
  });

  // Connected by hand and out of its wait, idle in its chat, it hears nothing for half an hour and
  // more: it starts nobody until it listens or acts again.
  it('takes one connected by hand only while it listens or acts', () => {
    const manual = { assistantLink: { mode: 'manual' as const, chosen: true } };
    const acting = { assistant: { name: 'quill', state: 'connected', acting: true } as never };

    expect(whoStarts({ ...app('connected'), ...manual })).toBe('idle');
    // Nothing read of the link yet promises nothing.
    expect(whoStarts(app('connected'))).toBe('idle');
    expect(whoStarts({ ...manual, ...acting })).toBe('assistant');
    expect(whoStarts({ ...app('listening'), ...manual })).toBe('assistant');
    expect(whoStarts({ ...app('connected', 'no'), ...manual })).toBe('off');
  });
});

describe('anyoneWaits', () => {
  it('is true once one agent waits in otea wait', () => {
    expect(anyoneWaits([agent('a'), agent('b', { waiting: true })])).toBe(true);
  });

  // The server's status is the one word: a working agent is not in otea wait, whatever else says.
  it('goes by the status the server sends when it sends one', () => {
    expect(anyoneWaits([agent('a', { status: 'listening', waiting: true })])).toBe(true);
    expect(anyoneWaits([agent('a', { status: 'working', waiting: true })])).toBe(false);
    expect(anyoneWaits([agent('a', { status: 'connected' })])).toBe(false);
  });

  it('is false when the agents only have their MCP server open, or none is there', () => {
    expect(anyoneWaits([agent('a', { listening: true })])).toBe(false);
    expect(anyoneWaits([])).toBe(false);
  });

  it('never claims a silence it cannot tell: before presence loads, or from a server that does not say', () => {
    expect(anyoneWaits(undefined)).toBe(true);
    expect(anyoneWaits(null)).toBe(true);
    const { waiting: _, ...older } = agent('a');
    expect(anyoneWaits([older])).toBe(true);
  });
});

describe('unheard', () => {
  it('marks an item on the agent turn that nobody holds while no agent waits', () => {
    expect(unheard(item(), [agent('a')], NOW)).toBe(true);
    expect(unheard(item(), [agent('a', { waiting: true })], NOW)).toBe(false);
  });

  // Approved where Otea lands it, the next step is Otea's: no agent has to be listening for it, and the
  // desk never says that none is. It is an agent's again only when Otea could not (`by: 'agent'`).
  it('leaves alone an item Otea is landing (its hold is Otea’s), and says it again once Otea let go of it', () => {
    const held = { holder: 'otea', expiresAt: inMinutes(5) };
    expect(unheard(item({ lease: held }), [agent('a')], NOW)).toBe(false);
    // Otea could not land it: the hold is released and an agent has to come for it.
    expect(unheard(item({ lease: null }), [agent('a')], NOW)).toBe(true);
    // The hold is let go while the remote makes it wait, or the person: still no agent to bring for it.
    const view = (
      by: 'otea' | 'person' | 'agent',
      state: 'waiting-remote' | 'waiting-person' | 'failed',
    ) => ({ by, state });
    expect(unheard(item({ landingBy: view('otea', 'waiting-remote') }), [agent('a')], NOW)).toBe(
      false,
    );
    expect(unheard(item({ landingBy: view('person', 'waiting-person') }), [agent('a')], NOW)).toBe(
      false,
    );
    expect(unheard(item({ landingBy: view('agent', 'failed') }), [agent('a')], NOW)).toBe(true);
  });

  it('does not say nobody listens beside an approval whose next step is Otea’s', () => {
    const approve = { move: { turn: 'agent' } };
    const sendBack = { move: { turn: 'agent' } };
    expect(handsToAgent([approve])).toBe(true);
    expect(handsToAgent([approve, sendBack], (choice) => choice === approve)).toBe(true);
    expect(handsToAgent([approve], () => true)).toBe(false);
  });

  it('leaves alone what is yours or closed', () => {
    expect(unheard(item({ turn: 'human' }), [], NOW)).toBe(false);
    expect(unheard(item({ turn: 'none' }), [], NOW)).toBe(false);
  });

  // The server says whether the holder works (status): the desk works out nothing of its own.
  it('leaves alone an item its holder works on now, and marks one whose holder does not', () => {
    const lease = { holder: 'a', expiresAt: inMinutes(10) };
    const works = agent('a', { holding: ['TASK-1'], status: 'working' });
    expect(unheard(item({ lease }), [works], NOW)).toBe(false);
    expect(unheard(item({ lease }), [agent('a', { status: 'connected' })], NOW)).toBe(true);
  });

  // P7-R3-10: its lease keeps the item after the session ended, but nobody does it.
  it('marks an item whose holder is no longer connected, though it was seen moments ago', () => {
    const lease = { holder: 'a', expiresAt: inMinutes(10) };
    expect(unheard(item({ lease }), [agent('a', { live: false })], NOW)).toBe(true);
  });

  // D-bbe4f3 (truth audit rc12): two workers waited for Changes only, and a Bugs item read as heard
  // («worked by» them) because «an agent waits» ignored which board the wait was for.
  it('marks an item of a board whose only listener waits for another board', () => {
    const changes = agent('a', { waiting: true, status: 'listening', waitsOn: 'Changes' });
    expect(unheard(item({ collection: 'Bugs' }), [changes], NOW)).toBe(true);
    expect(unheard(item({ collection: 'Changes' }), [changes], NOW)).toBe(false);
    // One that waits for no board in particular hears every board.
    const any = agent('b', { waiting: true, status: 'listening', waitsOn: null });
    expect(unheard(item({ collection: 'Bugs' }), [changes, any], NOW)).toBe(false);
    expect(hearing([changes], [], NOW, 'Bugs')).toEqual({ kind: 'unheard' });
    expect(hearing([changes], [], NOW, 'Changes')).toBeNull();
  });

  // An agent in `otea wait <id>` hears that item and no board: the others stay unheard, as the
  // server's assistant wake says (wake-hearing.ts).
  it('counts an agent that waits for one item as hearing that item only', () => {
    const one = agent('a', {
      waiting: true,
      status: 'listening',
      waitsOn: null,
      waitsItem: 'CHA-1',
    });
    expect(unheard(item({ id: 'CHA-1', collection: 'Changes' }), [one], NOW)).toBe(false);
    expect(unheard(item({ id: 'CHA-2', collection: 'Changes' }), [one], NOW)).toBe(true);
    expect(hearing([one], [], NOW, 'Changes')).toEqual({ kind: 'unheard' });
  });

  // P7-R3-1: the only agent set it aside for later; the desk says that instead of an alarm.
  it('leaves alone an item an agent set aside for later', () => {
    const setAside = { by: 'a', at: ago(3) };
    expect(unheard(item({ setAside }), [agent('a')], NOW)).toBe(false);
  });
});

// P7-R3-10: after /exit the item read «claude-haiku lo está haciendo» until its lease ran out.
describe('goneHolder', () => {
  const lease = { holder: 'a', expiresAt: inMinutes(10) };

  it('names the holder of a live lease once it is no longer connected', () => {
    expect(goneHolder(item({ lease }), [agent('a', { live: false })], NOW)?.name).toBe('a');
  });

  it('names none while it is connected, with no live lease, or before presence loads', () => {
    expect(goneHolder(item({ lease }), [agent('a')], NOW)).toBeNull();
    const ran = { holder: 'a', expiresAt: ago(1) };
    expect(goneHolder(item({ lease: ran }), [agent('a', { live: false })], NOW)).toBeNull();
    expect(goneHolder(item({ lease }), undefined, NOW)).toBeNull();
    expect(goneHolder(item({ lease }), [], NOW)).toBeNull();
  });
});

// P7-R2-9, P7-R2-12: a review read «Nadie está escuchando» in red while claude-haiku plainly
// worked, and every queued item did while it worked on another: an agent at work sees what the
// person hands it when it waits again, and what nobody hears waits in its queue.
describe('workingAgents', () => {
  const lease = { holder: 'a', expiresAt: inMinutes(10) };
  const items = [item({ id: 'TASK-2', lease })];

  it('names the agents at work on an item they hold, however long since their last call', () => {
    // Its MCP server beats while it works a long step with no call: the server counts it connected.
    const beating = { holding: ['TASK-2'], listening: true, actedAt: ago(20) };
    expect(workingAgents([agent('a', beating), agent('b')], items, NOW)).toEqual(['a']);
  });

  // The server says who is at work (status): the desk names exactly those, derives none itself.
  it('names an agent the server says is working though it holds nothing', () => {
    const called = { actedAt: ago(1), status: 'working' as const };
    expect(workingAgents([agent('a', called)], items, NOW)).toEqual(['a']);
    const idle = { actedAt: ago(10), status: 'connected' as const };
    expect(workingAgents([agent('a', idle)], items, NOW)).toEqual([]);
  });

  // P7-R2-9: between two items its wait had just found work, so it was still heard listening, and
  // the desk read it as idle in its chat: red in 8 of 20 samples.
  it('names an agent between two items whose wait just ended, as it calls Otea', () => {
    const between = { listening: true, actedAt: ago(0.5), status: 'working' as const };
    expect(workingAgents([agent('a', between)], items, NOW)).toEqual(['a']);
  });

  // An open MCP server is heard on its beats, so a fresh sighting is no call: idle in its chat, it
  // hears nothing of the desk.
  it('names no agent only heard through its open MCP server, holding nothing', () => {
    expect(
      workingAgents([agent('a', { listening: true, lastSeen: ago(0.5) })], items, NOW),
    ).toEqual([]);
  });

  // U3 (field study 4): every piece of a board nobody works read «en cola: ines-check-3 está
  // trabajando» because that agent works another board.
  it('names, for a board, only the agents that can come to it: not one at work on another board', () => {
    const research = item({ id: 'PRE-1', collection: 'Investigación', lease });
    const docs = item({ id: 'PIE-1', collection: 'Documentos' });
    const onResearch = agent('a', { holding: ['PRE-1'], status: 'working' as const });
    const between = agent('b', { status: 'working' as const });
    expect(workingAgents([onResearch, between], [research, docs], NOW, 'Documentos')).toEqual([
      'b',
    ]);
    expect(workingAgents([onResearch, between], [research, docs], NOW, 'Investigación')).toEqual([
      'a',
      'b',
    ]);
    expect(workingAgents([onResearch], [research, docs], NOW, 'Documentos')).toEqual([]);
    expect(hearing([onResearch], [research, docs], NOW, 'Documentos')).not.toMatchObject({
      kind: 'working',
    });
  });

  it('names none that only waits for your answer, nor one gone', () => {
    const asks = { question: 1, by: 'a', text: 'Which one?', at: ago(1) };
    const asking = [item({ id: 'TASK-2', lease, asks })];
    const waits = { holding: ['TASK-2'], status: 'connected' as const };
    expect(workingAgents([agent('a', waits)], asking, NOW)).toEqual([]);
    const gone = { live: false, holding: ['TASK-2'], actedAt: ago(1), status: 'away' as const };
    expect(workingAgents([agent('a', gone)], items, NOW)).toEqual([]);
  });
});

describe('hearing', () => {
  it('says nothing while an agent waits, and before presence loads', () => {
    expect(hearing([agent('a', { waiting: true }), agent('b')], [], NOW)).toBeNull();
    expect(hearing(undefined, [], NOW)).toBeNull();
  });

  it('names the agents at work while none waits', () => {
    const called = agent('a', { actedAt: ago(1), status: 'working' });
    expect(hearing([called], [], NOW)).toEqual({ kind: 'working', agents: ['a'] });
  });

  // P5-F12, P2-F4: an agent that just handed off is connected, not in otea wait. The desk lit
  // «Nadie está escuchando» in red beside a pill that said «1 conectado»; it says, calmly, that the
  // connected agent will see it when it waits again.
  it('says a connected agent will see it when it waits again, never the alarm', () => {
    const idle = agent('a', { actedAt: ago(10), status: 'connected' });
    expect(hearing([idle], [], NOW)).toEqual({ kind: 'connected', agents: ['a'] });
    // Connected and idle in its chat: it hears nothing now, and it is still no silence to fix.
    expect(hearing([agent('a', { listening: true })], [], NOW)).toEqual({
      kind: 'connected',
      agents: ['a'],
    });
    // An agent at work, or one connected, beats one with no signal.
    const silent = agent('s', { live: false, holding: ['TASK-2'], status: 'silent' });
    expect(hearing([silent, idle], [], NOW)).toEqual({ kind: 'connected', agents: ['a'] });
  });

  // Field study 3, S2: «en cola: lucia-sec está conectado» named the assistant, which never takes an
  // item, as if it would do the work. The queue is about the agents that take items.
  it('never counts the assistant as one that will see what waits for an agent', () => {
    const assistant = agent('sec', { role: 'assistant', status: 'connected' });
    expect(connectedAgents([assistant])).toEqual([]);
    expect(
      workingAgents([agent('sec', { role: 'assistant', status: 'working' })], [], NOW),
    ).toEqual([]);
    expect(hearing([assistant], [], NOW)).toEqual({ kind: 'nobody' });
    expect(noAgents([assistant])).toBe(true);
    // A worker beside it is the one named.
    const worker = agent('w', { status: 'connected' });
    expect(hearing([assistant, worker], [], NOW)).toEqual({ kind: 'connected', agents: ['w'] });
    expect(unheardLead([], [assistant, worker], 'TASK-1')).toContain('w');
    expect(unheardLead([], [assistant, worker], 'TASK-1')).not.toContain('sec');
  });

  it('raises the alarm only when the agents that remain gave no signal', () => {
    const silent = agent('s', { live: false, holding: ['TASK-2'], status: 'silent' });
    expect(hearing([silent], [], NOW)).toEqual({ kind: 'unheard' });
  });

  it('words a queued item calmly for a connected agent, in both languages', () => {
    setLanguage('es');
    expect(unheardWords([], false, ['a'])).toEqual({
      text: 'en cola: a está conectado',
      calm: true,
    });
    setLanguage('en');
    expect(unheardWords([], false, ['a'])).toEqual({ text: 'queued: a is connected', calm: true });
  });

  // «Nadie está escuchando» in red read as a fault when no agent existed at all: that is not a
  // silence to fix, it is an empty room, said calmly.
  it('says no agent is connected, not that nobody listens, when there is none', () => {
    expect(hearing([], [], NOW)).toEqual({ kind: 'nobody' });
    expect(hearing([agent('a', { live: false })], [], NOW)).toEqual({ kind: 'nobody' });
    expect(unheardWords([], true)).toEqual({ text: 'no agent is connected', calm: true });
  });

  // Field report 2: with no assistant to launch one, an item the person handed to an agent said only
  // that no agent was connected. It says where to open one: the item's board.
  it('says to open an agent on the item’s board when none is connected and no assistant is there', () => {
    setLanguage('en');
    expect(hearing([], [], NOW, 'Motor')).toEqual({ kind: 'nobody', board: 'Motor' });
    expect(unheardWords([], true, [], undefined, 'Motor')).toEqual({
      text: 'open an agent on the Motor board',
      calm: true,
    });
    expect(unheardLead([], [], 'CAM-2', undefined, 'Motor')).toBe(
      'No agent is connected: open one on the Motor board.',
    );
    setLanguage('es');
    expect(unheardWords([], true, [], undefined, 'Motor').text).toBe(
      'abre un agente en el tablero Motor',
    );
    // With the assistant there the board is kept too: where it starts none, the person opens one.
    expect(hearing([], [], NOW, 'Motor', 'listening')).toEqual({
      kind: 'nobody',
      assistant: 'listening',
      board: 'Motor',
    });
    setLanguage('en');
  });

  // Review of F6: a refiner waiting on the Bandeja, like the assistant, takes no item: with only
  // those connected the queue says no worker is there.
  it('counts only workers: a refiner or the assistant alone leaves the queue with no worker connected', () => {
    const refiner = agent('ref', { role: 'refiner', status: 'connected' });
    const assistant = agent('sec', { role: 'assistant', status: 'listening', waiting: true });
    expect(connectedAgents([refiner])).toEqual([]);
    expect(hearing([refiner, assistant], [], NOW)).toEqual({ kind: 'nobody' });
    expect(noAgents([refiner, assistant])).toBe(true);
    expect(unheardLead([], [refiner, assistant], 'TASK-1')).toBe('No agent is connected.');
    // A worker beside them is the one named.
    const worker = agent('w', { status: 'connected' });
    expect(hearing([refiner, worker], [], NOW)).toEqual({ kind: 'connected', agents: ['w'] });
    // Nor does either keep an item from being unheard.
    expect(
      anyoneWaits([agent('ref', { role: 'refiner', status: 'listening', waiting: true })]),
    ).toBe(false);
  });
});

describe('one status, one count', () => {
  const lease = { holder: 'a', expiresAt: inMinutes(10) };
  const items = [item({ id: 'TASK-2', lease })];

  // After its handoff the agent was still «trabajando» for the listening window.
  it('does not count an agent that handed off, though it called Otea a moment ago', () => {
    const handed = agent('a', { actedAt: ago(0.5), status: 'connected' });
    expect(workingAgents([handed], items, NOW)).toEqual([]);
    expect(agentRows([handed], items, NOW)[0]?.working).toBe(false);
  });

  // «4 ocupados» beside a pill of 3: the queue note counted whoever called lately, the pill only
  // whoever held an item.
  it('counts the same agents on the pill and in the queue note', () => {
    const asks = { question: 1, by: 'c', text: 'Which?', at: ago(1) };
    const all = [
      item({ id: 'TASK-2', lease }),
      item({ id: 'TASK-3', lease: { holder: 'c', expiresAt: inMinutes(10) }, asks }),
    ];
    // The server says what each is: c waits for your answer, so it is connected, not working.
    const agents = [
      agent('a', { holding: ['TASK-2'], status: 'working' }),
      agent('b', { actedAt: ago(0.5), status: 'working' }),
      agent('c', { holding: ['TASK-3'], status: 'connected' }),
      agent('d', { status: 'connected' }),
    ];
    const rows = agentRows(agents, all, NOW);
    expect(workingAgents(agents, all, NOW)).toEqual(['a', 'b']);
    expect(agentCounts(rows).holding).toBe(2);
    expect(rows.filter((row) => row.working).map((row) => row.name)).toEqual(['a', 'b']);
  });

  // An agent working a long step over the command line gave no sign for a while: the desk said
  // «Ningún agente conectado» over it, and its menu did not list it at all.
  describe('an agent silent on a live lease', () => {
    const silent = agent('a', { live: false, holding: ['TASK-2'], status: 'silent' });

    it('is listed in the menu as «sin señal», and the pill counts what the menu lists', () => {
      const rows = agentRows([silent], items, NOW);
      expect(rows.map((row) => [row.name, row.state, row.silent])).toEqual([['a', 'silent', true]]);
      expect(agentCounts(rows)).toMatchObject({ live: 0, silent: 1, holding: 0 });
      expect(pillSummary('live', rows)).toEqual({ kind: 'silent', count: 1 });
      expect(hearing([silent], [], NOW)).toEqual({ kind: 'unheard' });
    });

    it('shows beside the agents that are connected, as the pill’s datum', () => {
      const rows = agentRows(
        [silent, agent('b', { holding: ['TASK-2'], status: 'working' })],
        items,
        NOW,
      );
      expect(rows).toHaveLength(2);
      expect(pillSummary('live', rows)).toEqual({
        kind: 'working',
        count: 1,
        extra: { kind: 'silent', n: 1 },
      });
    });

    it('leaves the empty room to a project with no agent at all', () => {
      expect(pillSummary('live', agentRows([], items, NOW))).toEqual({ kind: 'none' });
    });
  });
});

// P4-R3-5: on the person's own chore, red «Nadie está escuchando… otea wait» showed though what
// they do there closes the item or keeps it theirs: no agent needs to listen.
describe('handsToAgent', () => {
  const choice = (turn: string) => ({ move: { turn } });

  it('says so only when one of the moves offered lands on an agent', () => {
    expect(handsToAgent([choice('none'), choice('human')])).toBe(false);
    expect(handsToAgent([null, choice('none'), choice('agent')])).toBe(true);
    expect(handsToAgent([])).toBe(false);
  });
});

// P6-R3-5: after «Retomar», the desk said «claude-a está ocupado con otro ítem» while claude-a held
// nothing: it was claiming this very item. «Busy with another item» is said only of an agent that
// holds another one; one at work holding none is only at work.
describe('unheardLead', () => {
  // An agent at work is no silence: the desk does not open with the alarm for it, only with the
  // plain fact, so a person watching agents work is never told that nobody is there.
  it('never opens with "nobody is listening" while an agent is at work', () => {
    const free = agent('claude-a', { holding: [], actedAt: ago(0.5) });
    for (const lang of ['en', 'es'] as const) {
      setLanguage(lang);
      expect(unheardLead(['claude-a'], [free], 'TASK-1')).not.toMatch(/nobody|nadie/i);
      expect(unheardLead(['claude-a', 'claude-b'], [free], 'TASK-1')).not.toMatch(/nobody|nadie/i);
    }
    setLanguage('en');
  });

  it('says an agent is busy with another item only when it holds one', () => {
    setLanguage('es');
    const busy = agent('claude-a', { holding: ['TASK-2'] });
    expect(unheardLead(['claude-a'], [busy], 'TASK-1')).toBe(
      'claude-a está trabajando en otro ítem; lo verá cuando vuelva a esperar.',
    );
    const free = agent('claude-a', { holding: [], actedAt: ago(0.5) });
    expect(unheardLead(['claude-a'], [free], 'TASK-1')).toBe(
      'claude-a está trabajando y lo verá cuando vuelva a esperar.',
    );
    const here = agent('claude-a', { holding: ['TASK-1'] });
    expect(unheardLead(['claude-a'], [here], 'TASK-1')).toBe(
      'claude-a está trabajando y lo verá cuando vuelva a esperar.',
    );
    setLanguage('en');
    expect(unheardLead(['claude-a'], [free], 'TASK-1')).toBe(
      'claude-a is at work and will see it when it waits again.',
    );
    // Connected but not waiting is no silence to fix (P5-F12); only no signal is.
    expect(unheardLead([], [free], 'TASK-1')).toBe(
      'claude-a is connected; it will see it when it waits again.',
    );
    const silent = agent('claude-a', { live: false, holding: ['TASK-2'], status: 'silent' });
    expect(unheardLead([], [silent], 'TASK-1')).toBe('Nobody is listening.');
  });
});

describe('shownAssistant', () => {
  const held = (state: 'resting' | 'failed' | 'starting' | 'ready') =>
    ({ mode: 'direct', state }) as const;
  const gone = { name: 'quill', state: 'offline' as const };
  const there = { name: 'quill', state: 'listening' as const };

  it('reads one Otea holds by its connection: resting is there, failed is not', () => {
    expect(shownAssistant(gone, held('resting'))?.state).toBe('connected');
    expect(shownAssistant(gone, held('ready'))?.state).toBe('connected');
    expect(shownAssistant(there, held('resting'))?.state).toBe('listening');
    expect(shownAssistant(there, held('failed'))?.state).toBe('offline');
    expect(shownAssistant(gone, held('starting'))?.state).toBe('offline');
  });

  it('shows one connected by hand, or with no connection known, as it is', () => {
    expect(shownAssistant(gone, { mode: 'manual', state: 'resting' })).toBe(gone);
    expect(shownAssistant(there, undefined)).toBe(there);
    expect(shownAssistant(null, held('failed'))).toBeNull();
  });
});

// «No agent connected» counts what an agent could take now, and nothing else: what Otea holds or is
// retrying, and what waits for the person, is on no agent's turn to take, on any surface.
describe('waitingForAnAgent', () => {
  const plain = (id: string, o: Partial<Item> = {}) => item({ id, ...o });

  it('counts the items an agent could take', () => {
    expect(waitingForAnAgent([plain('A-1'), plain('A-2')], NOW)).toBe(2);
  });

  it('leaves out what Otea lands or retries, and what waits for the person', () => {
    const items = [
      plain('A-1'),
      plain('A-2', { landingBy: { by: 'otea', state: 'waiting-remote' } }),
      plain('A-3', { landingBy: { by: 'person', state: 'waiting-person' } }),
      plain('A-4', { landingBy: { by: 'otea', state: 'pending' } }),
      plain('A-5', { heldInMain: { commit: 'a'.repeat(40), base: 'main', at: ago(1) } }),
    ];
    expect(waitingForAnAgent(items, NOW)).toBe(1);
  });

  it('counts what Otea gave up for a reason an agent can solve', () => {
    expect(
      waitingForAnAgent([plain('A-1', { landingBy: { by: 'agent', state: 'failed' } })], NOW),
    ).toBe(1);
  });

  it('leaves out what is set aside, held, or blocked by an open item', () => {
    const blocked = plain('A-4', { relations: [{ kind: 'blocked_by', id: 'A-1' } as never] });
    expect(
      waitingForAnAgent(
        [
          plain('A-1'),
          plain('A-2', { setAside: { by: 'quill', at: ago(2) } }),
          plain('A-3', { lease: { holder: 'quill', expiresAt: inMinutes(10) } as never }),
          blocked,
        ],
        NOW,
      ),
    ).toBe(1);
  });
});
