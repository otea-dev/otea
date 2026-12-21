import { describe, expect, it } from 'vitest';
import { creatures } from '../../src/core/board/testing.ts';
import { optionsSummary, parseOptions } from './options.ts';
import { comparedFiles, counterpartInEarlierRound, roundFiles, roundsOf } from './rounds.ts';
import type { Evidence, ItemEvent, State } from './types.ts';

const agent = { kind: 'agent' as const, name: 'claude-b' };
const you = { kind: 'human' as const, name: 'human' };
const STATES: State[] = [
  { name: 'queued', turn: 'agent' },
  { name: 'in_progress', turn: 'agent' },
  { name: 'review', turn: 'human' },
  { name: 'approved', turn: 'none', closes: 'done' },
  { name: 'dropped', turn: 'none', closes: 'discarded' },
];

let ids = 0;
const moved = (at: string, actor: ItemEvent['actor'], from: string, to: string, extra = {}) => ({
  id: ++ids,
  type: 'transitioned',
  actor,
  at: `2026-11-02T${at}:00.000Z`,
  data: { from, to, ...extra },
});
const file = (id: number, at: string, filename: string, module = 'recording'): Evidence => ({
  id,
  itemId: 'CREA-7',
  role: 'single',
  module,
  kind: 'video',
  filename,
  contentType: 'video/mp4',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: `2026-11-02T${at}:00.000Z`,
  actor: agent,
  channel: 'cli',
});

describe('rounds', () => {
  const events: ItemEvent[] = [
    {
      id: ++ids,
      type: 'created',
      actor: you,
      at: '2026-11-02T08:12:00.000Z',
      data: { state: 'queued' },
    },
    moved('08:30', agent, 'queued', 'in_progress'),
    moved('09:20', agent, 'in_progress', 'review', { reason: 'First pass: 6 frames' }),
    moved('10:02', you, 'review', 'in_progress', { reason: 'Too frantic', channel: 'ui' }),
    moved('11:05', agent, 'in_progress', 'review', { reason: 'Wings at 5 frames' }),
    moved('12:10', you, 'review', 'in_progress', {
      reason: 'Let the body trail',
      via: 'claude-b',
      quote: 'trail it',
    }),
    moved('13:30', agent, 'in_progress', 'review', { reason: 'Body lags the wings' }),
  ];
  const evidence = [
    file(1, '09:00', 'idle_r1.mp4'),
    file(2, '10:50', 'idle_r2.mp4'),
    file(3, '13:29', 'idle_r3.mp4'),
    file(4, '13:29', 'bestiary.md', 'images'),
  ];

  // P5-R3-1: the person's Referencias picture, attached while round 1 was made, counted as round 1's
  // evidence: Comparar paired it with round 2's first picture and listed it «ya no está».
  it('leaves the files the person attached out of every round: they are no agent’s evidence', () => {
    const reference = { ...file(5, '08:40', 'boceto-hoja.png', 'frefs'), actor: you };
    const rounds = roundsOf(events, [reference, ...evidence], STATES);
    expect(rounds.map(({ evidence: files }) => files.map(({ id }) => id))).toEqual([
      [1],
      [2],
      [3, 4],
    ]);
  });

  // D-c73951 (real-n2): the two branch diffs Otea computed, one per handoff, were no round's files, so
  // both read «the branch's diff», told apart only by their commit.
  it('puts the branch diff Otea computed at a handoff in that round', () => {
    const own = (id: number, at: string, filename: string): Evidence => ({
      ...file(id, '00:00', filename, 'diff'),
      createdAt: `2026-11-02T${at}Z`,
      kind: 'diff',
      actor: { kind: 'otea', name: 'otea' },
    });
    const rounds = roundsOf(
      events,
      [
        ...evidence,
        own(21, '09:19:59.999', 'otea-branch-aaaaaaa.diff'),
        own(22, '11:04:59.999', 'otea-branch-bbbbbbb.diff'),
      ],
      STATES,
    );
    expect(rounds.map(({ evidence: files }) => files.map(({ id }) => id))).toEqual([
      [1, 21],
      [2, 22],
      [3, 4],
    ]);
  });

  // The desk's Comparar rondas showed the newest file of each round, whatever their names.
  it('compares on the desk the file of round B with its pair by name in round A', () => {
    const shot = (n: number, at: string, filename: string) => ({
      ...file(n, at, filename, 'shots'),
      kind: 'image' as const,
    });
    const rounds = roundsOf(
      events,
      [
        ...evidence,
        shot(11, '09:00', 'logo-2026-chico.png'),
        shot(12, '09:01', 'comparacion-2026.png'),
        shot(13, '10:50', 'r2-logo-chico.png'),
      ],
      STATES,
    );
    const { a, b } = comparedFiles(rounds[0], rounds[1], 'shots');
    expect([a?.filename, b?.filename]).toEqual(['logo-2026-chico.png', 'r2-logo-chico.png']);
    // One file a round, whatever their names, is still compared.
    const lone = comparedFiles(rounds[1], rounds[2], 'recording');
    expect([lone.a?.filename, lone.b?.filename]).toEqual(['idle_r2.mp4', 'idle_r3.mp4']);
  });

  it('reads one round per agent move into review, its note, files and verdict', () => {
    const rounds = roundsOf(events, evidence, STATES);

    expect(rounds.map(({ n, note }) => [n, note])).toEqual([
      [1, 'First pass: 6 frames'],
      [2, 'Wings at 5 frames'],
      [3, 'Body lags the wings'],
    ]);
    expect(rounds.map(({ evidence: files }) => files.map(({ id }) => id))).toEqual([
      [1],
      [2],
      [3, 4],
    ]);
    expect(rounds[0]?.verdict).toMatchObject({ kind: 'sent-back', reason: 'Too frantic' });
    expect(rounds[1]?.verdict).toMatchObject({
      kind: 'sent-back',
      relayedBy: 'claude-b',
      relayQuote: 'trail it',
    });
    expect(rounds[2]?.verdict).toBeUndefined();
    expect(roundFiles(rounds[2], 'recording').map(({ id }) => id)).toEqual([3]);
  });

  it('ends the rounds with a closing verdict', () => {
    const closed = [...events, moved('14:00', you, 'review', 'approved', { channel: 'ui' })];
    expect(roundsOf(closed, evidence, STATES)[2]?.verdict).toMatchObject({
      kind: 'closed',
      to: 'approved',
      closes: 'done',
    });
  });

  it('has no rounds before the agent first hands it over', () => {
    expect(roundsOf(events.slice(0, 2), evidence, STATES)).toEqual([]);
  });
});

describe('rounds on a board', () => {
  // Criaturas: Concepto (any agent, you review), Animar (kiln, scout reviews), Pulir (you).
  const def = creatures();
  const BOARD: State[] = [
    { name: 'sconcept', turn: 'agent' },
    { name: 'sconcept__review', turn: 'human' },
    { name: 'sanimate', turn: 'agent' },
    { name: 'sanimate__review', turn: 'agent' },
    { name: 'spolish', turn: 'human' },
    { name: 'done', turn: 'none', closes: 'done' },
    { name: 'dropped', turn: 'none', closes: 'discarded' },
  ];
  const pinta = { kind: 'agent' as const, name: 'pinta' };
  const created: ItemEvent = {
    id: ++ids,
    type: 'created',
    actor: you,
    at: '2026-11-02T08:00:00.000Z',
    data: { state: 'sconcept' },
  };
  const handed = moved('09:00', pinta, 'sconcept', 'sconcept__review', { note: 'Dos bocetos' });
  const back = moved('10:00', you, 'sconcept__review', 'sconcept', { reason: 'Más barro' });
  const again = moved('11:00', pinta, 'sconcept', 'sconcept__review', { note: 'Con barro' });
  const approved = moved('12:00', you, 'sconcept__review', 'sanimate', { channel: 'ui' });
  const story = [created, handed, back, again, approved];

  it('reads a handoff note the agent amended while the review waited (P3C-11)', () => {
    const amended: ItemEvent = {
      id: ++ids,
      type: 'handoff_amended',
      actor: pinta,
      at: '2026-11-02T09:05:00.000Z',
      data: { note: 'Dos bocetos y un color' },
    };
    const rounds = roundsOf([created, handed, amended], [], BOARD, { def, step: 'sconcept' });
    expect(rounds.map(({ note }) => note)).toEqual(['Dos bocetos y un color']);
  });

  it('reads each handoff’s note, and an approval as approved, never as sent back', () => {
    const rounds = roundsOf(story, [], BOARD, { def, step: 'sconcept' });
    expect(rounds.map(({ n, note, verdict }) => [n, note, verdict?.kind])).toEqual([
      [1, 'Dos bocetos', 'sent-back'],
      [2, 'Con barro', 'approved'],
    ]);
  });

  it('counts by step as the engine does: the next step starts with no rounds of its own', () => {
    expect(roundsOf(story, [], BOARD, { def, step: 'sanimate' })).toEqual([]);
  });

  it('drops an approval taken back with Deshacer', () => {
    const undo = moved('12:00', you, 'sanimate', 'sconcept__review', { undoes: approved.id });
    const twice = moved('12:01', you, 'sconcept__review', 'sanimate', { channel: 'ui' });
    const rounds = roundsOf([...story, undo, twice], [], BOARD, { def, step: 'sconcept' });
    expect(rounds.map(({ n, verdict }) => [n, verdict?.kind, verdict?.at])).toEqual([
      [1, 'sent-back', back.at],
      [2, 'approved', twice.at],
    ]);
  });

  it('ends a round with the doer’s handoff to an agent reviewer, whose move is its verdict', () => {
    const kiln = { kind: 'agent' as const, name: 'kiln' };
    const scout = { kind: 'agent' as const, name: 'scout' };
    const events = [
      ...story,
      moved('13:00', kiln, 'sanimate', 'sanimate__review', { note: 'Un bucle' }),
      moved('14:00', scout, 'sanimate__review', 'spolish'),
    ];
    const rounds = roundsOf(events, [], BOARD, { def, step: 'sanimate' });
    expect(rounds.map(({ n, by, note, verdict }) => [n, by.name, note, verdict?.kind])).toEqual([
      [1, 'kiln', 'Un bucle', 'approved'],
    ]);
    expect(rounds[0]?.verdict?.actor.name).toBe('scout');
  });

  it('keeps the last step’s rounds once the item is closed', () => {
    const done = moved('13:00', you, 'sconcept__review', 'done', { channel: 'ui' });
    const rounds = roundsOf([created, handed, done], [], BOARD, { def });
    expect(rounds.map(({ n, verdict }) => [n, verdict?.kind])).toEqual([[1, 'closed']]);
  });
});

describe('options', () => {
  const text = `### A · Hard switch at midnight
New key at 00:00; old tokens stop verifying.
+ one key at a time
- logs out every signed-in user

### B · Overlap window (recommended)
Verify with the current and the previous key for 48 h.
+ nobody is logged out
- two keys live for 48 h`;

  it('reads each option with its gains, costs and the recommended one', () => {
    const options = parseOptions(text);
    expect(options).toEqual([
      {
        letter: 'A',
        name: 'Hard switch at midnight',
        summary: 'New key at 00:00; old tokens stop verifying.',
        gains: ['one key at a time'],
        costs: ['logs out every signed-in user'],
        recommended: false,
      },
      {
        letter: 'B',
        name: 'Overlap window',
        summary: 'Verify with the current and the previous key for 48 h.',
        gains: ['nobody is logged out'],
        costs: ['two keys live for 48 h'],
        recommended: true,
      },
    ]);
    expect(optionsSummary(options)).toEqual({ count: 2, recommended: 'B' });
  });

  it('finds no options in text without headings', () => {
    expect(parseOptions('We could do A or B.')).toEqual([]);
  });
});

// The desk gallery compares the picture shown with its version in the round before (P5-R3-17's
// desk side): paired by name as the phone pairs them (the one pairing, #472), never by place.
describe('counterpartInEarlierRound', () => {
  const logo1 = file(1, '10:00', 'logo-chico.png', 'shots');
  const cover1 = file(2, '10:01', 'portada.png', 'shots');
  const cover2 = file(3, '11:00', 'r2-portada.png', 'shots');
  const logo2 = file(4, '11:01', 'logo-chico.png', 'shots');
  const cover3 = file(5, '12:00', 'portada-v3.png', 'shots');
  const roundOf = new Map([
    [1, 1],
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 3],
  ]);
  const all = [logo1, cover1, cover2, logo2, cover3];

  it('pairs the picture shown with its namesake in the round before', () => {
    expect(counterpartInEarlierRound(all, roundOf, cover2)).toEqual({
      before: cover1,
      from: 1,
      to: 2,
    });
    expect(counterpartInEarlierRound(all, roundOf, logo2)).toEqual({
      before: logo1,
      from: 1,
      to: 2,
    });
  });

  it('goes back to the last round before it that has pictures', () => {
    expect(counterpartInEarlierRound(all, roundOf, cover3)).toEqual({
      before: cover2,
      from: 2,
      to: 3,
    });
  });

  it('has nothing to compare in the first round, or off a review', () => {
    expect(counterpartInEarlierRound(all, roundOf, cover1)).toBeUndefined();
    expect(counterpartInEarlierRound(all, new Map(), cover2)).toBeUndefined();
  });

  it('has nothing when no picture of the round before goes with it', () => {
    const other = file(6, '11:02', 'banner-ancho.png', 'shots');
    const rounds = new Map([...roundOf, [6, 2]]);
    expect(counterpartInEarlierRound([...all, other], rounds, other)).toBeUndefined();
  });
});
