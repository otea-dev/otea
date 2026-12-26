import type { DatabaseSync } from 'node:sqlite';
import type { BoardDefinition } from '../core/board/model.ts';
import type { Message } from '../core/conversation.ts';
import { STYLE_ANSWERS, type Style } from '../core/diagram-look.ts';
import { OteaError } from '../core/errors.ts';
import { closeQuestions, selectMessage } from '../store/conversation.ts';
import { deletePreference, selectPreference, upsertPreference } from '../store/machine.ts';
import { withMachine } from './machine.ts';
import type { Env, Project } from './project.ts';

// How the person likes their diagrams: coloured or sober, boxes by what they are or all alike,
// icons or none. One answer for this computer (machine.db), read by every desk, phone and
// `otea next`. Only the person's own answer writes it: a tap on the assistant's one question, or
// Preferences and «Usar siempre así» on the signed-in page. No command or tool of an agent does.

const KEY = 'diagram_style';
const ASKED = 'diagram_style_asked';

export function diagramStyle(machine: DatabaseSync): Style | undefined {
  const value = selectPreference(machine, KEY);
  if (value === undefined) return undefined;
  try {
    const { colour, kinds, icons } = JSON.parse(value) as Partial<Style>;
    if ([colour, kinds, icons].every((each) => typeof each === 'boolean'))
      return { colour, kinds, icons } as Style;
  } catch {
    // Not what this build writes: as if nothing was said.
  }
  return undefined;
}

export function setDiagramStyle(machine: DatabaseSync, style: Style | undefined): void {
  if (!style) {
    deletePreference(machine, KEY);
    return;
  }
  const { colour, kinds, icons } = style;
  upsertPreference(machine, KEY, JSON.stringify({ colour, kinds, icons }));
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
        'Not said: that question was already asked once. Diagrams are made in colour until the person chooses',
      );
    const said = say();
    upsertPreference(machine, ASKED, '1');
    return said;
  });
}

// The person's tap on an answer of the question, whose options are in the order of STYLE_ANSWERS.
// Words of their own, or leaving it to the assistant, say none of the four. Only the signed-in
// page's answer route calls this.
export function keepAnsweredStyle(
  project: Project,
  machine: DatabaseSync,
  question: number,
  answer: Message,
): boolean {
  if (selectMessage(project.db, question)?.asks !== 'diagram_style') return false;
  const option = answer.choice?.mode === 'option' ? answer.choice.option : null;
  const style = option === null ? undefined : STYLE_ANSWERS[option - 1];
  if (!style) return false;
  setDiagramStyle(machine, style);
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

// The person's style for the text of a step: read only for a board that asks for a diagram, or an
// item whose words do (`asked`), and a machine file that cannot be read says nothing (the diagram
// is made with the default).
export function styleFor(def: BoardDefinition, env: Env, asked = false): Style | undefined {
  if (!asked && !asksDiagram(def)) return undefined;
  try {
    return withMachine(env, diagramStyle);
  } catch {
    return undefined;
  }
}
