// `otea attend <message>`: everything a helper needs to answer one message of the person's, in one
// command (docs/specs/2026-12-22-assistant-light.md): its instructions, the message and the talk before
// it, the topics, the state of the items it is about, what waits, and the fields an item is made with.
// It reads as the wake does (wake-carry.ts), so it marks read only what it printed.

import { listBoardSummaries } from '../app/boards.ts';
import { getCollection, presetOf } from '../app/collections.ts';
import { pendingOf } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { projectLanguage } from '../app/project-language.ts';
import type { Performer } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import { helperRules } from '../core/helper-text.ts';
import { countPending, isUnanswered, selectMessage } from '../store/conversation.ts';
import { type Carried, carryWake, type View } from './wake-carry.ts';

// The most boards whose fields are spelled out; the others are named.
const BOARDS_SHOWN = 4;

// How an item of each of the project's boards is made, so a request needs no other read.
export function boardsToCreate(project: Project): string[] {
  const boards = listBoardSummaries(project).filter(
    ({ builtin, collection, liveVersion, status }) =>
      !builtin && collection !== null && liveVersion !== null && status !== 'draft',
  );
  const lines = boards.slice(0, BOARDS_SHOWN).map(({ collection }) => {
    const preset = presetOf(project, getCollection(project.db, collection as string));
    // Every field a new item takes, the optional ones in brackets: a board may not require the lines
    // of how to check it, and the assistant writes them all the same.
    const fields = Object.entries(preset.fields)
      .filter(([key]) => key !== 'title')
      .map(([key, spec]) => {
        const name = spec.label ?? key;
        const field = `--field "${name}=${spec.values ? `<${spec.values.join('|')}>` : '<...>'}"`;
        return spec.required === 'create' ? field : `[${field}]`;
      });
    return `  otea create --collection ${collection} --title "<title>" ${fields.join(' ')}`.trimEnd();
  });
  if (lines.length === 0) return [];
  const rest = boards.slice(BOARDS_SHOWN).map(({ collection }) => collection);
  return [
    'Boards (title and fields of a new item; in brackets, not required):',
    ...lines,
    ...(rest.length === 0 ? [] : [`  also: ${rest.join(', ')} (otea board <board>)`]),
  ];
}

export type Attended = Carried & { answered?: boolean };

export function attendMessage(
  project: Project,
  {
    cwd,
    me,
    performer,
    view,
    message,
  }: { cwd: string; me: string; performer: Performer; view: View; message: number },
): Attended {
  const asked = selectMessage(project.db, message);
  if (asked === undefined || asked.author !== 'person') {
    throw new OteaError('not_found', `Message ${message} is not a message of the person's`);
  }
  // Another helper, or the listening session, answered it: a second answer would be the same twice.
  if (!isUnanswered(project.db, message) && countPending(project.db).count === 0) {
    return {
      text: `Message ${message} is already answered: there is nothing to do. End with "Answered".`,
      items: [],
      answered: true,
    };
  }
  const carried = carryWake(
    project,
    {
      cwd,
      me,
      performer,
      view,
      pending: pendingOf(project, undefined, { blocks: false }),
      helper: true,
    },
    // As owed, so it comes whole whether something read it before or not.
    { kind: 'person_message', ref: String(message), owed: message, text: '' },
  );
  // Nothing read (the message could not be read here): the helper says so, and it stays owed.
  if (carried.commit === undefined) {
    throw new OteaError(
      'not_found',
      `Message ${message} could not be read here: read it with otea conversation --as ${me}`,
    );
  }
  return {
    ...carried,
    text: [
      helperRules(
        projectLanguage(project),
        performer.channel === 'mcp' ? '' : ` --as ${me}`,
        message,
      ),
      '',
      `Answer message ${message}.`,
      carried.text,
      ...boardsToCreate(project),
    ].join('\n'),
  };
}
