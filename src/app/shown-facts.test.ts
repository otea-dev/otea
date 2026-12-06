import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bandejaRef } from '../core/bandeja.ts';
import { sequenceIds } from '../core/board/ids.ts';
import { MERGE_CHECKED, type MergeChecked, mergeCheckWords } from '../core/board/merge-check.ts';
import { creatures } from '../core/board/testing.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { signalsOf } from '../core/notify/signals.ts';
import { OFF_ITEM, pendingCounts } from '../core/pending.ts';
import { isChecking, waitsForPerson } from '../core/waiting.ts';
import { countsOf } from '../server/projects.ts';
import { appendEvent, insertEvidence, saveProfile } from '../store/queries.ts';
import { assistantStatus, declareAssistant } from './assistant.ts';
import { assistantView } from './assistant-waiting.ts';
import { askOnBandeja, captureToBandeja, takeBandeja } from './bandeja.ts';
import { createBoard, publishBoard, saveDraft } from './boards.ts';
import { addCollection } from './collections.ts';
import { listConversation, postPersonMessage, sayAsAssistant } from './conversation.ts';
import { escalateToAssistant } from './escalate.ts';
import { createItem, getItem, listItems } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem, sendBackItem } from './next.ts';
import { leaveNote } from './notes.ts';
import { pendingLine, pendingOf, pendingText } from './pending.ts';
import { CLI_HARNESS, endProcess, seeAgent, waitBeat } from './presence.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs, REVIEWS } from './testing.ts';
import { clearWaitingOn, setWaitingOn } from './waiting-on.ts';

// The owner's rule: what Otea shows must be true, and one inconsistency (a «no agents» while two
// show) costs the trust of the whole product. These are the invariants of the server's side: every
// place that says how many things wait for the person, or where the assistant stands, says what the
// one source says, for the same state of the project (docs/internal/shown-facts.md).

const MIN = 60_000;
const you = { kind: 'human' as const, name: 'fede' };
const agent = (name: string) => ({ kind: 'agent' as const, name });
// The state of a project is made in the recent past, as the server reads it with the real clock.
const ago = (minutes: number) => () => new Date(Date.now() - minutes * MIN).toISOString();
const now = () => new Date().toISOString();

describe('what waits for the person, from every place that counts it', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-facts-'));
    project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'reviews', preset: 'reviews' });
    declareAssistant(project.db, 'sol', ago(300));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true });
  });

  // Everything that can wait: a review and a step, the assistant's question about that review and
  // an unrelated one, a refiner's question on a note, what an agent escalated while the assistant is
  // away, an agent gone quiet on an item, a lapse of an agent that is still there, and a board
  // nobody works.
  function crowded() {
    const review = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      ago(50),
    ).id;
    createItem(project, { collection: 'reviews', title: 'Call the bank', actor: you }, ago(49));
    sayAsAssistant(
      project,
      {
        agent: 'sol',
        text: 'Send CSS review back?',
        links: [review],
        options: ['Send back', 'No'],
      },
      ago(40),
    );
    sayAsAssistant(project, { agent: 'sol', text: 'Which day?', options: ['Mon', 'Tue'] }, ago(39));
    const noteId = captureToBandeja(project, { text: 'dark mode somewhere' }, ago(38)).entry.id;
    takeBandeja(project, { id: noteId, agent: 'lia' }, ago(37));
    askOnBandeja(
      project,
      { id: noteId, agent: 'lia', text: 'Which screen?', options: ['Te toca', 'Hablar'] },
      ago(36),
    );
    escalateToAssistant(
      project,
      { agent: 'kiln', about: review, text: 'the build is red' },
      ago(30),
    );

    const def = creatures();
    const board = createBoard(project, { name: def.name, lang: 'es' }, ago(200), sequenceIds());
    saveDraft(project, board.id, { definition: def, baseVersion: null }, ago(200));
    publishBoard(project, board.id, { moves: {}, by: you }, ago(200));
    const make = (title: string, at: number) =>
      createItem(
        project,
        { collection: 'Criaturas', title, fields: { fdesc: 'Lenta' }, actor: you },
        ago(at),
      ).id;
    const quiet = make('Tortuga', 150);
    const lapsed = make('Rana', 149);
    make('Lombriz', 20);
    // «mender» stays at work (a process of this test); «kiln» is gone: its lease ran out.
    claimItem(project, { id: lapsed, actor: agent('mender'), ttlMs: 1 }, ago(100));
    claimItem(project, { id: quiet, actor: agent('kiln'), ttlMs: 1 }, ago(60));
    waitBeat(project.db, { agent: 'mender', channel: 'cli', waiter: process.pid }, now).run();
    return { review, quiet, lapsed };
  }

  it('is one number on every server surface, and the UI’s count of the same state', () => {
    const { quiet, lapsed } = crowded();
    const pending = pendingOf(project, now);
    const items = listItems(project, {}, now);

    // The fixture holds what it is meant to: the assistant's question about the review is listed,
    // and it is a decision of its own beside the review (D-615c59): every entry counts.
    expect(pending.entries.map(({ kind }) => kind)).toEqual(
      expect.arrayContaining(['note', 'assistant', 'escalation', 'stuck', 'review', 'step']),
    );
    expect(pending.entries.filter(({ about }) => about !== undefined)).toHaveLength(1);
    expect(pending.count).toBe(pending.entries.length);
    // Gone quiet is stuck; a lapse of an agent that is still there is not.
    expect(pending.entries.find(({ kind }) => kind === 'stuck')?.ref).toBe(quiet);
    expect(pending.entries.some(({ ref }) => ref === lapsed)).toBe(false);

    const one = pending.count;
    expect(one).toBeGreaterThan(5);
    // `otea pending`: the count, the per-kind sum and the line at the foot of a wait.
    expect(Object.values(pendingCounts(pending.entries)).reduce((n, each) => n + each, 0)).toBe(
      one,
    );
    expect(pendingText(pending)).toContain(`${one} things wait for the person`);
    expect(pendingLine(pending)).toContain(`${one} things wait for the person`);
    // The projects overview (the switcher, «Todos los proyectos»): items and what is no item.
    const overview = countsOf(project);
    expect(overview.waiting.length + overview.asking.length).toBe(one);
    // The notifier: a notice for each item that waits (a turn, a question, a stuck one).
    const toldItems = signalsOf(items as never, Date.now()).filter(({ kind }) =>
      ['turn', 'ask', 'stuck'].includes(kind),
    );
    const itemEntries = pending.entries.filter(({ kind }) => !OFF_ITEM.includes(kind));
    expect(toldItems).toHaveLength(itemEntries.length);
    // The desk's number (ui/src/pending.ts waitingCount) is these two rules over the same items and
    // the same pending answer; the UI half of this is in ui/src/shown-facts.test.tsx.
    const theirs = items.filter((item) => waitsForPerson(item, Date.now()));
    const off = pending.entries.filter(({ kind }) => OFF_ITEM.includes(kind));
    expect(theirs.length + off.length).toBe(one);
  });

  // D-2e8543 (real-n2): «waiting on Mara» is no wait for the person. The item leaves every count
  // the one rule gives, and an agent reading `pending` sees who it waits on and since when.
  it('leaves an item the person marked as waiting on someone out of every count, and lists it apart', () => {
    const review = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      ago(50),
    ).id;
    createItem(project, { collection: 'reviews', title: 'Call the bank', actor: you }, ago(49));
    expect(pendingOf(project, now).count).toBe(2);

    setWaitingOn(project, { id: review, who: 'Mara', actor: you, channel: 'ui' }, ago(10));
    const pending = pendingOf(project, now);
    const items = listItems(project, {}, now);
    expect(pending.count).toBe(1);
    expect(pending.entries.some(({ ref }) => ref === review)).toBe(false);
    expect(pending.others).toEqual([
      expect.objectContaining({ ref: review, title: 'CSS review', who: 'Mara' }),
    ]);
    expect(pendingText(pending)).toContain('1 thing waits for the person');
    expect(pendingText(pending)).toContain('Mara');
    expect(countsOf(project).waiting).toHaveLength(1);
    expect(items.filter((item) => waitsForPerson(item, Date.now()))).toHaveLength(1);
    expect(
      signalsOf(items as never, Date.now()).filter(({ kind }) => kind === 'turn'),
    ).toHaveLength(1);

    clearWaitingOn(project, { id: review, actor: you, channel: 'ui' }, ago(5));
    expect(pendingOf(project, now).count).toBe(2);
    expect(pendingOf(project, now).others).toBeUndefined();
    expect(countsOf(project).waiting).toHaveLength(2);
  });

  // D-1a5bdc (real-n2 round 3, after D-615c59): a decision is one thing the person must decide. The
  // assistant's card that acts on an item waiting for them (send it back, drop it) is that item's
  // decision, offered a second way: it counts once, and its row is the item's. «Your turn» counted a
  // dropped item twice (a question: the drop card, and a review).
  it.each(['send_back', 'drop'] as const)(
    'counts the assistant’s %s card on an item that waits as that item’s own decision, once',
    (kind) => {
      const review = createItem(
        project,
        { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
        ago(50),
      ).id;
      createItem(project, { collection: 'reviews', title: 'Call the bank', actor: you }, ago(49));
      sayAsAssistant(
        project,
        {
          agent: 'sol',
          text: 'Drop it?',
          options: ['Do it', 'No'],
          action: { kind, item: review, note: 'Not needed', round: 1, to: 'dropped' },
        },
        ago(40),
      );
      const pending = pendingOf(project, now);
      // Listed, so the person can tap it, and flagged as the item's own card…
      expect(pending.entries.find(({ kind: each }) => each === 'assistant')).toMatchObject({
        about: review,
        card: kind,
      });
      // …but never counted twice, from any place that counts.
      expect(pending.count).toBe(2);
      expect(pendingCounts(pending.entries).assistant).toBe(0);
      expect(pendingText(pending)).toContain('2 things wait for the person');
      expect(pendingText(pending)).toContain(`the same decision as ${review}`);
      expect(countsOf(project).waiting).toHaveLength(2);
      expect(countsOf(project).asking).toHaveLength(0);
    },
  );

  it('counts a question that asks something else about an item that waits as a decision of its own', () => {
    const review = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      ago(50),
    ).id;
    // A choice about the item (not an act on it) is a decision of its own.
    sayAsAssistant(
      project,
      { agent: 'sol', text: 'Which scope?', links: [review], options: ['Narrow', 'Wide'] },
      ago(40),
    );
    const pending = pendingOf(project, now);
    expect(pending.count).toBe(2);
    expect(pendingCounts(pending.entries).assistant).toBe(1);
    expect(pendingText(pending)).not.toContain('not counted twice');
    expect(countsOf(project).asking).toHaveLength(1);
  });

  // D-615c59 (real-n2 round 2): a review and the assistant's question about it are two decisions
  // the person must make when the question asks something else, so they are two.
  it('counts an assistant’s question about an item beside the item: two decisions', () => {
    const review = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      ago(50),
    ).id;
    expect(pendingOf(project, now).count).toBe(1);
    sayAsAssistant(
      project,
      { agent: 'sol', text: 'Send it back?', links: [review], options: ['Send back', 'No'] },
      ago(40),
    );
    const pending = pendingOf(project, now);
    expect(pending.entries).toHaveLength(2);
    expect(pending.count).toBe(2);
    expect(pendingText(pending)).toContain('2 things wait for the person');
    expect(pendingText(pending)).not.toContain('not counted twice');
    expect(countsOf(project).waiting).toHaveLength(1);
    expect(countsOf(project).asking).toHaveLength(1);
  });
});

describe('the assistant, from every place that says where it stands', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-facts-'));
    project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'reviews', preset: 'reviews' });
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const earlier = (minutes: number) => ago(minutes);
  const running = () => true;
  const gone = () => false;

  // Each of these is a way the assistant can stand. `listening`/`connected`: its process runs;
  // `ended`: its session is over (killed, with no goodbye); `silent`: not heard for a long time.
  const states: [string, () => void, 'listening' | 'connected' | 'offline'][] = [
    [
      'in its wait',
      () => {
        declareAssistant(project.db, 'sol', earlier(1), running);
        waitBeat(
          project.db,
          { agent: 'sol', channel: 'cli', waiter: process.pid },
          earlier(0),
        ).run();
      },
      'listening',
    ],
    [
      'heard, not waiting',
      () => {
        declareAssistant(project.db, 'sol', earlier(1), running);
        seeAgent(
          project.db,
          { agent: 'sol', channel: 'mcp', harness: { name: 'claude-code' }, session: process.pid },
          earlier(0),
        );
      },
      'connected',
    ],
    [
      'its session killed',
      () => {
        declareAssistant(project.db, 'sol', earlier(5), running);
        waitBeat(project.db, { agent: 'sol', channel: 'cli', waiter: 4242 }, earlier(4)).run();
        endProcess(project.db, 4242);
      },
      'offline',
    ],
    [
      'not heard for an hour',
      () => {
        declareAssistant(project.db, 'sol', earlier(60), running);
        seeAgent(project.db, { agent: 'sol', channel: 'cli', harness: CLI_HARNESS }, earlier(60));
      },
      'offline',
    ],
  ];

  for (const [name, arrange, expected] of states) {
    it(`says the same everywhere while it is ${name}, and a new session may take over only when it is offline`, () => {
      arrange();
      // A message the person wrote and nobody read, a report an agent escalated, and a note.
      postPersonMessage(project, { text: 'are you there?' }, earlier(2));
      const note = captureToBandeja(project, { text: 'a rough idea' }, earlier(2)).entry;
      escalateToAssistant(
        project,
        { agent: 'kiln', about: bandejaRef(note.id), text: 'build red' },
        earlier(2),
      );

      const view = assistantView(project.db, now);
      const conversation = listConversation(project, {}, now);
      const pending = pendingOf(project, now);
      expect(view?.state).toBe(expected);
      for (const other of [
        conversation.assistant,
        pending.assistant,
        assistantStatus(project.db, now),
      ]) {
        expect(other).toMatchObject({ name: 'sol', state: view?.state, since: view?.since });
      }
      // What waits for it is one object, counted once, by what each is.
      expect(conversation.waiting).toEqual(view?.waiting);
      expect(pending.assistant?.waiting).toEqual(view?.waiting);
      expect(view?.waiting).toMatchObject({ messages: 1 });
      expect(view?.waiting.count).toBe(
        (view?.waiting.messages ?? 0) + (view?.waiting.notes ?? 0) + (view?.waiting.reports ?? 0),
      );

      // s-real2 D-5645a2: the desk says «offline» exactly when another session may take the role.
      let taken = true;
      try {
        declareAssistant(project.db, 'luna', now, expected === 'offline' ? gone : running);
      } catch {
        taken = false;
      }
      expect(taken).toBe(expected === 'offline');
    });
  }

  // s-real2 D-fbe122: «2 messages are waiting» was one message and a report: the words are the
  // server's parts, never their sum called messages.
  it('counts an escalation or a note as what it is, never as a message', () => {
    declareAssistant(project.db, 'sol', ago(60), () => true);
    const note = captureToBandeja(project, { text: 'a rough idea' }, ago(20)).entry;
    // A worker of the project declared its profile; the words of a name Otea does not know are
    // counted nowhere.
    saveProfile(
      project.db,
      'kiln',
      { harness: 'claude-code', model: 'm', effort: 'high' },
      { at: ago(40)(), channel: 'cli', confirmed: true },
    );
    escalateToAssistant(
      project,
      { agent: 'kiln', about: bandejaRef(note.id), text: 'build red' },
      ago(30),
    );

    expect(assistantView(project.db, now)?.waiting).toMatchObject({
      messages: 0,
      reports: 1,
      notes: 1,
      count: 2,
    });
    expect(listConversation(project, {}, now).waiting.messages).toBe(0);
  });
});

// What Otea checked of a merge of main into work the person approved (fact 49): the cause and the
// evidence are one reading of the item's own events (`mergeCheckIn`), and the list, the item, `otea
// pending` and its sentence say the same cause, never a second one.
describe('what Otea checked of a merge of main, from every place that says it', () => {
  const quill = agent('quill');
  const T0 = Date.parse('2026-11-28T10:00:00.000Z');
  let tick = 0;
  const at = () => new Date(T0 + 1000 * ++tick).toISOString();
  let project: Project;
  let id: string;
  const tip = { branch: 'cambio/dos', commit: 'b'.repeat(40), tree: 't'.repeat(40) };

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', at);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      at,
    ).id;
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
      createdAt: at(),
      actor: quill,
      channel: 'cli',
    });
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Done' }, at);
    // The handoff of a round that only merges main, and what Otea checked of it.
    appendEvent(project.db, {
      itemId: id,
      type: 'transitioned',
      actor: quill,
      at: at(),
      data: {
        from: 'sconcept',
        to: 'sconcept__review',
        tip,
        merge: { since: 'a'.repeat(40), tip: tip.commit, joined: 'c'.repeat(40), files: [] },
      },
    });
  });
  afterEach(() => project.db.close());

  it('is the same cause on the list, the item, otea pending and its words', () => {
    appendEvent(project.db, {
      itemId: id,
      type: MERGE_CHECKED,
      actor: OTEA_ACTOR,
      at: at(),
      data: {
        tip: tip.commit,
        carried: false,
        cause: 'failed',
        evidence: {
          since: 'a'.repeat(40),
          tip: tip.commit,
          command: 'npm test',
          exit: 1,
          tail: 'expected 2 got 3',
          others: [{ commit: 'd'.repeat(40), subject: 'rename the toad', item: 'CRI-1' }],
        },
      },
    });

    const shown = listItems(project, {}, at).find((each) => each.id === id)?.mergeCheck;
    expect(shown).toMatchObject({ carried: false, cause: 'failed' });
    expect(getItem(project, id, at).mergeCheck).toEqual(shown);
    if (!shown) return;
    const words = mergeCheckWords(shown);
    expect(words).toContain('expected 2 got 3');
    expect(words).toContain('CRI-1');
    const entry = pendingOf(project, at).entries.find(({ ref }) => ref === id);
    expect(entry?.mergeCheck).toEqual(shown);
    expect(pendingText(pendingOf(project, at))).toContain(words);
  });

  // The merge Otea recorded and has no verdict for yet is «being checked»: one fact, read by the
  // list, the item, `otea pending` (no entry, no count) and the one waiting rule (core/waiting.ts).
  it('says «Otea is checking the merge» until there is a verdict, and counts it as no wait', () => {
    const listed = listItems(project, {}, at).find((each) => each.id === id);
    expect(listed?.mergeCheck).toMatchObject({ carried: false, checking: true });
    expect(listed?.waitingOn).toMatchObject({ who: 'Otea', checking: true });
    expect(getItem(project, id, at).mergeCheck).toEqual(listed?.mergeCheck);
    if (!listed) return;
    expect(waitsForPerson(listed, Date.parse(at()))).toBe(false);
    expect(isChecking(listed)).toBe(true);
    const pending = pendingOf(project, at);
    expect(pending.entries.find(({ ref }) => ref === id)).toBeUndefined();
    expect(pending.count).toBe(0);
    expect(pending.others).toMatchObject([{ ref: id, who: 'Otea', checking: true }]);
    expect(pendingText(pending)).toContain('Otea is checking the merge');
    expect(mergeCheckWords(listed.mergeCheck as MergeChecked)).toContain(
      'Otea is checking the merge',
    );
  });

  it('is no longer «being checked» when nobody took the check, and counts again', () => {
    const later = () => new Date(T0 + 10 * 60_000).toISOString();
    const listed = listItems(project, {}, later).find((each) => each.id === id);
    expect(listed?.mergeCheck).toMatchObject({ carried: false, cause: 'unchecked' });
    expect(listed?.waitingOn).toBeUndefined();
    expect(pendingOf(project, later).entries.find(({ ref }) => ref === id)).toBeDefined();
  });

  it('is the person’s again when they act on the round while it is checked', () => {
    leaveNote(project, { id, text: 'look at the header', actor: you, channel: 'ui' }, at);

    const listed = listItems(project, {}, at).find((each) => each.id === id);
    expect(listed?.mergeCheck).toBeUndefined();
    expect(listed?.waitingOn).toBeUndefined();
  });

  it('forgets a warning once the person sent the round back: the next one is whole', () => {
    appendEvent(project.db, {
      itemId: id,
      type: MERGE_CHECKED,
      actor: OTEA_ACTOR,
      at: at(),
      data: {
        tip: tip.commit,
        carried: false,
        cause: 'unconfigured',
        evidence: { since: 'a'.repeat(40), tip: tip.commit },
      },
    });
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'Redo it.' }, at);

    expect(getItem(project, id, at).mergeCheck).toBeUndefined();
  });
});
