import { describe, expect, it } from 'vitest';
import type { FeedEvent } from './activity.ts';
import {
  type AssistantStatus,
  asksOf,
  awayOf,
  blocksOf,
  branchOf,
  cardCounts,
  cardsOf,
  chipOf,
  codeSpans,
  FOLD_CHARS,
  FOLD_LINES,
  fencesOf,
  gluePunctuation,
  isHolding,
  type Message,
  mergeMessages,
  otherKind,
  piecesOf,
  progressOf,
  quotedSnippet,
  rowsOf,
  splitQuestion,
  splitReply,
  turnAt,
  turnsOf,
} from './conversation.ts';
import { hitsOf } from './conversation-search.ts';
import { ago, item, NOW } from './derive/fixtures.ts';
import { setLanguage, t } from './i18n/i18n.ts';
import { lastActOf, orbStateOf } from './orb/orb-state.ts';
import type { Item } from './types.ts';

let seq = 0;
function say(o: Partial<Message> & { author: Message['author'] }): Message {
  seq += 1;
  const id = o.id ?? seq;
  return {
    id,
    by: o.author === 'person' ? 'you' : 'quill',
    text: 'hello',
    at: ago(60),
    replyTo: null,
    root: id,
    kind: null,
    kindBy: null,
    links: [],
    // What a turn links is, unless a test says otherwise, what it made.
    made: o.links ?? [],
    attachments: [],
    delivery: o.author === 'person' ? 'read' : null,
    readAt: null,
    options: [],
    recommended: null,
    action: null,
    unverified: false,
    optionText: [],
    closed: null,
    choice: null,
    heardAt: null,
    context: null,
    kindNews: false,
    ...o,
  };
}

const listening: AssistantStatus = { name: 'quill', state: 'listening', since: null, pending: 0 };
const offline: AssistantStatus = {
  name: 'quill',
  state: 'offline',
  since: ago(300),
  pending: 2,
};

const byId = (...items: Item[]) => new Map(items.map((each) => [each.id, each]));

describe('the conversation worked into turns', () => {
  it('groups a person message and the replies that answer it into one turn, in order', () => {
    const ask = say({ id: 1, author: 'person' });
    const answer = say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      kind: 'request',
      links: ['CAM-1'],
    });
    const next = say({ id: 3, author: 'person' });
    const turns = turnsOf([next, answer, ask]);
    // Messages come in any order; the turns come in the order they began.
    expect(turns.map((turn) => turn.root)).toEqual([1, 3]);
    expect(turns[0]?.person.map((m) => m.id)).toEqual([1]);
    expect(turns[0]?.replies.map((m) => m.id)).toEqual([2]);
    expect(turns[0]).toMatchObject({ kind: 'request', links: ['CAM-1'], waits: null });
  });

  it('keeps the newest copy of a message when pages overlap', () => {
    const read = say({ id: 5, author: 'person', delivery: 'read' });
    const stale = { ...read, delivery: 'pending' as const };
    expect(mergeMessages([stale], [read]).map((m) => m.delivery)).toEqual(['read']);
    expect(mergeMessages([say({ id: 9, author: 'person' })], [read]).map((m) => m.id)).toEqual([
      5, 9,
    ]);
  });
});

describe('the thread in time', () => {
  // The assistant's news arrive as messages of their own and stand where they were said, below
  // what the person wrote since; a reply to an older message says which one it answers.
  it('lists every message once, in the order it was said, whatever turn it belongs to', () => {
    const messages = [
      say({ id: 1, author: 'person', text: 'Armá el tablero' }),
      say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Hecho.' }),
      say({ id: 3, author: 'person', text: '¿Y los reintentos?' }),
      say({ id: 4, author: 'assistant', replyTo: 3, root: 3, text: 'Mejor con backoff.' }),
      say({ id: 5, author: 'assistant', replyTo: 1, root: 1, text: 'CAM-1 está listo.' }),
      say({ id: 6, author: 'assistant', text: 'CAM-2 espera tu revisión.', links: ['CAM-2'] }),
    ];
    const rows = rowsOf(messages, turnsOf(messages));

    expect(rows.map((row) => row.message.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.map((row) => row.type)).toEqual([
      'person',
      'reply',
      'person',
      'reply',
      'reply',
      'reply',
    ]);
    // Only a reply that is not right after the message it answers names it.
    expect(rows.map((row) => (row.type === 'reply' ? (row.answers?.id ?? null) : null))).toEqual([
      null,
      null,
      null,
      null,
      1,
      null,
    ]);
    // The first reply of a turn carries its kind and its branch; a later one does not.
    expect(rows.map((row) => (row.type === 'reply' ? row.head : null))).toEqual([
      null,
      true,
      null,
      true,
      false,
      true,
    ]);
  });

  it('shows what the person chose as its own row, and a question as open until they speak after it', () => {
    const question = say({
      id: 2,
      author: 'assistant',
      text: '¿Lo anoto?',
      options: ['Anotarlo', 'Dejarlo'],
      recommended: 1,
    });
    const asked = [say({ id: 1, author: 'person' }), question];
    const open = rowsOf(asked, turnsOf(asked));
    expect(open.at(-1)).toMatchObject({ type: 'reply', question: 'open' });

    const chose = say({
      id: 3,
      author: 'person',
      replyTo: 2,
      text: 'Dejarlo',
      choice: { mode: 'option', option: 2, about: null, asked: null },
    });
    const answered = rowsOf([question, chose], turnsOf([question, chose]));
    expect(answered.map((row) => row.type)).toEqual(['reply', 'choice']);
    expect(answered[0]).toMatchObject({ question: 'answered' });

    // What they chose on an agent's question about an item is a trace: it answers no question of
    // the assistant's, and the assistant is not thinking about it.
    const trace = say({
      id: 4,
      author: 'person',
      text: 'Con musgo',
      choice: { mode: 'option', option: 2, about: 'CAM-12', asked: '¿Liso o con musgo?' },
    });
    const after = rowsOf([question, trace], turnsOf([question, trace]));
    expect(after[0]).toMatchObject({ question: 'open' });
    expect(turnsOf([trace])[0]?.waits).toBeNull();
  });

  // Each question is answered by a reply to it: another question stays open when the person
  // answers one, or says something else.
  it('keeps each question open until a reply to that one, whatever else was said', () => {
    const one = say({ id: 2, author: 'assistant', text: '¿Uno?', options: ['Sí', 'No'] });
    const two = say({ id: 3, author: 'assistant', text: '¿Dos?', options: ['Sí', 'No'] });
    const tapTwo = say({
      id: 4,
      author: 'person',
      replyTo: 3,
      text: 'Sí',
      choice: { mode: 'option', option: 1, about: null, asked: null },
    });
    const free = say({ id: 5, author: 'person', text: 'otra cosa' });

    const rows = rowsOf([one, two, tapTwo, free], turnsOf([one, two, tapTwo, free]));

    expect(rows.flatMap((row) => (row.type === 'reply' ? [row.question] : []))).toEqual([
      'open',
      'answered',
    ]);
  });
});

describe('the assistant thinking', () => {
  it('knows a message was heard the moment the wait returned it, before it was read', () => {
    const [turn] = turnsOf([
      say({ id: 1, author: 'person', delivery: 'pending', heardAt: ago(1) }),
    ]);
    expect(turn?.waits).toBe('reading');
    expect(progressOf(turn ? [turn] : [], listening, [])?.root).toBe(1);
  });

  it('holds the turn it read and has not answered, only while it is there', () => {
    const turns = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read' }),
      say({ id: 2, author: 'assistant', replyTo: 1, root: 1 }),
      say({ id: 3, author: 'person', delivery: 'read' }),
    ]);
    expect(progressOf(turns, listening, [])?.root).toBe(3);
    // Offline nothing is thinking: the banner says it is away.
    expect(progressOf(turns, offline, [])).toBeUndefined();
    expect(progressOf(turns, null, [])).toBeUndefined();
  });

  it('is never thinking while it listens: a read message it left unanswered is not held', () => {
    const turns = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read', readAt: ago(1), heardAt: ago(1) }),
    ]);
    const now = NOW - 50_000;
    // Its wait brings the message back within seconds: nothing says «pensando…» meanwhile.
    expect(progressOf(turns, listening, [], now)).toBeUndefined();
    // Still here a while later, nobody holds it: the desk says it has not answered.
    expect(progressOf(turns, listening, [], NOW)?.root).toBe(1);
  });

  // Field study 5, V4: the assistant made the items and answered elsewhere; the desk kept saying it
  // had not answered, under a turn the wait itself counts as answered.
  it('never says it has not answered a turn the assistant made items from', () => {
    const [turn] = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read', readAt: ago(5), heardAt: ago(5) }),
      say({ id: 2, author: 'person', delivery: 'read', readAt: ago(5), links: ['CAM-1'], root: 1 }),
    ]);
    // The turn stays open for the desk until a reply, but it is over once the assistant is back in
    // its wait after its last act (the heard time stands in for it here).
    expect(turn?.waits).toBe('reading');
    const made: FeedEvent = {
      id: 1,
      itemId: 'CAM-1',
      type: 'created',
      actor: { kind: 'agent', name: 'quill' },
      at: ago(5),
      data: {},
    };
    expect(progressOf(turn ? [turn] : [], listening, [made], NOW)).toBeUndefined();
    // Not in its wait and quiet for minutes: what it says is what it made, never «not answered».
    const connected: AssistantStatus = { ...listening, state: 'connected' };
    expect(progressOf(turn ? [turn] : [], connected, [made], NOW)).toMatchObject({
      made: ['CAM-1'],
      silent: true,
    });
  });

  // D-a05c81 (real-n2 round 2): the assistant kept talking (notices and answers of its own, each its
  // own turn) and «has not answered yet» stayed at the foot of Talk for an hour under its words.
  it('says it has not answered only while it has said nothing since the person’s last message', () => {
    const silent = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read', readAt: ago(30), heardAt: ago(30) }),
    ]);
    expect(progressOf(silent, listening, [], NOW)?.root).toBe(1);
    const spoke = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read', readAt: ago(30), heardAt: ago(30) }),
      say({ id: 2, author: 'assistant', text: 'CAM-3 is back in review' }),
      say({ id: 3, author: 'assistant', text: 'Merged' }),
    ]);
    expect(spoke.find((turn) => turn.root === 1)?.waits).toBe('reading');
    expect(progressOf(spoke, listening, [], NOW)).toBeUndefined();
    // A newer message of the person's is the one that waits, and it has no answer after it.
    const again = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read', readAt: ago(30), heardAt: ago(30) }),
      say({ id: 2, author: 'assistant', text: 'Merged' }),
      say({ id: 3, author: 'person', delivery: 'read', readAt: ago(5), heardAt: ago(5) }),
    ]);
    expect(progressOf(again, listening, [], NOW)?.root).toBe(3);
  });

  it('is not thinking about a message it has not read, nor one it answered', () => {
    const pending = turnsOf([say({ id: 1, author: 'person', delivery: 'pending' })]);
    expect(pending[0]?.waits).toBe('pending');
    expect(progressOf(pending, listening, [])).toBeUndefined();
    const answered = turnsOf([
      say({ id: 1, author: 'person', delivery: 'read' }),
      say({ id: 2, author: 'assistant', replyTo: 1, root: 1 }),
    ]);
    expect(progressOf(answered, listening, [])).toBeUndefined();
  });

  it('says since when it is away, and nothing while it is there', () => {
    expect(awayOf(offline)).toEqual({ since: offline.since });
    expect(awayOf(listening)).toBeNull();
    expect(awayOf(null)).toBeNull();
  });
});

// B3: the mark, the header and the thread read one judgement (`progressOf`) over the measured
// timeline: taken at 0, items made at 11 s, 55 s and 115 s, the reply at 130 s.
describe('the stretch while the assistant makes items', () => {
  const at = (s: number) => new Date(NOW + s * 1000).toISOString();
  const act = (id: string, s: number): FeedEvent => ({
    id: s,
    itemId: id,
    type: 'created',
    actor: { kind: 'agent', name: 'quill' },
    at: at(s),
    data: {},
  });
  const feed = [act('PEN-1', 11), act('PEN-2', 55), act('PEN-3', 115)];
  const connected: AssistantStatus = { ...listening, state: 'connected' };
  const turnsAt = (s: number, extra: Message[] = []) => {
    const made = ['PEN-1', 'PEN-2', 'PEN-3'].filter(
      (_, n) => Date.parse(at(s)) >= NOW + [11, 55, 115][n]! * 1000,
    );
    return turnsOf([
      say({ id: 1, author: 'person', heardAt: at(0), readAt: at(2), at: at(-1), links: made }),
      ...extra,
    ]);
  };
  const seen = (s: number, assistant: AssistantStatus, extra: Message[] = []) => {
    const progress = progressOf(turnsAt(s, extra), assistant, feed, NOW + s * 1000);
    return {
      made: progress?.made.length ?? null,
      holding: isHolding(progress),
      orb: orbStateOf({
        assistant,
        asked: 0,
        thinking: isHolding(progress),
        actedAt: lastActOf(
          feed.filter((e) => Date.parse(e.at) <= NOW + s * 1000),
          'quill',
        ),
        unreachable: false,
        now: NOW + s * 1000,
      }),
    };
  };

  it('holds from taken to reply: the mark never falls back to listening between two acts', () => {
    for (const s of [5, 30, 60, 100, 125]) {
      const moment = seen(s, connected);
      expect(moment.holding, `at ${s}s`).toBe(true);
      expect(['thinking', 'acting'], `at ${s}s`).toContain(moment.orb);
    }
    expect([
      seen(30, connected).made,
      seen(100, connected).made,
      seen(125, connected).made,
    ]).toEqual([1, 2, 3]);
    const reply = say({ id: 2, author: 'assistant', replyTo: 1, root: 1, at: at(130) });
    expect(seen(131, connected, [reply])).toMatchObject({ holding: false });
  });

  it('is not ended by a short acknowledgement said as news', () => {
    const ack = say({ id: 3, author: 'assistant', text: 'Voy con eso', at: at(8) });
    expect(seen(40, connected, [ack]).holding).toBe(true);
    // And the acknowledgement alone does not hold it for ever either.
    const alone = turnsOf([
      say({ id: 1, author: 'person', heardAt: at(0), readAt: at(2), at: at(-1) }),
      ack,
    ]);
    expect(progressOf(alone, connected, [], NOW + (8 + 5 * 60) * 1000)).toBeUndefined();
  });

  it('ends on the clock after the last act, never by a wait that may run in the background', () => {
    // In its wait right after the last act: still working (a background wait is no end).
    expect(seen(125, listening).holding).toBe(true);
    // In its wait and quiet for two minutes: over, with no notice.
    expect(seen(115 + 125, listening).holding).toBe(false);
    // Not in its wait and quiet for four minutes: it went quiet, and the row says what it made.
    const quiet = progressOf(turnsAt(115 + 250), connected, feed, NOW + (115 + 250) * 1000);
    expect(quiet).toMatchObject({ silent: true, made: ['PEN-1', 'PEN-2', 'PEN-3'] });
  });
});

// Field study 3 (S4): without background subagents the assistant pastes the text of each session to
// open in its message; one block of plain text with no Copy, 2470 px on the phone. A fenced block
// under its number is a text to copy.
describe('texts to paste, in fenced blocks', () => {
  const text = [
    'Abre 2 sesiones más.',
    '1. Trabajador de Cambios: pega esto en una sesión nueva.',
    '```',
    'Eres un trabajador del tablero Cambios.',
    '1. Declara tu perfil: `otea profile`.',
    '```',
    '2. Refinador:',
    '```text',
    'Eres el refinador.',
    '```',
  ].join('\n');

  it('takes each numbered block out of the words, with its number and the line above as caption', () => {
    const { rest, blocks } = blocksOf(text);
    expect(blocks).toEqual([
      {
        number: 1,
        caption: 'Trabajador de Cambios: pega esto en una sesión nueva.',
        text: 'Eres un trabajador del tablero Cambios.\n1. Declara tu perfil: `otea profile`.',
      },
      { number: 2, caption: 'Refinador:', text: 'Eres el refinador.' },
    ]);
    expect(rest).toBe('Abre 2 sesiones más.');
  });

  it('leaves a text with no fence, or a fence that never closes, as it is', () => {
    expect(blocksOf('Hola.\nOtra línea.')).toEqual({ rest: 'Hola.\nOtra línea.', blocks: [] });
    const open = 'Hola.\n```\nsin cierre';
    expect(blocksOf(open)).toEqual({ rest: open, blocks: [] });
  });

  // A snippet in an ordinary reply is a code block of that reply, not a text to paste.
  it('leaves a fenced snippet of an ordinary reply in its words', () => {
    const reply = 'Corre esto y dime qué sale:\n```\nnpm test\n```\nSi falla, avísame.';
    expect(blocksOf(reply)).toEqual({ rest: reply, blocks: [] });
    // A caption that is only a number is not a numbered line of words either.
    const noCaption = 'Abre 2 sesiones.\n```\nEres el refinador.\n```';
    expect(blocksOf(noCaption).blocks).toEqual([]);
  });

  it('keeps a fence inside a longer fence as the text of the block', () => {
    const nested = [
      '1. Trabajador:',
      '````',
      'Usa esto:',
      '```',
      'otea next',
      '```',
      'Fin.',
      '````',
    ];
    expect(blocksOf(nested.join('\n'))).toEqual({
      rest: '',
      blocks: [{ number: 1, caption: 'Trabajador:', text: 'Usa esto:\n```\notea next\n```\nFin.' }],
    });
  });

  it('draws the code of an ordinary reply apart from its words', () => {
    expect(fencesOf('Corre esto:\n```sh\nnpm test\n```\nListo.')).toEqual([
      { code: false, text: 'Corre esto:' },
      { code: true, text: 'npm test' },
      { code: false, text: 'Listo.' },
    ]);
    expect(fencesOf('Solo palabras.')).toEqual([{ code: false, text: 'Solo palabras.' }]);
  });
});

describe('a question leading its card', () => {
  it('takes the last sentence that ends in a question mark, with the rest as its context', () => {
    const reply = splitQuestion(
      'Aprobaste el arreglo. No hay remoto, así que solo uno a main en tu copia. ¿La integro?',
    );
    expect(reply.lead).toBe('¿La integro?');
    expect(reply.rest).toBe(
      'Aprobaste el arreglo. No hay remoto, así que solo uno a main en tu copia.',
    );
    expect(reply.folds).toBe(true);
  });

  it('starts at the inverted mark when the question shares its sentence with a statement', () => {
    expect(splitQuestion('Ya probé el modo oscuro y se ve bien ¿lo sigo con el menú?').lead).toBe(
      '¿lo sigo con el menú?',
    );
  });

  // D-214272: «CAM-2: ¿qué importe…?» led with the question in lowercase and the label «CAM-2:» loose
  // under it, folded as if it were context.
  it('drops a lone label before the question and begins the question as a sentence', () => {
    expect(splitQuestion('CAM-2: ¿qué importe en pesos muestro en el carrito?')).toEqual({
      lead: '¿Qué importe en pesos muestro en el carrito?',
      rest: '',
      folds: false,
    });
  });

  it('keeps the usual lead when the question is the first sentence, or there is none', () => {
    expect(splitQuestion('¿Corto el menú? Es largo.')).toEqual(
      splitReply('¿Corto el menú? Es largo.'),
    );
    expect(splitQuestion('Elegí cómo seguir.')).toEqual(splitReply('Elegí cómo seguir.'));
  });

  // s-real2 D-995717: «(e.g. ?limit=500) do?» ended the sentence at «e.g.», so the card led with the
  // tail «?limit=500) do?». An abbreviation right after an opening bracket is no end of sentence.
  it('does not end a sentence at an abbreviation inside brackets', () => {
    const asked = 'what should a limit above the max of 100 (e.g. ?limit=500) do?';
    expect(splitQuestion(`GET /bookings pagination: ${asked}`).lead).toBe(
      `GET /bookings pagination: ${asked}`,
    );
    expect(splitReply('Pick one (p. ej. the first) and go on. Then rest.').lead).toBe(
      'Pick one (p. ej. the first) and go on.',
    );
  });
});

describe('a reply folding', () => {
  // The first sentence does not end at the number of a list item.
  it('does not split a line after a bare number', () => {
    expect(splitReply('1. Declara tu perfil con otea profile.').lead).toBe(
      '1. Declara tu perfil con otea profile.',
    );
    expect(splitReply('Hay 3. Luego sigue.').lead).toBe('Hay 3. Luego sigue.');
  });

  it('leads with its first line and keeps a short rest open', () => {
    expect(splitReply('Done.\nOne more thing.')).toEqual({
      lead: 'Done.',
      rest: 'One more thing.',
      folds: false,
    });
    expect(splitReply('Only a line').rest).toBe('');
  });

  it('folds a rest that is long in lines or in characters', () => {
    const lines = splitReply(['Lead', 'a', 'b', 'c', 'd', 'e'].join('\n'));
    expect(lines.folds).toBe(true);
    const chars = splitReply(`Lead\n${'x'.repeat(FOLD_CHARS + 1)}`);
    expect(chars.folds).toBe(true);
    expect(splitReply(`Lead\n${'x'.repeat(FOLD_CHARS)}`).folds).toBe(false);
  });

  // The assistant's rule (M4, its role text): the conclusion, then at most 3 short lines. The page
  // shows exactly that much and folds the first line over it.
  it('keeps what the assistant rule allows, a line and 3 short ones, and folds a fourth', () => {
    const short = 'x'.repeat(70);
    expect(FOLD_LINES).toBe(3);
    expect(splitReply(['Lead', short, short, short].join('\n')).folds).toBe(false);
    expect(splitReply(['Lead', short, short, short, short].join('\n')).folds).toBe(true);
  });

  // A reply that is one long paragraph is no headline: only its first sentence is set in the serif
  // conclusion style, the rest is body text (and folds when it is long).
  it('takes only the first sentence of a one-paragraph reply as the conclusion', () => {
    const paragraph =
      'Lo anoté en Cambios. Ya lo tomó un trabajador y está probando a 390 px. Te aviso cuando haya algo para revisar, que no debería tardar mucho.';
    const reply = splitReply(paragraph);
    expect(reply.lead).toBe('Lo anoté en Cambios.');
    expect(reply.rest).toBe(
      'Ya lo tomó un trabajador y está probando a 390 px. Te aviso cuando haya algo para revisar, que no debería tardar mucho.',
    );
    expect(reply.folds).toBe(false);
    const longer = splitReply(`${paragraph} ${paragraph} ${paragraph}`);
    expect(longer.lead).toBe('Lo anoté en Cambios.');
    expect(longer.folds).toBe(true);
  });

  it('does not end a sentence at an abbreviation, a version or a path', () => {
    expect(
      splitReply('Usa p. ej. el modo oscuro, v1.2 de change/CHA-5.x. Después sigo.').lead,
    ).toBe('Usa p. ej. el modo oscuro, v1.2 de change/CHA-5.x.');
    expect(splitReply('Mira e.g. esto y aquello. Luego más.').lead).toBe(
      'Mira e.g. esto y aquello.',
    );
  });

  // Pilot 1 (a2): a headline cut mid-sentence with «…» left its last words falling to the body. A
  // first sentence that is too long is split where its thought turns, or it stays whole. Owner
  // decision (D-7102b5, D-0d8ceb): the cut at that turn carries a continuation mark, «…», where the
  // comma was, so the headline does not read as finished.
  it('splits a first sentence that is too long where a clause ends, and marks the cut with «…»', () => {
    const sentence =
      'Revisé el cambio de la barra fija en los tres anchos de pantalla que pediste, pero el botón Aprobar sigue quedando tapado cuando el teclado del celular está abierto.';
    const reply = splitReply(`${sentence} Fin.`);
    expect(reply.lead).toBe(
      'Revisé el cambio de la barra fija en los tres anchos de pantalla que pediste…',
    );
    expect(reply.lead.length).toBeLessThanOrEqual(141);
    // Nothing is lost but the comma it turned on, which the mark replaces.
    expect(`${reply.lead.replace(/…$/, '')}, ${reply.rest}`.replace(/\s+/g, ' ')).toBe(
      `${sentence} Fin.`,
    );
  });

  it('keeps a long first sentence whole when no clause ends inside it', () => {
    const wall = `${'palabra '.repeat(40).trim()}. Fin.`;
    const reply = splitReply(wall);
    expect(reply.lead).toBe(`${'palabra '.repeat(40).trim()}.`);
    expect(reply.lead).not.toContain('…');
    expect(reply.rest).toBe('Fin.');
  });

  it('does not count the blank lines between paragraphs as lines', () => {
    expect(splitReply('Lead\n\nOne.\n\nTwo.\n\nThree.').folds).toBe(false);
    expect(splitReply('Lead\n\nOne.\n\nTwo.\n\nThree.\n\nFour.').folds).toBe(true);
  });
});

describe('plain words with ids and links', () => {
  it('links the ids of this project and web addresses, and leaves the rest as it was', () => {
    const pieces = piecesOf('See CAM-12 and ZZ-9 at https://otea.dev/x.', new Set(['CAM-12']));
    expect(pieces).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'item', id: 'CAM-12' },
      { kind: 'text', text: ' and ZZ-9 at ' },
      { kind: 'url', url: 'https://otea.dev/x' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('keeps a branch name whole: an item id inside it is not a link', () => {
    const pieces = piecesOf(
      'Subí change/CHA-5-undo-delete-v2 y CHA-5 sigue en curso.',
      new Set(['CHA-5']),
    );
    expect(pieces).toEqual([
      { kind: 'text', text: 'Subí change/CHA-5-undo-delete-v2 y ' },
      { kind: 'item', id: 'CHA-5' },
      { kind: 'text', text: ' sigue en curso.' },
    ]);
  });

  // H3 (field study 4, U4): «(carpeta CAM-5)» named the test folder, which happens to be called as
  // the item, and linked to the item right in an instruction to close processes by hand.
  it('does not link an id that names a folder or a path', () => {
    const known = new Set(['CAM-5']);
    expect(piecesOf('Cierra lo abierto (carpeta CAM-5).', known)).toEqual([
      { kind: 'text', text: 'Cierra lo abierto (carpeta CAM-5).' },
    ]);
    expect(piecesOf('Delete the folder CAM-5 first, then CAM-5 again.', known)).toEqual([
      { kind: 'text', text: 'Delete the folder CAM-5 first, then ' },
      { kind: 'item', id: 'CAM-5' },
      { kind: 'text', text: ' again.' },
    ]);
  });

  it('leaves a sentence’s punctuation and a closing parenthesis out of an address', () => {
    for (const end of ['.', ',', ';', ':', '!', '?', '.)', '?!']) {
      const [, url, rest] = piecesOf(`(ver https://otea.dev/a?b=1${end}`, new Set());
      expect(url).toEqual({ kind: 'url', url: 'https://otea.dev/a?b=1' });
      expect(rest).toEqual({ kind: 'text', text: end });
    }
    // An address that ends in a word keeps all of it.
    expect(piecesOf('https://otea.dev/a-b_c/', new Set())).toEqual([
      { kind: 'url', url: 'https://otea.dev/a-b_c/' },
    ]);
  });
});

// R2 (field study 4, V2 and V4): a «(CAM-1)» broke at the line's end and left a lone «)» or «(»,
// and the assistant's `commands` showed their backticks as written.
describe('a quoted snippet', () => {
  it('leaves the backticks out, so a cut in a code span never shows one with no mate', () => {
    const said = 'Resúmeme qué me espera hoy y corre `otea pending` si hace falta, por favor.';
    const snippet = quotedSnippet(said, 40);
    expect(snippet).not.toContain('`');
    expect(snippet).toContain('corre otea');
  });

  // Field study 5 (D2): «Lo que salió» showed «corre `otea pending` si hace falta» in its cards, a
  // preview, with the backticks as written, in the serif.
  it('is what the cards of «Lo que salió» and a search hit show, never the backticks', () => {
    const person = say({
      author: 'person',
      text: 'Resúmeme qué me espera hoy y corre `otea pending` si hace falta.',
      kind: 'consultation',
    });
    const reply = say({
      author: 'assistant',
      replyTo: person.id,
      root: person.id,
      kind: 'consultation',
      text: 'Corrí `otea pending`: te esperan 2 revisiones.',
    });
    const [card] = cardsOf(turnsOf([person, reply]), new Map(), NOW);
    expect(card?.title).toBe('Resúmeme qué me espera hoy y corre otea pending si hace falta.');
    expect(card?.answer).toBe('Corrí otea pending: te esperan 2 revisiones.');
    expect(hitsOf([person])[0]?.text).not.toContain('`');
  });
});

describe('plain words: punctuation that holds to a link, and code spans', () => {
  it('holds the opening and closing marks to the id or address they surround', () => {
    const known = new Set(['CAM-1', 'CAM-2']);
    expect(gluePunctuation(piecesOf('Listo (CAM-1), y también «CAM-2». Fin', known))).toEqual([
      { kind: 'text', text: 'Listo ' },
      { kind: 'item', id: 'CAM-1', open: '(', close: '),' },
      { kind: 'text', text: ' y también ' },
      { kind: 'item', id: 'CAM-2', open: '«', close: '».' },
      { kind: 'text', text: ' Fin' },
    ]);
    // A mark that stands alone, away from a link, stays where it was.
    expect(gluePunctuation(piecesOf('Sin enlaces (ni uno).', known))).toEqual([
      { kind: 'text', text: 'Sin enlaces (ni uno).' },
    ]);
  });

  it('sets a `command` between backticks as code, leaves a lone backtick, and keeps ids in code as code', () => {
    expect(codeSpans('Corre `npm test` y luego `otea pending`.')).toEqual([
      { code: false, text: 'Corre ' },
      { code: true, text: 'npm test' },
      { code: false, text: ' y luego ' },
      { code: true, text: 'otea pending' },
      { code: false, text: '.' },
    ]);
    expect(codeSpans('Un ` suelto y nada más')).toEqual([
      { code: false, text: 'Un ` suelto y nada más' },
    ]);
    expect(codeSpans('Mira `CAM-1`')).toEqual([
      { code: false, text: 'Mira ' },
      { code: true, text: 'CAM-1' },
    ]);
  });
});

describe('what a request produced', () => {
  const working = item({
    id: 'CAM-12',
    title: 'La barra fija tapa Aprobar',
    turn: 'agent',
    lease: { holder: 'worker', expiresAt: new Date(NOW + 600_000).toISOString() },
  });
  const queued = item({ id: 'CAM-13', title: 'Test visual', turn: 'agent' });
  const asking = item({
    id: 'CAM-14',
    title: 'Tablet',
    turn: 'human',
    asks: { question: 1, by: 'worker', text: '¿Tablet?', at: ago(3), options: ['Sí', 'No'] },
  });
  const done = item({ id: 'CAM-15', title: 'Listo', turn: 'none', closes: 'done' });

  it('shows each item with the look its node has now and the word of its state', () => {
    const items = byId(working, queued, asking, done);
    expect(chipOf('CAM-12', items, NOW)).toMatchObject({
      look: 'working',
      state: 'hablar.st.working',
      agent: 'worker',
    });
    expect(chipOf('CAM-13', items, NOW)).toMatchObject({
      look: 'queued',
      state: 'hablar.st.queued',
    });
    expect(chipOf('CAM-14', items, NOW)).toMatchObject({
      look: 'yours',
      state: 'hablar.st.asks',
      asks: true,
    });
    expect(chipOf('CAM-15', items, NOW)).toMatchObject({ look: 'done', state: 'hablar.st.done' });
    // A board draft has no item behind it yet.
    expect(chipOf('DOC', items, NOW)).toMatchObject({ look: null, state: 'hablar.st.draft' });
  });

  // U4 and U1 (field study 4): a set-aside item read «en cola», an approved one read as if it were
  // done or still queued, and one taken back after a conflict said nothing of why.
  it('says set aside, approved and not landed, and back after a conflict, never queued', () => {
    const aside = item({
      id: 'CAM-16',
      turn: 'agent',
      setAside: { by: 'worker', at: ago(5) },
    });
    const landing = item({ id: 'CAM-17', turn: 'agent', landing: true });
    const bounced = item({
      id: 'CAM-18',
      turn: 'agent',
      bounced: { by: 'worker', at: ago(5), reason: 'conflicts with CAM-17' },
    });
    const items = byId(aside, landing, bounced);

    expect(chipOf('CAM-16', items, NOW).state).toBe('hablar.st.aside');
    expect(chipOf('CAM-17', items, NOW).state).toBe('hablar.st.landing');
    expect(chipOf('CAM-18', items, NOW).state).toBe('hablar.st.bounced');
    // A return Otea knows nothing more of is never worded as a conflict.
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      expect(t('hablar.st.bounced')).not.toMatch(/conflict/i);
      expect(t('toca.sub.bounced')).not.toMatch(/conflict/i);
      expect(t('sheet.dipBounced', { n: 2 })).not.toMatch(/conflict/i);
    }
    setLanguage('en');
  });

  // rc18 t05 F5/F2: an approved item whose request was rewritten after the approval is not «aprobado
  // · falta integrar» with the new words, and one taken back because of it did not come back for a
  // conflict.
  it('says the approval is of the earlier request, and that a return was no conflict', () => {
    const changed = item({
      id: 'CAM-30',
      turn: 'agent',
      landing: true,
      changedAfterApproval: { by: 'sol', at: ago(5) },
    });
    const returned = item({
      id: 'CAM-31',
      turn: 'agent',
      bounced: { by: 'worker', at: ago(5), reason: 'cambió de opinión', cause: 'request' },
    });
    const noted = item({
      id: 'CAM-32',
      turn: 'agent',
      bounced: { by: 'worker', at: ago(5), reason: null, cause: 'note' },
    });
    const items = byId(changed, returned, noted);

    expect(chipOf('CAM-30', items, NOW).state).toBe('hablar.st.landingChanged');
    expect(chipOf('CAM-31', items, NOW).state).toBe('hablar.st.bouncedRequest');
    expect(chipOf('CAM-32', items, NOW).state).toBe('hablar.st.bouncedNote');
    const both = item({
      id: 'CAM-33',
      turn: 'agent',
      bounced: { by: 'worker', at: ago(5), reason: null, cause: 'requestNote' },
    });
    expect(chipOf('CAM-33', byId(both), NOW).state).toBe('hablar.st.bouncedRequestNote');
  });

  // R3: an approval that overlaps one still to land says what it waits for, and one whose agent
  // merges main after it landed is no bounce.
  it('names what an approved item waits for, and says it catches up, never back after a conflict', () => {
    const waits = item({
      id: 'CAM-19',
      turn: 'agent',
      landing: true,
      landsAfter: { first: 'CAM-17', text: 'waits', overlap: true },
    });
    const queue = item({
      id: 'CAM-20',
      turn: 'agent',
      landing: true,
      landsAfter: { first: 'CAM-17', text: 'lands after' },
    });
    const merging = item({ id: 'CAM-21', turn: 'agent', merging: { after: ['CAM-17'] } });
    const items = byId(waits, queue, merging);

    expect(chipOf('CAM-19', items, NOW)).toMatchObject({
      state: 'hablar.st.waits',
      first: 'CAM-17',
    });
    expect(chipOf('CAM-20', items, NOW).state).toBe('hablar.st.landing');
    expect(chipOf('CAM-21', items, NOW).state).toBe('hablar.st.merging');
  });

  // The request changing after the approval is a warning about what was approved: the wait for the
  // item ahead never hides it (one order for every surface, core/board/landing-state.ts).
  it('says the request changed after the approval even while the item waits to land', () => {
    const both = item({
      id: 'CAM-40',
      turn: 'agent',
      landing: true,
      changedAfterApproval: { by: 'sol', at: ago(5) },
      landsAfter: { first: 'CAM-17', text: 'waits', overlap: true },
    });

    expect(chipOf('CAM-40', byId(both), NOW).state).toBe('hablar.st.landingChanged');
  });

  it('lists the chips in the order the assistant linked them, and the questions that wait', () => {
    const items = byId(working, queued, asking);
    const [turn] = turnsOf([
      say({ id: 1, author: 'person' }),
      say({
        id: 2,
        author: 'assistant',
        replyTo: 1,
        root: 1,
        kind: 'request',
        links: ['CAM-13', 'CAM-12', 'CAM-14'],
      }),
    ]);
    if (!turn) throw new Error('no turn');
    expect(branchOf(turn, items, NOW).map((chip) => chip.id)).toEqual([
      'CAM-13',
      'CAM-12',
      'CAM-14',
    ]);
    expect(asksOf(turn, items).map((each) => each.id)).toEqual(['CAM-14']);
  });
});

describe('what came out, in cards', () => {
  const items = byId(
    item({ id: 'CAM-12', turn: 'human', asks: { question: 1, by: 'w', text: '?', at: ago(1) } }),
    item({ id: 'CAM-13', turn: 'agent' }),
  );
  const turns = turnsOf([
    say({ id: 1, author: 'person', text: 'El botón queda tapado' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      kind: 'request',
      links: ['CAM-12', 'CAM-13'],
    }),
    say({ id: 3, author: 'person', text: '¿Un tablero por cliente?' }),
    say({
      id: 4,
      author: 'assistant',
      replyTo: 3,
      root: 3,
      kind: 'consultation',
      text: 'Sí, si cada cliente revisa distinto.\nMás detalle.',
    }),
    // A request with nothing linked yet is still being worked out; ordinary talk has no card.
    say({ id: 5, author: 'person', text: 'Armá algo' }),
    say({ id: 6, author: 'assistant', replyTo: 5, root: 5, kind: 'request' }),
    say({ id: 7, author: 'person', text: 'Gracias' }),
  ]);

  it('makes a card per request with its items, and per consultation with its answer, newest first', () => {
    const cards = cardsOf(turns, items, NOW);
    expect(cards.map((card) => [card.root, card.kind])).toEqual([
      [3, 'consultation'],
      [1, 'request'],
    ]);
    expect(cards[1]).toMatchObject({ title: 'El botón queda tapado', asks: true });
    expect(cards[1]?.chips.map((chip) => chip.id)).toEqual(['CAM-12', 'CAM-13']);
    expect(cards[0]).toMatchObject({ answer: 'Sí, si cada cliente revisa distinto.' });
  });

  // D-274c07 (final study): four code requests read «hecho» because the assistant linked them to the
  // board's sketch (PED-1), which was done, while nothing was made from any of them.
  describe('the outcome of a request', () => {
    const request = (links: string[], made: string[]) =>
      turnsOf([
        say({ id: 30, author: 'person', text: 'Agrega POST /products', kind: 'request' }),
        say({ id: 31, author: 'assistant', replyTo: 30, root: 30, kind: 'request', links, made }),
      ]);
    const sketch = item({ id: 'PED-1', title: 'Esbozar el tablero', turn: 'none', closes: 'done' });
    const made = item({ id: 'CAM-20', title: 'POST /products', turn: 'agent' });
    const madeDone = item({ id: 'CAM-21', title: 'GET /health', turn: 'none', closes: 'done' });
    const all = byId(sketch, made, madeDone);

    it('is «sin ítem» when nothing was made from it, even if an item it mentions is done', () => {
      const [card] = cardsOf(request(['PED-1'], []), all, NOW);
      expect(card?.outcome).toBe('none');
      // The item it mentions is still shown, as a mention, not as its progress.
      expect(card?.chips).toMatchObject([{ id: 'PED-1', mention: true }]);
    });

    it('is done only when every item made from it is done', () => {
      expect(cardsOf(request(['CAM-21'], ['CAM-21']), all, NOW)[0]?.outcome).toBe('done');
      expect(
        cardsOf(request(['CAM-21', 'CAM-20'], ['CAM-21', 'CAM-20']), all, NOW)[0]?.outcome,
      ).toBe('open');
      // An item only mentioned, done or not, does not count either way.
      expect(cardsOf(request(['PED-1', 'CAM-20'], ['CAM-20']), all, NOW)[0]?.outcome).toBe('open');
    });

    // D-7d4331 (real-n2): a change of mind sent CAM-5 back and it was rebuilt, yet History said
    // «no item yet» above it: nothing was made, but the request acted on an item.
    it('counts an item the person sent back after it as what the request came to', () => {
      const turns = (feed: FeedEvent[]) =>
        turnsOf(
          [
            say({ id: 50, author: 'person', text: 'Changed my mind on CAM-20', kind: 'request' }),
            say({
              id: 51,
              author: 'assistant',
              replyTo: 50,
              root: 50,
              kind: 'request',
              links: ['CAM-20'],
              made: [],
            }),
          ],
          feed,
        );
      const sentBack = (at: string, via?: string): FeedEvent => ({
        id: 1,
        itemId: 'CAM-20',
        type: 'transitioned',
        actor: { kind: 'human', name: 'you' },
        at,
        data: { from: 'review', to: 'doing', reason: 'Make it 404', ...(via ? { via } : {}) },
      });
      // Nobody acted on it: still «no item yet», and the item only mentioned.
      const none = cardsOf(turns([]), all, NOW)[0];
      expect(none?.outcome).toBe('none');
      expect(none?.chips).toMatchObject([{ id: 'CAM-20', mention: true }]);
      // Sent back by the person after the request: the request has an item, said as it stands.
      const acted = cardsOf(turns([sentBack(ago(30))]), all, NOW)[0];
      expect(acted?.outcome).toBe('open');
      expect(acted?.chips[0]).not.toHaveProperty('mention');
      // A send-back from before the request, or an agent's relay of it, is not the request's.
      expect(cardsOf(turns([sentBack(ago(90))]), all, NOW)[0]?.outcome).toBe('none');
      expect(cardsOf(turns([sentBack(ago(30), 'sol')]), all, NOW)[0]?.outcome).toBe('none');
      // D-af1123 (round 2): the person's own tap on the assistant's card (a drop or a send-back
      // from the page) is theirs: Otea signs it as the person, «via the page», and History said
      // «Request … no item yet» over it.
      expect(cardsOf(turns([sentBack(ago(30), 'page')]), all, NOW)[0]?.outcome).toBe('open');
    });

    // D-ba1e41 (real-n2 round 3): «I want it blue, not red» and a change of mind that reshaped two
    // items in flight were answered by the assistant's `update` of them, and History said «no item
    // yet» over a request that had changed three items.
    it('counts an item the assistant changed after the request as what the request came to', () => {
      const turns = (feed: FeedEvent[]) =>
        turnsOf(
          [
            say({ id: 60, author: 'person', text: 'I want it blue, not red', kind: 'request' }),
            say({
              id: 61,
              author: 'assistant',
              by: 'sol',
              replyTo: 60,
              root: 60,
              kind: 'request',
              links: ['CAM-20'],
              made: [],
            }),
          ],
          feed,
        );
      const updated = (at: string, by = 'sol', kind: 'agent' | 'human' = 'agent'): FeedEvent => ({
        id: 2,
        itemId: 'CAM-20',
        type: 'updated',
        actor: { kind, name: by },
        at,
        data: { changes: [{ field: 'title' }] },
      });
      const acted = cardsOf(turns([updated(ago(30))]), all, NOW)[0];
      expect(acted?.outcome).toBe('open');
      expect(acted?.chips[0]).not.toHaveProperty('mention');
      // Not the request's: a change from before it, another agent's own bookkeeping, or the person's
      // own edit of the item.
      expect(cardsOf(turns([updated(ago(90))]), all, NOW)[0]?.outcome).toBe('none');
      expect(cardsOf(turns([updated(ago(30), 'worker')]), all, NOW)[0]?.outcome).toBe('none');
      expect(cardsOf(turns([updated(ago(30), 'you', 'human')]), all, NOW)[0]?.outcome).toBe('none');
    });

    it('says nothing of a consultation', () => {
      const asked = turnsOf([
        say({ id: 40, author: 'person', text: '¿Y los reintentos?', kind: 'consultation' }),
        say({ id: 41, author: 'assistant', replyTo: 40, root: 40, kind: 'consultation' }),
      ]);
      expect(cardsOf(asked, all, NOW)[0]?.outcome).toBeNull();
    });
  });

  // U3 (field study 4): a request that came out of the person's tap on the assistant's question was
  // titled by the tap («Sí, encárgalo»); it is titled by the question it answers.
  it('titles a turn that began with the assistant’s question by that question, not by the tap', () => {
    const asked = turnsOf([
      say({
        id: 20,
        author: 'assistant',
        text: 'Hay dos formas de recuperar la columna.\n¿Lo encargo a un agente?',
        options: ['Sí, encárgalo', 'No'],
      }),
      say({ id: 21, author: 'person', replyTo: 20, root: 20, text: 'Sí, encárgalo' }),
      say({
        id: 22,
        author: 'assistant',
        replyTo: 21,
        root: 20,
        kind: 'request',
        links: ['CAM-12'],
      }),
    ]);
    const [card] = cardsOf(asked, items, NOW);
    expect(card?.title).toBe('¿Lo encargo a un agente?');
  });

  // D-d2372d (rc14, u4): the card of a consultation showed «Lancé un segundo agente…», the assistant's
  // notice of what it did first, and not the answer that came after it.
  it('shows the answer of a consultation, the last thing the assistant said to it, not a notice before', () => {
    const asked = turnsOf([
      say({ id: 50, author: 'person', text: '¿Basta con un agente?', kind: 'consultation' }),
      say({
        id: 51,
        author: 'assistant',
        replyTo: 50,
        root: 50,
        kind: 'consultation',
        text: 'Lancé un segundo agente para el tablero.',
      }),
      say({
        id: 52,
        author: 'assistant',
        replyTo: 50,
        root: 50,
        kind: 'consultation',
        text: 'Con uno sí alcanzaba.',
      }),
    ]);

    expect(cardsOf(asked, items, NOW)[0]?.answer).toBe('Con uno sí alcanzaba.');
  });

  // D-2b77ae (rc15, n2): a one-tap answer to the assistant's own question («Drop CHA-10») was filed
  // by the assistant's reply as a consultation the person asked, and the Consultations count read 5
  // when they had asked 3. A consultation is a question of the person's; the assistant's own
  // question, answered, is no card (a request it made stays).
  it('lists no consultation for a turn the assistant began with its own question', () => {
    const asked = turnsOf([
      say({ id: 30, author: 'assistant', text: 'Drop CHA-10?', options: ['Drop', 'No'] }),
      say({ id: 31, author: 'person', replyTo: 30, root: 30, text: 'Drop' }),
      say({
        id: 32,
        author: 'assistant',
        replyTo: 31,
        root: 30,
        kind: 'consultation',
        kindBy: 'assistant',
        text: 'CHA-10 is dropped, as you chose.',
      }),
    ]);

    expect(cardsOf(asked, items, NOW)).toEqual([]);
    expect(cardCounts(asked, items, NOW).consultation).toBe(0);
  });

  // The person's own tap on «consulta ⇄» makes the turn a request nothing has taken yet: it stays
  // in sight, saying the assistant is taking it, instead of vanishing from the list.
  it('keeps a request the person corrected, with no items yet, saying the assistant takes it', () => {
    const corrected = turnsOf([
      say({ id: 1, author: 'person', text: '¿Vale la pena exportar a Markdown?' }),
      say({
        id: 2,
        author: 'assistant',
        replyTo: 1,
        root: 1,
        kind: 'request',
        kindBy: 'person',
        kindNews: true,
      }),
    ]);

    const cards = cardsOf(corrected, items, NOW);

    expect(cards).toEqual([
      expect.objectContaining({ root: 1, kind: 'request', chips: [], taking: true }),
    ]);
    expect(cardCounts(corrected, items, NOW).request).toBe(1);
  });

  // A request the person corrects to a consultation after items were made from it (U4 field study
  // 4): the card keeps those items in sight and says they are still open, instead of listing only
  // an answer while CAM-10 sits in the queue unseen.
  it('keeps the items of a request corrected to a consultation, saying they are still open', () => {
    const corrected = turnsOf([
      say({ id: 1, author: 'person', text: 'agrega DELETE /orders/:id' }),
      say({
        id: 2,
        author: 'assistant',
        replyTo: 1,
        root: 1,
        kind: 'consultation',
        kindBy: 'person',
        links: ['CAM-13'],
        text: 'Anotado como cambio.',
      }),
    ]);

    expect(cardsOf(corrected, items, NOW)).toEqual([
      expect.objectContaining({
        kind: 'consultation',
        leftover: true,
        chips: [expect.objectContaining({ id: 'CAM-13' })],
      }),
    ]);
  });

  // Field study 6 (D-215eb4): five people read «Ahora es una consulta: lo que ya se había creado
  // sigue abierto…» under consultations they never changed, because an item of the turn was open.
  // It is what a correction leaves behind; a turn the assistant sorted as a consultation has none.
  it('does not say items are left over from a consultation the person never changed', () => {
    const asked = turnsOf([
      say({ id: 1, author: 'person', text: '¿Qué hace el cron?' }),
      say({
        id: 2,
        author: 'assistant',
        replyTo: 1,
        root: 1,
        kind: 'consultation',
        kindBy: 'assistant',
        links: ['CAM-13'],
        text: 'Corre cada hora.',
      }),
    ]);

    expect(cardsOf(asked, items, NOW)).toEqual([
      expect.objectContaining({
        kind: 'consultation',
        leftover: false,
        chips: [expect.objectContaining({ id: 'CAM-13' })],
      }),
    ]);
  });

  // R2 (field study 4, U3): a turn the assistant answered without ever classifying it vanished from
  // «Lo que salió». It stays in sight with no kind, titled by the person's own words, so one tap can
  // make it a request or a consultation; only «Todo» holds it.
  it('keeps an answered turn nobody classified, titled by the person, and counts it in all', () => {
    const open = turnsOf([
      say({ id: 1, author: 'person', text: '¿Cuánto tarda el envío a Mendoza?' }),
      say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Dos días.' }),
      // Still unanswered, read a moment ago: the assistant holds it, it is not unclassified.
      say({ id: 3, author: 'person', text: 'Y a Salta?' }),
    ]);

    expect(cardsOf(open, items, NOW)).toEqual([
      expect.objectContaining({
        root: 1,
        kind: null,
        title: '¿Cuánto tarda el envío a Mendoza?',
        answer: 'Dos días.',
      }),
    ]);
    expect(cardsOf(open, items, NOW, 'request')).toEqual([]);
    expect(cardsOf(open, items, NOW, 'consultation')).toEqual([]);
    expect(cardCounts(open, items, NOW)).toEqual({ all: 1, request: 0, consultation: 0 });
  });

  it('filters by kind and counts each', () => {
    expect(cardsOf(turns, items, NOW, 'request').map((card) => card.root)).toEqual([1]);
    expect(cardsOf(turns, items, NOW, 'consultation').map((card) => card.root)).toEqual([3]);
    expect(cardCounts(turns, items, NOW)).toEqual({ all: 2, request: 1, consultation: 1 });
  });
});

// D-9f3dd6 (real-n4-r1, regressed twice): a tap on an option of the assistant's question is an answer.
// It begins a turn of its own (the person's message always does), and History listed that turn as a
// new consultation («It was another project: do nothing») or request («Send it back, no item yet»)
// while the message it answered stayed «unsorted».
describe('a tap on an assistant option in History', () => {
  const buy = 'changed my mind about the red buy button I approved earlier: I want it blue';
  const items = byId(item({ id: 'CAM-12', turn: 'agent' }), item({ id: 'CAM-13', turn: 'agent' }));

  it('is no card of its own: it settles the turn of the message it answers', () => {
    const turns = turnsOf([
      say({ id: 1, author: 'person', text: buy }),
      say({
        id: 2,
        author: 'assistant',
        replyTo: 1,
        root: 1,
        text: 'I find no red buy button here.\nMaybe you meant another project.',
        options: ['It was another project: do nothing', 'It is in this project'],
      }),
      say({
        id: 3,
        author: 'person',
        replyTo: 2,
        root: 3,
        text: 'It was another project: do nothing',
        choice: { mode: 'option', option: 1, about: null, asked: null },
      }),
      say({
        id: 4,
        author: 'assistant',
        replyTo: 3,
        root: 3,
        kind: 'consultation',
        text: 'OK, nothing was changed.',
      }),
    ]);

    const cards = cardsOf(turns, items, NOW);

    expect(cards.map((card) => card.title)).toEqual([buy]);
    expect(cards[0]).toMatchObject({ root: 1, kind: 'consultation' });
    expect(cardCounts(turns, items, NOW)).toEqual({ all: 1, request: 0, consultation: 1 });
  });

  it('never lists the tap on the assistant’s own card as a request, whatever it was filed as', () => {
    const turns = turnsOf([
      say({
        id: 10,
        author: 'assistant',
        text: 'CAM-12 asks: keep the earlier rule or the later one?',
        options: ['Send it back', 'Leave it'],
      }),
      say({
        id: 11,
        author: 'person',
        replyTo: 10,
        root: 11,
        text: 'Send it back',
        choice: { mode: 'option', option: 1, about: null, asked: null },
      }),
      say({
        id: 12,
        author: 'assistant',
        replyTo: 11,
        root: 11,
        kind: 'request',
        links: ['CAM-12'],
        made: [],
        text: 'CAM-12 is back with the agent.',
      }),
    ]);

    expect(cardsOf(turns, items, NOW)).toEqual([]);
    expect(cardCounts(turns, items, NOW)).toEqual({ all: 0, request: 0, consultation: 0 });
  });

  it('keeps what the assistant made out of the tap on the card of the message it answers', () => {
    const turns = turnsOf([
      say({ id: 20, author: 'person', text: 'recover the column' }),
      say({
        id: 21,
        author: 'assistant',
        replyTo: 20,
        root: 20,
        text: 'Two ways. Shall I hand it to an agent?',
        options: ['Yes, hand it over', 'No'],
      }),
      say({
        id: 22,
        author: 'person',
        replyTo: 21,
        root: 22,
        text: 'Yes, hand it over',
        choice: { mode: 'option', option: 1, about: null, asked: null },
      }),
      say({
        id: 23,
        author: 'assistant',
        replyTo: 22,
        root: 22,
        kind: 'request',
        links: ['CAM-13'],
      }),
    ]);

    const cards = cardsOf(turns, items, NOW);

    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ root: 20, kind: 'request', title: 'recover the column' });
    expect(cards[0]?.chips.map((chip) => chip.id)).toEqual(['CAM-13']);
  });
});

describe('finding a turn', () => {
  const turns = turnsOf([
    say({ id: 10, author: 'person' }),
    say({ id: 11, author: 'assistant', replyTo: 10, root: 10 }),
    say({ id: 20, author: 'person' }),
    say({ id: 21, author: 'assistant', replyTo: 20, root: 20 }),
  ]);

  it('finds a turn by the number of any of its messages', () => {
    expect(turnAt(turns, { turn: 11 })?.root).toBe(10);
    expect(turnAt(turns, { turn: 20 })?.root).toBe(20);
    expect(turnAt(turns, { turn: 21 })?.root).toBe(20);
    expect(turnAt(turns, { turn: 99 })).toBeUndefined();
    expect(turnAt(turns, {})).toBeUndefined();
  });

  it('turns a request into a consultation and back', () => {
    expect(otherKind('request')).toBe('consultation');
    expect(otherKind('consultation')).toBe('request');
  });
});
