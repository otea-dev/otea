import { describe, expect, it } from 'vitest';
import { ago, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import type { ItemEvent, ItemView } from '../../types.ts';
import { boardFactsOf, closerOf, doerOf, factsOf, standAgentOf, standOf } from './facts.ts';

const bug = officialType('bug-triage');
let seq = 0;
const ev = (
  type: string,
  actor: ItemEvent['actor'],
  data: Record<string, unknown>,
  minutes: number,
): ItemEvent => ({ id: ++seq, type, actor, at: ago(minutes), data });
const mender = { kind: 'agent', name: 'Mender' } as const;
const you = { kind: 'human', name: 'fede' } as const;

function view(o: Partial<ItemView>): ItemView {
  return {
    id: 'ERR-1',
    collection: 'Errores',
    type: 'bug',
    title: 'Los lobos no cruzan',
    fields: {},
    presetVersion: 3,
    state: 'verify',
    turn: 'human',
    createdAt: ago(900),
    updatedAt: ago(14),
    createdBy: { kind: 'agent', name: 'Scout' },
    lease: null,
    events: [],
    transitions: [],
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
    ...o,
  };
}

const twoRounds = [
  ev('created', { kind: 'agent', name: 'Scout' }, { state: 'reported' }, 900),
  ev('transitioned', you, { from: 'reported', to: 'accepted' }, 800),
  ev('transitioned', mender, { from: 'accepted', to: 'fixing' }, 700),
  ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Lo probé.' }, 600),
  ev('transitioned', you, { from: 'verify', to: 'fixing', reason: 'El último se queda.' }, 500),
  ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Ya cruzan.' }, 14),
];

describe('what the sheet reads from the item', () => {
  it('counts a send-back from a step no agent handed over yet, at the step it left', () => {
    const events = [
      ev('created', { kind: 'agent', name: 'Scout' }, { state: 'reported' }, 900),
      ev('transitioned', you, { from: 'reported', to: 'needs_info', reason: 'Qué versión' }, 5),
    ];
    const f = factsOf(view({ events, state: 'needs_info', turn: 'agent' }), bug, NOW);
    expect(f.sentBack).toEqual([{ n: 1, at: ago(5), state: 'reported' }]);
  });

  it('does not count an answer to a question as a send-back', () => {
    const events = [
      ...twoRounds.slice(0, 3),
      ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: '¿Las borro?' }, 20),
      ev('transitioned', you, { from: 'verify', to: 'fixing', reason: 'Sí.' }, 5),
    ];
    const f = factsOf(view({ events, state: 'fixing', turn: 'agent' }), bug, NOW);
    expect(f.sentBack).toEqual([]);
  });

  it('gives the answers you gave in the round the agent handed you (IDEA3-10)', () => {
    const events = [
      ...twoRounds.slice(0, 3),
      ev('question_asked', mender, { question: 1, text: '¿Para quién es?' }, 40),
      ev('question_answered', you, { question: 1, text: 'Para el equipo.' }, 30),
      ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Listo.' }, 20),
    ];
    const f = factsOf(view({ events }), bug, NOW);
    expect(f.answers).toEqual([
      { agent: 'Mender', question: '¿Para quién es?', answer: 'Para el equipo.' },
    ]);
    expect(factsOf(view({ events: twoRounds }), bug, NOW).answers).toBeUndefined();
  });

  it('keeps your send-back notes to the step you sent back, not a later one (IDEA3-9)', () => {
    const later = [...twoRounds, ev('transitioned', you, { from: 'verify', to: 'fixed' }, 10)];
    const f = factsOf(view({ events: later, state: 'fixed', turn: 'human' }), bug, NOW);
    expect(f.mine).toBeNull();
  });

  it('reads the agent that handed it, its note, the round and your notes', () => {
    const f = factsOf(view({ events: twoRounds }), bug, NOW);
    expect(f.handed).toEqual({ agent: 'Mender', reason: 'Ya cruzan.', at: ago(14) });
    expect(f.round).toBe(2);
    expect(f.agent).toBe('Mender');
    expect(f.mine).toEqual({ reason: 'El último se queda.', at: ago(500), round: 1 });
    expect(f.visited).toEqual(['reported', 'accepted', 'fixing', 'verify']);
    expect(f.sentBack.map((r) => [r.n, r.at])).toEqual([[1, ago(500)]]);
    expect(f.question).toBe(false);
    expect(f.own).toBe(false);
  });

  // D-d4b0cf: the agent corrected its handoff note while the review waited («3 passed» was 2) and the
  // page kept the first one at the top, beside Approve; the correction showed only under Rounds.
  it('reads the handoff note the agent corrected, and says it replaced the first', () => {
    const events = [
      ...twoRounds.slice(0, 5),
      ev('transitioned', mender, { from: 'fixing', to: 'verify', note: '3 passed.' }, 14),
      ev('handoff_amended', mender, { note: '2 passed; the test output is not attached.' }, 10),
    ];
    const f = factsOf(view({ events }), bug, NOW);
    expect(f.handed?.note).toBe('2 passed; the test output is not attached.');
    expect(f.handed?.amendedAt).toBe(ago(10));
    // Another agent's «correction» is no correction of this handoff.
    const other = [
      ...events.slice(0, -1),
      ev('handoff_amended', { kind: 'agent', name: 'Other' }, { note: 'all fine' }, 9),
    ];
    expect(factsOf(view({ events: other }), bug, NOW).handed?.note).toBe('3 passed.');
    expect(factsOf(view({ events: other }), bug, NOW).handed?.amendedAt).toBeUndefined();
  });

  it('reads a question from a handoff that ends with a question mark', () => {
    const events = [
      ev('created', you, { state: 'reported' }, 90),
      ev('transitioned', you, { from: 'reported', to: 'needs_info', reason: 'build?' }, 80),
      ev(
        'transitioned',
        mender,
        { from: 'needs_info', to: 'reported', reason: '¿Lo dejamos? ' },
        10,
      ),
    ];
    const f = factsOf(view({ state: 'reported', events, createdBy: you }), bug, NOW);
    expect(f.question).toBe(true);
    // created by you in the initial state, but an agent handed it back: not your own step
    expect(f.own).toBe(false);
  });

  it('reads an agent’s question (otea ask) as what it handed you, and your answer', () => {
    const asks = { question: 1, by: 'kiln', text: '¿Liso o con musgo?', at: ago(6) };
    const asked = factsOf(view({ state: 'sconcept', asks }), undefined, NOW);
    expect(asked.question).toBe(true);
    expect(asked.handed).toEqual({ agent: 'kiln', reason: '¿Liso o con musgo?', at: ago(6) });
    const kiln = { kind: 'agent', name: 'kiln' } as const;
    const events = [
      ev('question_asked', kiln, { question: 1, text: '¿Liso o con musgo?' }, 6),
      ev('question_answered', you, { question: 1, text: 'Con musgo' }, 2),
    ];
    const answered = factsOf(view({ state: 'sconcept', turn: 'agent', events }), undefined, NOW);
    expect(answered.question).toBe(false);
    expect(answered.answered).toEqual({
      reason: 'Con musgo',
      at: ago(2),
      asked: { agent: 'kiln', text: '¿Liso o con musgo?' },
    });
    // P4-R2-2: one given in the chat says which agent noted it.
    const human = { kind: 'human', name: 'human' } as const;
    const chat = [
      events[0] as (typeof events)[number],
      ev('question_answered', human, { question: 1, text: 'Con musgo', via: 'kiln' }, 2),
    ];
    const noted = factsOf(view({ state: 'sconcept', turn: 'agent', events: chat }), undefined, NOW);
    expect(noted.answered?.via).toBe('kiln');
  });

  it('reads your own step: created by you, still where its type starts, nobody handed it', () => {
    const events = [ev('created', you, { state: 'reported' }, 30)];
    expect(factsOf(view({ state: 'reported', events, createdBy: you }), bug, NOW).own).toBe(true);
  });

  it('reads what you answered once the agent has it again', () => {
    const events = [
      ev('transitioned', mender, { from: 'needs_info', to: 'reported', reason: '¿Cuál?' }, 40),
      ev('transitioned', you, { from: 'reported', to: 'needs_info', reason: 'La 412.' }, 20),
    ];
    const f = factsOf(view({ state: 'needs_info', turn: 'agent', events }), bug, NOW);
    expect(f.answered).toEqual({ reason: 'La 412.', at: ago(20) });
  });
});

describe('the standfirst (mock:2670-2678)', () => {
  const base = { agent: 'Mender', round: 1, question: false, own: false, quiet: null };

  // R3: an approval that overlaps another waits for it, and its merge round is no bounce.
  it('says an approved item waits for the overlapping one, then merges main after it', () => {
    expect(standOf({ ...base, look: 'queued', landing: true, waits: 'CAM-2' })).toEqual({
      key: 'sheet.stand.approvedWaits',
      item: 'CAM-2',
    });
    expect(
      standOf({ ...base, look: 'queued', bounced: null, merging: ['CAM-2', 'CAM-3'] }),
    ).toEqual({ key: 'sheet.stand.approvedMerging', item: 'CAM-2, CAM-3' });
    expect(standOf({ ...base, look: 'queued', landing: true }).key).toBe('sheet.stand.landing');
  });

  it('says who hands it to you, and in which round', () => {
    // B9: what the holder said of its long step stands in the line that says who is on it.
    expect(
      standOf({
        ...base,
        look: 'working',
        notice: 'prueba, desde las 14:25 · dijo que tardaría 45 min',
      }),
    ).toEqual({
      key: 'sheet.stand.workingNotice',
      agent: 'Mender',
      notice: 'prueba, desde las 14:25 · dijo que tardaría 45 min',
    });
    expect(standOf({ ...base, look: 'yours' })).toEqual({
      key: 'sheet.stand.handed',
      agent: 'Mender',
    });
    expect(standOf({ ...base, look: 'yours', round: 2 })).toEqual({
      key: 'sheet.stand.handedRound',
      agent: 'Mender',
      round: 2,
    });
  });

  it('says an item was reopened, and why, while an agent redoes it', () => {
    const why = 'the PR conflicts';
    expect(standOf({ ...base, look: 'working', round: 2, reopened: why })).toEqual({
      key: 'sheet.stand.reopened',
      agent: 'Mender',
      why,
    });
    expect(standOf({ ...base, agent: null, look: 'queued', reopened: why })).toEqual({
      key: 'sheet.stand.reopenedWaits',
      why,
    });
    expect(standOf({ ...base, look: 'yours', reopened: why }).key).toBe('sheet.stand.handed');
    expect(standOf({ ...base, look: 'working', reopened: `${why}.` }).why).toBe(why);
  });

  // rc18 t05 F5/F2: said as it was, not as a conflict that never happened.
  it('says an approved item whose request changed, and a return that was no conflict', () => {
    expect(
      standOf({ ...base, look: 'queued', landing: true, changedAfterApproval: true }).key,
    ).toBe('sheet.stand.landingChanged');
    // The warning is not hidden by the wait for another item or the merge of main.
    expect(
      standOf({
        ...base,
        look: 'queued',
        landing: true,
        changedAfterApproval: true,
        waits: 'CAM-3',
      }).key,
    ).toBe('sheet.stand.landingChanged');
    expect(
      standOf({
        ...base,
        look: 'queued',
        landing: true,
        changedAfterApproval: true,
        merging: ['CAM-3'],
      }).key,
    ).toBe('sheet.stand.landingChanged');
    expect(
      standOf({ ...base, look: 'queued', bounced: 'cambió de opinión', bouncedCause: 'request' })
        .key,
    ).toBe('sheet.stand.bouncedRequest');
    expect(standOf({ ...base, look: 'queued', bounced: null, bouncedCause: 'note' }).key).toBe(
      'sheet.stand.bouncedNote',
    );
    expect(
      standOf({ ...base, look: 'queued', bounced: null, bouncedCause: 'requestNote' }).key,
    ).toBe('sheet.stand.bouncedRequestNote');
    // Otea has no record that nothing conflicted, so no wording says there was no conflict.
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      for (const key of [
        'sheet.stand.bouncedRequest',
        'sheet.stand.bouncedNote',
        'sheet.stand.bouncedRequestNote',
      ] as const) {
        expect(t(key)).not.toMatch(/no conflict|ningún conflicto|sin conflicto/i);
      }
    }
    setLanguage('en');
    // A plain return says only that it came back after the approval, and the agent's own words.
    expect(standOf({ ...base, look: 'queued', bounced: 'x', bouncedCause: 'returned' }).key).toBe(
      'sheet.stand.bounced',
    );
    expect(standOf({ ...base, look: 'queued', bounced: null, bouncedCause: 'returned' }).key).toBe(
      'sheet.stand.bouncedPlain',
    );
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      for (const key of ['sheet.stand.bounced', 'sheet.stand.bouncedPlain'] as const) {
        expect(t(key, { why: 'x' })).not.toMatch(/conflict/i);
      }
    }
    setLanguage('en');
  });

  it('says a question, your own step, your turn with nobody to name', () => {
    expect(standOf({ ...base, look: 'yours', question: true }).key).toBe('sheet.stand.asks');
    expect(standOf({ ...base, look: 'yours', own: true }).key).toBe('sheet.stand.own');
    expect(standOf({ ...base, look: 'yours', agent: null }).key).toBe('sheet.stand.yours');
  });

  it('says an agent gone quiet, and for how long', () => {
    expect(standOf({ ...base, look: 'stuck', quiet: '12 min' })).toEqual({
      key: 'sheet.stand.stuck',
      agent: 'Mender',
      time: '12 min',
    });
  });

  it('says whom you left a stuck item for', () => {
    expect(standOf({ ...base, look: 'queued', left: true })).toEqual({
      key: 'sheet.stand.left',
      agent: 'Mender',
    });
    expect(standOf({ ...base, look: 'queued', agent: null, left: true }).key).toBe(
      'sheet.stand.waitsAgent',
    );
  });

  // P7-R3-1: «Espera a un agente» on an item the only agent had set aside: nobody was coming.
  it('says which agent set it aside for later, rather than that it waits for one', () => {
    expect(standOf({ ...base, agent: null, look: 'queued', aside: 'claude-haiku' })).toEqual({
      key: 'sheet.stand.setAside',
      agent: 'claude-haiku',
    });
    expect(standOf({ ...base, look: 'waiting', aside: 'claude-haiku' }).key).toBe(
      'sheet.stand.setAside',
    );
    expect(standOf({ ...base, look: 'queued', aside: 'kiln', reopened: 'x' }).key).toBe(
      'sheet.stand.setAside',
    );
    expect(standOf({ ...base, look: 'queued', aside: 'kiln', archived: 'Errores' }).key).toBe(
      'sheet.stand.archived',
    );
    expect(standOf({ ...base, look: 'yours', aside: 'kiln' }).key).toBe('sheet.stand.handed');
  });

  // P7-R3-9: «claude-haiku lo está haciendo» on items it held while it waited for your answer
  // on another one: it was doing nothing there.
  it('says the holder waits for your answer elsewhere, rather than that it is on it', () => {
    expect(
      standOf({ ...base, look: 'working', asksOn: { by: 'claude-haiku', item: 'IDE-10' } }),
    ).toEqual({ key: 'sheet.stand.workingAsks', agent: 'claude-haiku', item: 'IDE-10' });
    expect(standOf({ ...base, look: 'working', round: 3 }).key).toBe('sheet.stand.workingRound');
  });

  // P7-R3-10: after /exit the item read «claude-haiku lo está haciendo» for its lease's lifetime.
  it('says its holder is gone while its lease keeps it: its session ended, or since when it is quiet', () => {
    const ended = { agent: 'claude-haiku', ended: true, quiet: '3 min' };
    expect(standOf({ ...base, look: 'working', gone: ended })).toEqual({
      key: 'sheet.stand.ended',
      agent: 'claude-haiku',
    });
    expect(standOf({ ...base, look: 'working', gone: { ...ended, ended: false } })).toEqual({
      key: 'sheet.stand.silent',
      agent: 'claude-haiku',
      time: '3 min',
    });
    // It says so before the reason a reopened item gives, or the question it waits on elsewhere:
    // nobody takes it up again.
    expect(standOf({ ...base, look: 'working', reopened: 'x', gone: ended }).key).toBe(
      'sheet.stand.ended',
    );
    const asksOn = { by: 'claude-haiku', item: 'IDE-10' };
    expect(standOf({ ...base, look: 'working', asksOn, gone: ended }).key).toBe(
      'sheet.stand.ended',
    );
  });

  // P6-R3-4: «lo hace claude-haiku» for 13 min after you answered it, two items waiting behind it.
  it('says its holder never picked up your answer, and what waits behind it to land', () => {
    const unread = { agent: 'claude-haiku', quiet: '12 min', behind: [] };
    expect(standOf({ ...base, look: 'working', unread })).toEqual({
      key: 'sheet.stand.unread',
      agent: 'claude-haiku',
      time: '12 min',
    });
    expect(
      standOf({ ...base, look: 'working', unread: { ...unread, behind: ['CAM-1', 'CAM-2'] } }),
    ).toEqual({
      key: 'sheet.stand.unreadBehind',
      agent: 'claude-haiku',
      time: '12 min',
      item: 'CAM-1, CAM-2',
    });
    // A holder no longer connected says so first.
    const ended = { agent: 'claude-haiku', ended: true, quiet: '3 min' };
    expect(standOf({ ...base, look: 'working', unread, gone: ended }).key).toBe(
      'sheet.stand.ended',
    );
    expect(standOf({ ...base, look: 'queued', unread }).key).toBe('sheet.stand.waits');
  });

  it('says waiting, working, its children', () => {
    expect(standOf({ ...base, look: 'queued' }).key).toBe('sheet.stand.waits');
    expect(standOf({ ...base, look: 'queued', agent: null }).key).toBe('sheet.stand.waitsAgent');
    expect(standOf({ ...base, look: 'working', round: 3 }).key).toBe('sheet.stand.workingRound');
    expect(standOf({ ...base, look: 'waiting' }).key).toBe('sheet.stand.kids');
  });

  it('says done, by whom, and discarded', () => {
    expect(standOf({ ...base, look: 'done' }).key).toBe('sheet.stand.doneBy');
    expect(standOf({ ...base, look: 'done', agent: null }).key).toBe('sheet.stand.done');
    // P4-R3-3: a step of yours you closed yourself names you, never the agent before you.
    expect(standOf({ ...base, look: 'done', byYou: true }).key).toBe('sheet.stand.doneByYou');
    expect(standOf({ ...base, look: 'dropped' }).key).toBe('sheet.stand.dropped');
    // Why it was dropped, at the top, when the drop said why.
    expect(standOf({ ...base, look: 'dropped', why: 'No pasa en la versión actual.' })).toEqual({
      key: 'sheet.stand.droppedWhy',
      why: 'No pasa en la versión actual.',
    });
    // An archived board's item waits for nobody: it says where it is.
    expect(standOf({ ...base, look: 'queued', archived: 'Errores' })).toEqual({
      key: 'sheet.stand.archived',
      board: 'Errores',
    });
  });
});

describe('who a stuck item waits for once you took it in hand', () => {
  const kiln = { kind: 'agent', name: 'kiln' } as const;
  const before = [
    ev('transitioned', kiln, { from: 'accepted', to: 'fixing' }, 60),
    ev('claimed', kiln, { holder: 'kiln' }, 59),
  ];
  const stuck = (events: ItemEvent[]) =>
    factsOf(view({ state: 'fixing', turn: 'agent', events }), bug, NOW).agent;

  it('waits for the agent you left it for', () => {
    expect(
      stuck([
        ...before,
        ev('released', you, { holder: 'kiln', cause: 'reassign', next: 'quill' }, 1),
      ]),
    ).toBe('quill');
  });

  it('waits for any agent once you put it back in the queue', () => {
    expect(
      stuck([...before, ev('released', you, { holder: 'kiln', cause: 'restart' }, 1)]),
    ).toBeNull();
  });
});

describe('who an item on a board waits for', () => {
  const kiln = { kind: 'agent', name: 'kiln' } as const;
  const board = { agent: null, round: 2 };

  it('keeps the agent you left a stuck item for, over the step’s any agent', () => {
    const item = view({
      state: 'sinv',
      turn: 'agent',
      events: [
        ev('claimed', kiln, { holder: 'kiln' }, 59),
        ev('released', you, { holder: 'kiln', cause: 'reassign', next: 'quill' }, 1),
      ],
    });
    const f = boardFactsOf(factsOf(item, undefined, NOW), item, board, false);
    expect(f).toMatchObject({ agent: 'quill', left: true, round: 2 });
  });

  it('waits for whoever takes the next step, not the agent that handed it on', () => {
    const inv = { kind: 'agent', name: 'inv-a' } as const;
    const item = view({
      state: 'ssum',
      turn: 'agent',
      events: [ev('transitioned', inv, { from: 'sdig', to: 'ssum' }, 5)],
    });
    const read = factsOf(item, undefined, NOW);
    expect(standAgentOf(read, false)).toBe('inv-a');
    expect(standAgentOf(boardFactsOf(read, item, board, false), true)).toBeNull();
    const step = { agent: 'mender', round: 1 };
    expect(standAgentOf(boardFactsOf(read, item, step, false), true)).toBe('mender');
  });

  it('names who did a closed item’s work, never the agent that landed it last', () => {
    const lander = { kind: 'agent', name: 'lander' } as const;
    const item = view({
      state: 'done',
      turn: 'none',
      events: [ev('transitioned', lander, { from: 'sland', to: 'done' }, 5)],
    });
    // The sheet reads who did it from the server (closedBy.doer) into facts.agent.
    const read = { ...factsOf(item, undefined, NOW), agent: 'impl' };
    expect(standAgentOf(read, false, true)).toBe('impl');
  });

  it('names the holder, else the step’s agent, once no item was left for anyone', () => {
    const held = view({ turn: 'agent', lease: { holder: 'kiln', expiresAt: ago(-5) } });
    expect(boardFactsOf(factsOf(held, undefined, NOW), held, board, false).agent).toBe('kiln');
    const free = view({ turn: 'agent' });
    const step = { agent: 'mender', round: 1 };
    expect(boardFactsOf(factsOf(free, undefined, NOW), free, step, false)).toMatchObject({
      agent: 'mender',
      left: false,
    });
  });
});

describe('who closed it', () => {
  it('names the agent whose move closed it; you, when you did or an agent passed on your decision', () => {
    const handed = ev('transitioned', mender, { from: 'fixing', to: 'verify' }, 30);
    expect(closerOf([handed, ev('transitioned', mender, { from: 'sland', to: 'done' }, 5)])).toBe(
      'Mender',
    );
    expect(
      closerOf([handed, ev('transitioned', you, { from: 'verify', to: 'fixed' }, 5)]),
    ).toBeNull();
    const relayed = ev('transitioned', you, { from: 'verify', to: 'fixed', via: 'Kiln' }, 5);
    expect(closerOf([handed, relayed])).toBeNull();
    expect(closerOf([])).toBeNull();
  });
});

describe('doerOf: who does it, in the details', () => {
  it('names an agent that took the item or moved it, never one that only relayed or created it', () => {
    const relayed = ev(
      'transitioned',
      you,
      { from: 'reported', to: 'dropped', relay: { via: 'claude-a', quote: 'tíralo' } },
      5,
    );
    expect(doerOf('claude-a', [ev('created', mender, {}, 9), relayed])).toBeNull();
    const claimed = ev('claimed', mender, { holder: 'Mender' }, 8);
    expect(doerOf('Mender', [claimed, relayed])).toBe('Mender');
    const handed = ev('transitioned', mender, { from: 'fixing', to: 'verify' }, 7);
    expect(doerOf('Mender', [handed])).toBe('Mender');
    expect(doerOf(null, [handed])).toBeNull();
  });
});
