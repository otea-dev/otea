import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentPrompt,
  type JoinFacts,
  type PromptKind,
  type RoleFacts,
  rolePrompt,
} from '../core/agent-prompts.ts';
import { guardedBranch, worksOnBranches } from '../core/board/model.ts';
import type { Lang } from '../core/board/template-words.ts';
import { OteaError } from '../core/errors.ts';
import type { WorkerCopy } from '../core/worker-text.ts';
import { assistantName } from './assistant.ts';
import { assistantAgents, assistantAgentsMax } from './assistant-agents.ts';
import { hasOwnBoards, listBoardSummaries } from './boards.ts';
import { allChecks } from './checks.ts';
import { getCollection } from './collections.ts';
import type { Context } from './context.ts';
import { listItems, systemClock } from './items.ts';
import { liveBoardOf } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { listAgents } from './presence.ts';
import type { Env } from './project.ts';
import { turnsAreOn } from './turns.ts';

// A project as the prompts read it: its folder too, when known.
type Place = Context & { root?: string };

// Whether the project's folder is a git repository: a plain folder (a page kept by someone who
// never uses git) gets prompts with no repository, history, CI or worktree in them.
function isRepo({ root }: Place): boolean {
  return root === undefined || existsSync(join(root, '.git'));
}

// The board a worker's text names: one that exists in the project, by the name it has there. The
// name goes into commands the worker runs, so one with a quote, a backtick or a control character
// (a newline above all) is refused: it could not be read back as one argument.
export function roleBoard(ctx: Context, name: string): string {
  if (name.trim() === '' || /[\p{Cc}"'`]/u.test(name))
    throw new OteaError(
      'invalid_name',
      'A board is named without quotes, backticks or line breaks',
    );
  return getCollection(ctx.db, name).name;
}

// What a worker's text is filled with for a board: its name and whether its work is code, a git
// repository whose board protects a branch. A notes or to-do board, or a folder with no git, gets
// no worktree, merge or land sync in its text. A board with no live definition (one still on a
// preset) says nothing about branches, so it follows the repository alone.
export function roleFacts(
  ctx: Place,
  name: string,
): { board: string; code: boolean; copy?: WorkerCopy } {
  const board = roleBoard(ctx, name);
  const live = liveBoardOf(ctx, board);
  const protectsBranch = live === undefined || guardedBranch(live.def) !== undefined;
  const code = isRepo(ctx) && protectsBranch;
  // Where Otea prepares, checks and lands, the claim gives the copy and the checks accepted are Otea's:
  // the text says so, with their names (the person's words, as they accepted them).
  const copy: WorkerCopy | undefined =
    code && live !== undefined && paperworkOf(ctx) === 'otea'
      ? {
          checks: [
            ...new Set(
              allChecks(ctx).flatMap(({ config }) =>
                config.checks.filter(({ when }) => when !== 'manual').map(({ name: each }) => each),
              ),
            ),
          ],
        }
      : undefined;
  return { board, code, ...(copy === undefined ? {} : { copy }) };
}

// The project as an agent joining it reads it: each published board of the person's (Pedidos
// aside) with the steps an agent does and how many items wait for an agent with nobody holding
// them, and the names of the agents working now.
export function joinFacts(ctx: Place, now = systemClock): JoinFacts {
  const boards = listBoardSummaries(ctx)
    .filter(
      ({ builtin, liveVersion, collection }) => !builtin && liveVersion !== null && collection,
    )
    .flatMap(({ collection }) => {
      const live = collection ? liveBoardOf(ctx, collection) : undefined;
      if (!collection || !live) return [];
      const agentSteps = live.def.steps
        .filter(({ doer }) => doer === 'any')
        .map(({ name }) => name);
      const waiting = listItems(ctx, { collection, turn: 'agent' }, now).filter(
        ({ lease }) => !lease,
      ).length;
      return [{ name: live.def.name, agentSteps, waiting, branches: worksOnBranches(live.def) }];
    });
  // Working: connected now, or holding an item while Otea cannot tell its session ended: a long
  // step runs with no wait and no otea call. Its name is taken either way.
  const working = listAgents(ctx.db, now)
    .filter(({ live, holding, sessionEnded }) => live || (holding.length > 0 && !sessionEnded))
    .map(({ name }) => name);
  // Nobody works there now: the one joining has nobody to join.
  return {
    boards,
    working,
    ...(working.length === 0 ? { first: true } : {}),
    repo: isRepo(ctx),
  };
}

// The facts a prompt of the moment is written from: the join prompt reads the whole project; the
// others only whether it is a git repository.
export function promptFacts(ctx: Place, moment: PromptKind, now = systemClock): JoinFacts {
  if (moment === 'join') return joinFacts(ctx, now);
  return { boards: [], working: [], repo: isRepo(ctx) };
}

// What the assistant's text is filled with for this project: whether the setting lets it start
// agents, and whether the project already has a board of its own (then its text has no onboarding:
// drafting the boards with the person is what an assistant does first only where there are none).
export function assistantFacts(
  ctx: Context,
  env: Env = process.env,
): Pick<RoleFacts, 'agents' | 'ownBoards' | 'max' | 'turns'> {
  return {
    agents: assistantAgents(ctx),
    ownBoards: hasOwnBoards(ctx),
    max: assistantAgentsMax(ctx),
    ...(turnsAreOn(env) ? { turns: true } : {}),
  };
}

// The moment a project is in when the person asked for no one in particular. The one first contact
// is the assistant's text (it onboards a project with no boards of its own): that is what a project
// with no board and no assistant gets. Once there are boards, or an assistant already holds the
// post (a second session would be refused), a new agent is one more to join the work.
export type Moment = PromptKind | 'assistant';

export function promptKindOf(ctx: Context): Moment {
  return hasOwnBoards(ctx) || assistantName(ctx.db) !== undefined ? 'join' : 'assistant';
}

// The text to paste for a moment, in the language asked.
export function promptFor(
  ctx: Place,
  moment: Moment,
  lang: Lang,
  now = systemClock,
  env: Env = process.env,
): string {
  if (moment === 'assistant') return rolePrompt('assistant', lang, assistantFacts(ctx, env));
  return agentPrompt(moment, lang, promptFacts(ctx, moment, now));
}
