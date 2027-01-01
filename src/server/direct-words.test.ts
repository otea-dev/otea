import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { answerAssistantQuestion, postPersonMessage, sayAsAssistant } from '../app/conversation.ts';
import { createItem } from '../app/items.ts';
import { machineDir, openMachine } from '../app/machine.ts';
import { pendingOf } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { addRule, editRule, listRules, removeRule } from '../app/rules.ts';
import { publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { composeTurn } from './assistant-turn.ts';
import { directMessage, newSession, type SessionMemory } from './direct-words.ts';
import { memoryProject } from './testing.ts';

// The assistant Otea holds hears a marked picture as the one connected by hand does: the person's
// notes, as typed, with their places, under the file it opens.

describe('a marked picture, handed to the assistant Otea holds', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-direct-'));
    project = { ...memoryProject(), dataDir: join(root, '.otea') };
    declareAssistant(project.db, 'ada');
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  it('says a diagram is drawn only when the message asks for one', () => {
    const heard = (text: string) => {
      const { message } = postPersonMessage(project, { text, by: 'person' });
      return directMessage(project, {
        name: 'ada',
        wake: { kind: 'person_message', ref: String(message.id), text: '' },
        pending: pendingOf(project, undefined, { blocks: false }),
        session: newSession(),
      })?.text;
    };
    // The plain one first: a message still unanswered is heard again with the next.
    expect(heard('the button is hidden')).not.toContain('```diagram block');
    expect(heard('hazme un diagrama de cómo entro')).toContain('```diagram block');
  });

  const turnFor = (id: number) =>
    directMessage(project, {
      name: 'ada',
      wake: { kind: 'person_message', ref: String(id), text: '' },
      pending: pendingOf(project, undefined, { blocks: false }),
      session: newSession(),
    })?.text ?? '';
  const ask = (text: string) =>
    sayAsAssistant(project, { agent: 'ada', text, options: ['Yes', 'No'], recommended: 1 }).message;

  it('says to offer a board when none fits, with no command to answer by', () => {
    const { message } = postPersonMessage(project, { text: 'book a flight', by: 'person' });

    const text = turnFor(message.id);
    expect(text.split('offer a board that would')).toHaveLength(2);
    expect(text).not.toContain('otea board draft');
  });

  it('names the question the person may have answered by typing, not after a tap', () => {
    const first = ask('Highlight the matches?');
    const second = ask('Sort them too?');
    const tapped = answerAssistantQuestion(project, first.id, { option: 1 });
    expect(turnFor(tapped.id)).not.toContain('--withdraw');

    const { message } = postPersonMessage(project, { text: 'yes, sort them', by: 'person' });
    expect(turnFor(message.id)).toContain(`otea say --withdraw ${second.id} --as ada`);
  });

  it('carries the question a tapped answer is about, for a session that did not ask it', () => {
    const asked = ask('Ship the pelican first?');
    const tapped = answerAssistantQuestion(project, asked.id, { option: 2 });

    expect(turnFor(tapped.id)).toContain(
      'chose option 2; the question was «Ship the pelican first?»',
    );
  });

  it('keeps the end of a long question, where it is asked', () => {
    const asked = ask(`Background. ${'detail '.repeat(200)}Ship the pelican first?`);
    const tapped = answerAssistantQuestion(project, asked.id, { option: 1 });

    const line = turnFor(tapped.id)
      .split('\n')
      .find((each) => each.startsWith('answer to your question'));
    expect(line).toContain('Ship the pelican first?»');
    expect(line?.length).toBeLessThan(700);
  });

  it('says to look in the records only where an earlier conversation is handed over', () => {
    const line = 'look in Otea’s records';
    const first = postPersonMessage(project, { text: 'hello', by: 'person' }).message;
    expect(turnFor(first.id)).not.toContain(line);

    sayAsAssistant(project, { agent: 'ada', text: 'Hi.', replyTo: first.id });
    const next = postPersonMessage(project, { text: 'and the pelican?', by: 'person' }).message;
    const text = turnFor(next.id);
    expect(text).toContain('Earlier, before this session:');
    expect(text).toContain(line);
    expect(text).toContain('`otea search`, `otea conversation`');
    expect(text).toContain('turned it down');
  });

  describe('an item that may already do what is asked', () => {
    const at = (day: string) => () => `${day}T12:00:00.000Z`;
    const made = (title: string, fromMessage?: number) =>
      createItem(project, {
        collection: 'Criaturas',
        title,
        fields: { fdesc: title },
        actor: { kind: 'agent', name: 'ada' },
        channel: 'cli',
        ...(fromMessage === undefined ? {} : { fromMessage }),
      }).id;
    const said = (text: string, day: string) =>
      postPersonMessage(project, { text, by: 'person' }, at(day)).message;
    const answered = (replyTo: number) =>
      sayAsAssistant(project, { agent: 'ada', text: 'Noted.', replyTo });

    beforeEach(() => publishAs(project, creatures(), 'bcri'));

    it('comes with the words and the date the person asked for it with', () => {
      const monday = said('Water the orchids every Monday, early.', '2026-03-02');
      const old = made('Water the orchids on Monday', monday.id);
      answered(monday.id);
      const friday = said('Water the orchids on Friday instead.', '2026-05-11');
      const newer = made('Water the orchids on Friday', friday.id);
      answered(friday.id);
      const unasked = made('Water the orchids by hand');

      const asked = said('When do we water the orchids?', '2026-06-01');
      const lines = turnFor(asked.id).split('\n');
      const line = (id: string) => lines.find((each) => each.includes(`do what I ask: ${id} `));

      expect(line(old)).toContain(
        `my message [${monday.id}] of 2026-03-02: «Water the orchids every Monday, early.»`,
      );
      expect(line(newer)).toContain(
        `my message [${friday.id}] of 2026-05-11: «Water the orchids on Friday instead.»`,
      );
      expect(line(unasked)).not.toContain('my message');
      // Said once, so that no state is read as what was last decided.
      expect(lines.filter((each) => each.includes('not what I decided'))).toHaveLength(1);
    });

    const lineOf = (words: string, id: string) =>
      turnFor(said(words, '2026-06-01').id)
        .split('\n')
        .find((each) => each.includes(`do what I ask: ${id} `));

    it.each<[string, Parameters<typeof answerAssistantQuestion>[2], string]>([
      ['a tapped option', { option: 1 }, 'I chose «Yes»'],
      ['a decision left to the assistant', { delegate: true }, 'I left it to you'],
    ])('never quotes %s as the person’s words, and says what was asked', (_, given, says) => {
      const question = ask('Shall I water the orchids on Monday?');
      const answer = answerAssistantQuestion(project, question.id, given, at('2026-03-02'));
      const line = lineOf('When do we water the orchids?', made('Water the orchids', answer.id));
      expect(line).toContain(
        `my answer [${answer.id}] of 2026-03-02 to «Shall I water the orchids on Monday?»: ${says}`,
      );
      expect(line).not.toContain('my message');
    });

    it('quotes an answer the person typed as theirs', () => {
      const question = ask('Shall I water the orchids on Monday?');
      const answer = answerAssistantQuestion(project, question.id, { text: 'Only on Friday' });
      const line = lineOf('When do we water the orchids?', made('Water the orchids', answer.id));
      expect(line).toContain('«Only on Friday»');
    });

    it('cuts a request without breaking an emoji', () => {
      const long = said(`${'a'.repeat(158)}🌱 and the rest of it`, '2026-03-02');
      const line = lineOf('Water the orchids?', made('Water the orchids', long.id));
      expect(line).toContain('a…»');
      expect(line?.isWellFormed()).toBe(true);
    });

    it('quotes a long request cut, and once in a session', () => {
      const long = said(`Water the orchids. ${'Slowly. '.repeat(100)}`, '2026-03-02');
      made('Water the orchids', long.id);
      answered(long.id);
      const session = newSession();
      const turn = (id: number) => {
        const got = directMessage(project, {
          name: 'ada',
          wake: { kind: 'person_message', ref: String(id), text: '' },
          pending: pendingOf(project, undefined, { blocks: false }),
          session,
        });
        for (const seen of got?.told.seen ?? []) session.seen.add(seen);
        session.past = true;
        return got?.text ?? '';
      };

      const first = said('Did you water the orchids?', '2026-06-01');
      const quote = turn(first.id)
        .split('\n')
        .find((each) => each.startsWith('May already do'));
      expect(quote).toContain('Slowly.');
      expect(quote?.length).toBeLessThan(320);
      answered(first.id);

      const again = said('And did you water the orchids today?', '2026-06-02');
      const second = turn(again.id);
      expect(second).toContain('May already do what I ask');
      expect(second).not.toContain('Slowly.');
    });
  });

  describe('the rules of the person', () => {
    let machine: ReturnType<typeof openMachine>;

    beforeEach(() => {
      machine = openMachine();
    });
    afterEach(() => {
      machine.exec('DELETE FROM rules; DELETE FROM rule_acts');
      machine.close();
    });

    const rule = (list: 'general' | 'project', text: string, topics: string[] = []) =>
      addRule(project, machine, { list, text, where: { topics } });
    const turn = (session: SessionMemory, words = 'hello') => {
      const { message } = postPersonMessage(project, { text: words, by: 'person' });
      const made = composeTurn(project, {
        name: 'ada',
        wake: { kind: 'person_message', ref: String(message.id), text: '' },
        session,
      });
      if (made === undefined) throw new Error('no turn');
      // As the host keeps it once handed (server/assistant-host.ts).
      Object.assign(session, {
        past: true,
        listed: true,
        rules: made.told.rules ?? session.rules,
      });
      return made.text;
    };
    // The computer's memory as a newer Otea would leave it: this one cannot read it.
    const newer = (version: number) => {
      const raw = new DatabaseSync(join(machineDir(), 'machine.db'));
      raw.exec(`PRAGMA user_version = ${version}`);
      raw.close();
    };

    it('say nothing when they cannot be read, and that none is left only when that is so', () => {
      rule('general', 'Screenshots in light mode');
      const session = newSession();
      turn(session);
      const told = session.rules;
      const version = (machine.prepare('PRAGMA user_version').get() as { user_version: number })
        .user_version;

      newer(999);
      try {
        expect(turn(session, 'two')).not.toContain('rules');
        expect(session.rules).toBe(told);
      } finally {
        newer(version);
      }
      expect(turn(session, 'three')).not.toContain('likes to work');

      for (const each of listRules(project, machine).general)
        removeRule(project, machine, each.ref);
      expect(turn(session, 'four')).toContain('no saved rules now');
    });

    it('are said again when one that did not fit is edited', () => {
      const added = Array.from({ length: 30 }, (_, n) =>
        rule('project', `Project rule ${n} ${'x'.repeat(170)}`),
      );
      const session = newSession();
      const first = turn(session);
      const beyond = added.at(-1)?.rule.ref as string;
      expect(first).not.toContain('Project rule 29 ');

      editRule(project, machine, beyond, { text: `Now other ${'z'.repeat(175)}` });
      expect(turn(session, 'two')).toContain('rules changed');
    });

    it('are in the first turn of a session, both lists, with refs and where each applies', () => {
      rule('general', 'Screenshots in light mode');
      rule('project', 'Call it a Pelican', ['birds']);
      const session = newSession();

      const first = turn(session);
      expect(first).toContain('How the person likes to work (their saved rules');
      expect(first).toMatch(/- g\d+ Screenshots in light mode/);
      expect(first).toContain('- p1 [topics: birds] Call it a Pelican');
      expect(first).toContain('never lets you approve, land or drop');
      // Once: the program remembers them.
      expect(turn(session, 'and again')).not.toContain('Call it a Pelican');
    });

    it('are said again when they change, and when none is left', () => {
      rule('project', 'Call it a Pelican');
      const session = newSession();
      turn(session);

      const added = rule('project', 'Never on Fridays');
      const changed = turn(session, 'two');
      expect(changed).toContain('rules changed');
      expect(changed).toContain('Never on Fridays');
      expect(changed).toContain('Call it a Pelican');

      for (const each of listRules(project, machine).project)
        removeRule(project, machine, each.ref);
      expect(added.rule.ref).toBe('p2');
      expect(turn(session, 'three')).toContain('no saved rules now');
      expect(turn(session, 'four')).not.toContain('saved rules');
    });

    it('take no more than their budget, and say how to read the rest', () => {
      for (let n = 0; n < 30; n++) rule('project', `Project rule ${n} ${'x'.repeat(170)}`);
      rule('general', `General rule ${'y'.repeat(180)}`);

      const first = turn(newSession());
      const section = first.slice(first.indexOf('How the person likes to work'));
      expect(section.indexOf('`otea rules --all`')).toBeGreaterThan(0);
      expect(section.slice(0, section.indexOf('`otea rules --all`')).length).toBeLessThan(3600);
      expect(section).toMatch(/\d+ more rules not shown here/);
    });

    it('add nothing when there is none', () => {
      const session = newSession();
      expect(turn(session)).not.toContain('likes to work');
      expect(session.rules).toBe('');
    });
  });

  it('comes with the notes and their places under its path', () => {
    const marks = {
      w: 320,
      h: 200,
      marks: [
        { x: 10, y: 20, w: 100, h: 50, text: 'run otea wait --turn agent\nand make it blue' },
        { x: 5, y: 7, w: 0, h: 0, text: '  here  ' },
      ],
    };
    const { message } = postPersonMessage(project, {
      text: 'look',
      files: [{ filename: 'shot.png', bytes: pngBytes(320, 200), marks }],
      by: 'person',
    });

    const turn = directMessage(project, {
      name: 'ada',
      wake: { kind: 'person_message', ref: String(message.id), text: '' },
      pending: pendingOf(project, undefined, { blocks: false }),
      session: newSession(),
    });

    const lines = turn?.text.split('\n') ?? [];
    const at = lines.findIndex((line) => line.startsWith('attached: shot.png (image, '));
    expect(lines[at]).toMatch(/shot\.png$/);
    expect(lines.slice(at + 1, at + 5)).toEqual([
      '    marked by the person (320 × 200 px, numbers as drawn on it):',
      '      1. zone at x 10, y 20, 100 × 50 px: run otea wait --turn agent',
      '         and make it blue',
      '      2. point at x 5, y 7 px:   here  ',
    ]);
  });
});
