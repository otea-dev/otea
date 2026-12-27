import type { DatabaseSync } from 'node:sqlite';
import type { BoardDefinition } from '../core/board/model.ts';
import type { Message } from '../core/conversation.ts';
import { type Liking, likingOfStored, likingOfWords } from '../core/diagram-look.ts';
import { OteaError } from '../core/errors.ts';
import { closeQuestions, selectMessage } from '../store/conversation.ts';
import { deletePreference, selectPreference, upsertPreference } from '../store/machine.ts';
import { withMachine } from './machine.ts';
import type { Env, Project } from './project.ts';

// How the person likes their diagrams, as a starting point: the agent chooses, in colour, or sober.
// One answer for this computer (machine.db), read by every desk, phone and `otea next`. Only the
// person's own answer writes it: a tap on the assistant's one question, or Preferences on the
// signed-in page. No command or tool of an agent does.

const KEY = 'diagram_style';
const ASKED = 'diagram_style_asked';

export function diagramStyle(machine: DatabaseSync): Liking | undefined {
  const value = selectPreference(machine, KEY);
  if (value === undefined) return undefined;
  try {
    return likingOfStored(JSON.parse(value));
  } catch {
    // Not what this build writes: as if nothing was said.
    return undefined;
  }
}

export function setDiagramStyle(machine: DatabaseSync, liking: Liking | undefined): void {
  if (!liking) {
    deletePreference(machine, KEY);
    return;
  }
  upsertPreference(machine, KEY, JSON.stringify(liking));
}

// Whether the question is still to be asked: nothing said yet, and never asked on this computer.
export function styleUnasked(machine: DatabaseSync): boolean {
  return diagramStyle(machine) === undefined && selectPreference(machine, ASKED) === undefined;
}

// The assistant's one question, said with `say`: refused when there is nothing to ask.
export function askingStyle<T>(env: Env, say: () => T): T {
  return withMachine(env, (machine) => {
    if (diagramStyle(machine))
      throw new OteaError(
        'invalid_fields',
        'Not said: the person already chose how their diagrams look (they change it in Preferences). Do not ask it',
      );
    if (!styleUnasked(machine))
      throw new OteaError(
        'invalid_fields',
        'Not said: that question was already asked once. The agent chooses the look until the person says',
      );
    const said = say();
    upsertPreference(machine, ASKED, '1');
    return said;
  });
}

// The person's tap on an answer of the question, read by its words, so a question asked when there
// were four answers is read too. Words of their own, or leaving it to the assistant, say none. Only
// the signed-in page's answer route calls this.
export function keepAnsweredStyle(
  project: Project,
  machine: DatabaseSync,
  question: number,
  answer: Message,
): boolean {
  const asked = selectMessage(project.db, question);
  if (asked?.asks !== 'diagram_style') return false;
  const option = answer.choice?.mode === 'option' ? answer.choice.option : null;
  const words = option === null ? undefined : asked.options?.[option - 1];
  const liking = words === undefined ? undefined : likingOfWords(words);
  if (!liking) return false;
  setDiagramStyle(machine, liking);
  return true;
}

// Chosen elsewhere: the question stops waiting for the person.
export function closeStyleQuestions(project: Project, at: string): number {
  return closeQuestions(project.db, { asks: 'diagram_style' }, at, 'settled');
}

// A board some step of which hands in a diagram, as required or on a condition.
export function asksDiagram(def: BoardDefinition): boolean {
  return def.steps.some(({ hand }) =>
    hand.some(({ ref, req }) => req !== 'no' && def.parts[ref]?.kind === 'diagram'),
  );
}

// The person's liking for the text of a step: read only for a board that asks for a diagram, or an
// item whose words do (`asked`), and a machine file that cannot be read says nothing.
export function styleFor(def: BoardDefinition, env: Env, asked = false): Liking | undefined {
  if (!asked && !asksDiagram(def)) return undefined;
  try {
    return withMachine(env, diagramStyle);
  } catch {
    return undefined;
  }
}
