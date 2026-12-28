import { basename, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type AssistantAgents,
  assistantAgents,
  assistantAgentsMax,
} from '../app/assistant-agents.ts';
import { assistantView } from '../app/assistant-waiting.ts';
import { syncBoardPresets } from '../app/boards.ts';
import { listCollectionViews, typeOfItem } from '../app/collections.ts';
import { sizeOf } from '../app/disk-size.ts';
import { evidenceDir } from '../app/evidence.ts';
import { repoOfItem } from '../app/gates.ts';
import {
  forgetProjectPath,
  keyOf,
  kindOf,
  listProjects,
  openRegistry,
  relinkProjectPath,
  withRegistry,
} from '../app/home.ts';
import { type Item, listItems } from '../app/items.ts';
import type { Launcher } from '../app/launcher.ts';
import { boardRoundOf, liveBoards, rowFactsOf } from '../app/next.ts';
import { type NotesSummary, notesSummary } from '../app/notes.ts';
import { type PaperworkView, paperworkView } from '../app/paperwork.ts';
import { itemEntriesOf, offItemsOf, unverifiedOf } from '../app/pending.ts';
import { listAgents } from '../app/presence.ts';
import { type Priority, priorityOf } from '../app/priority.ts';
import { addPathToProject, databasePath, type Env, type Project } from '../app/project.ts';
import {
  identityAt,
  listRepos,
  type RemoteAdded,
  type Repo,
  readReposAtFolder,
  remotesAddedLater,
  reposInside,
} from '../app/repos.ts';
import { agentsFull } from '../app/wake-hearing.ts';
import { CommandFailure } from '../cli/command.ts';
import { hasOteaGitHook, hasOutdatedGitHook, installGitHook } from '../cli/hooks.ts';
import type { AgentStatus } from '../core/agent-status.ts';
import type { AssistantView } from '../core/assistant.ts';
import type { AssistantLink } from '../core/assistant-link.ts';
import { boardThen } from '../core/board/then.ts';
import { OteaError } from '../core/errors.ts';
import type { PendingEntry } from '../core/pending.ts';
import { type TypeView, typeViews } from '../core/views.ts';
import { countedOff, coversItem } from '../core/waiting.ts';
import { stateLabel } from '../core/workflow.ts';
import { type EventRecord, selectEvents, selectStateEntries } from '../store/queries.ts';
import type { Storage } from '../store/registry.ts';
import type { ServedPath, ServedProject } from './hub.ts';

export type OverviewPath = ServedPath;

// A project on this machine as the projects inbox and the switcher read it: what waits for you
// there and how much is with agents. Every one is served here, at /p/<id>/.
export type ProjectOverview = {
  id: string;
  name: string;
  storage: Storage;
  // The project the page asking is on.
  current: boolean;
  paths: OverviewPath[];
  // Open items on your turn, each with its type's icon.
  waiting: WaitingItem[];
  // What waits for you there that is no item: a refiner's question on a Bandeja note, the
  // assistant's own questions, what agents escalated while it is away (app/pending.ts).
  asking?: AskedEntry[];
  // Only with a board that has no worker among what waits.
  starting?: ProjectStarting;
  // How many notices of agents the person did not start wait apart in its Te toca (app/pending.ts
  // `unverifiedOf`): in no count.
  strangers?: number;
  // Open items on an agent's turn.
  withAgents: number;
  // The agents there that are not away, and the away ones that left an item stuck, each with the
  // server's own word for what it is doing now (core/agent-status.ts): the switcher and «Todos los
  // proyectos» say it as it is, never derive it. One whose session is not known to have ended is
  // «silent», never «away».
  agents: AgentGlimpse[];
  open: number;
  // Why its items could not be read (its data is missing, say).
  unavailable?: string;
};

// `noNews`: it left an item stuck and its session is not known to have ended («sin noticias»), which
// is not the plain `silent` of an agent that says nothing for a while («sin novedades»).
export type AgentGlimpse = {
  name: string;
  status: AgentStatus;
  holding: number;
  noNews?: true;
};

// `aboutTitle`: the title of the item a question is about, which a page holding no items of that
// project cannot read, so its row names it as the project's own Te toca does.
export type AskedEntry = PendingEntry & { aboutTitle?: string };

// The agents the assistant may start, as the desk reads them (`GET /api/assistant`).
export type AgentsLimitView = { mode: AssistantAgents; max: number | null; full?: true };

export function agentsLimitOf(project: Project): AgentsLimitView {
  return {
    mode: assistantAgents(project),
    max: assistantAgentsMax(project) ?? null,
    // The wake's own judgement: the desk says «waits for a free place» and counts nothing.
    ...(agentsFull(project, () => new Date().toISOString()) ? { full: true as const } : {}),
  };
}

// What says who starts a worker in a project (ui listening.ts `whoStarts`), for a board with none
// seen from another project's page.
export type ProjectStarting = {
  assistant: AssistantView | null;
  link?: Pick<AssistantLink, 'mode' | 'state'>;
  agents: AgentsLimitView;
};

// An item that waits for the person, with what a Te toca row says of it, so a page that holds no
// board nor history of that project draws it in the same words: the page of all projects.
// `waitsAs` and `since`: what `otea pending` says of it (app/pending.ts), so no page says «to
// review» of a stuck item or of a step of theirs.
export type WaitingItem = Item & {
  icon?: string;
  // The step it is on in words (a board's steps are hidden ids), as its type names it.
  stateName: string;
  waitsAs: WaitsAs;
  since: string | null;
  // Its type's words and moves (its fields are left out).
  typeView: TypeView;
  // On a published board: there a step being done that waits for them is their own step, and
  // `leadsTo` is where it goes next by default.
  onBoard: boolean;
  leadsTo?: string;
  // The item as `/items` annotates it for Te toca's row.
  round?: number;
  enteredAt?: string;
  notes?: NotesSummary;
  priority?: Priority;
  // The assistant's card that acts on it (send it back, drop it): its own decision, not a second one.
  card?: NonNullable<PendingEntry['card']>;
  // Who took it, gave it back and moved it: the history the row reads who handed it over from.
  moves: (EventRecord & { itemId: string })[];
};

export type WaitsAs = 'question' | 'review' | 'step' | 'stuck';

const MOVES: ReadonlySet<string> = new Set(['claimed', 'released', 'transitioned']);

type Counts = Pick<
  ProjectOverview,
  'waiting' | 'withAgents' | 'agents' | 'open' | 'starting' | 'strangers'
> & {
  asking: AskedEntry[];
};

// The link of the assistant Otea holds for a project, as this server's host of it knows it.
export type LinkOf = (id: string) => Pick<AssistantLink, 'mode' | 'state'> | undefined;

function waitingItemsOf(
  project: Project,
  items: readonly Item[],
  entries: ReadonlyMap<string, PendingEntry>,
  cards: ReadonlyMap<string, NonNullable<PendingEntry['card']>>,
): WaitingItem[] {
  if (entries.size === 0) return [];
  const boards = liveBoards(project);
  const entered = selectStateEntries(project.db);
  const priority = priorityOf(project.db);
  return items.flatMap((item) => {
    const entry = entries.get(item.id);
    if (!entry) return [];
    const type = typeOfItem(project, item);
    const view = typeViews([type])[0] as TypeView;
    const def = boards.find((board) => board.collection === item.collection)?.def;
    const round = boardRoundOf(project, item, boards);
    const enteredAt = entered.get(item.id);
    const notes = notesSummary(project, item, boards);
    const order = priority.get(item.id);
    const card = cards.get(item.id);
    const leadsTo = def ? boardThen(def, item) : undefined;
    return [
      {
        ...item,
        ...rowFactsOf(project, item, boards),
        ...(type.icon === undefined ? {} : { icon: type.icon }),
        stateName: stateLabel(type.workflow, item.state),
        waitsAs: entry.kind as WaitsAs,
        since: entry.since,
        typeView: { ...view, fields: [] },
        onBoard: def !== undefined,
        ...(leadsTo === undefined ? {} : { leadsTo }),
        ...(round === undefined ? {} : { round }),
        ...(enteredAt === undefined ? {} : { enteredAt }),
        ...(notes === undefined ? {} : { notes }),
        ...(order === undefined || Object.keys(order).length === 0 ? {} : { priority: order }),
        ...(card === undefined ? {} : { card }),
        moves: selectEvents(project.db, item.id)
          .filter(({ type: kind }) => MOVES.has(kind))
          .map((event) => ({ ...event, itemId: item.id })),
      },
    ];
  });
}

export function countsOf(project: Project, link?: ReturnType<LinkOf>): Counts {
  // A board published from another process joins the catalog before anything reads its items.
  syncBoardPresets(project);
  const at = new Date().toISOString();
  const now = () => at;
  const all = listItems(project, {}, now);
  const open = all.filter((item) => item.turn !== 'none');
  // A question may be about a closed item: the title is read over every one.
  const titles = new Map(all.map((item) => [item.id, item.title]));
  // Whoever let a lease run out on an open item (the item is stuck): the project's own menu lists
  // it, so every view does, in the same word.
  const lapsed = open.filter((item) => item.turn === 'agent' && item.expiredLease);
  const leftStuck = new Set(lapsed.map((item) => item.expiredLease?.holder));
  // «Ausente» is only of a session known to have ended; with no word of it, it is «sin noticias».
  const ended = new Set(
    lapsed
      .filter((item) => item.expiredLease?.gone || item.expiredLease?.session === 'closed')
      .map((item) => item.expiredLease?.holder),
  );
  // What waits for you is what `otea pending` and Te toca list, by the one rule (core/waiting.ts):
  // your turn, and the work of an agent that went quiet, yours to restart or reassign (ONB3-5).
  const entries = new Map(itemEntriesOf(project, open, now).map((entry) => [entry.ref, entry]));
  const ids = new Set(entries.keys());
  const off = offItemsOf(project, now);
  const cards = new Map(
    off.flatMap((entry) =>
      coversItem(entry, ids) && entry.about !== undefined && entry.card !== undefined
        ? [[entry.about, entry.card] as const]
        : [],
    ),
  );
  const starting = off.some((entry) => entry.kind === 'worker')
    ? {
        starting: {
          assistant: assistantView(project.db) ?? null,
          ...(link
            ? { link: { mode: link.mode, ...(link.state ? { state: link.state } : {}) } }
            : {}),
          agents: agentsLimitOf(project),
        },
      }
    : {};
  const apart = unverifiedOf(project, now);
  const strangers = apart.listed.length + apart.more;
  return {
    ...starting,
    ...(strangers > 0 ? { strangers } : {}),
    waiting: waitingItemsOf(project, open, entries, cards),
    // A card of the assistant that acts on an item that waits is that item (core/waiting.ts).
    asking: countedOff(off, ids).map((entry) => {
      const aboutTitle = entry.about === undefined ? undefined : titles.get(entry.about);
      return aboutTitle === undefined ? entry : { ...entry, aboutTitle };
    }),
    // An item waiting on a teammate is with no agent either (D-2e8543).
    withAgents: open.filter((item) => !ids.has(item.id) && !item.waitingOn).length,
    // The agents there that take items: the assistant and a refiner are agents of their own kind,
    // never counted as the ones that do the work (the same rule as the desk's pill, ui listening.ts).
    agents: listAgents(project.db)
      .filter((agent) => agent.role !== 'assistant' && agent.role !== 'refiner')
      .filter((agent) => agent.status !== 'away' || leftStuck.has(agent.name))
      .map((agent): AgentGlimpse => {
        const each = { name: agent.name, holding: agent.holding.length };
        return agent.status === 'away' && !ended.has(agent.name)
          ? { ...each, status: 'silent', noNews: true }
          : { ...each, status: agent.status };
      }),
    open: open.length,
  };
}

const NOTHING: Counts = { waiting: [], asking: [], withAgents: 0, agents: [], open: 0 };

function overviewOf(served: ServedProject, currentId: string, linkOf?: LinkOf): ProjectOverview {
  const { id, name, storage, paths, project } = served;
  const base = { id, name, storage, paths, current: id === currentId };
  if (!project) {
    return { ...base, ...NOTHING, unavailable: served.unavailable ?? `${name} is not available` };
  }
  try {
    return { ...base, ...countsOf(project, linkOf?.(id)) };
  } catch (error) {
    const unavailable = error instanceof Error ? error.message : String(error);
    return { ...base, ...NOTHING, unavailable };
  }
}

// Every project this server serves, by name; `currentId` is the one the page asking is on.
export function projectOverviews(
  served: readonly ServedProject[],
  currentId: string,
  linkOf?: LinkOf,
): ProjectOverview[] {
  return served.map((each) => overviewOf(each, currentId, linkOf));
}

export type GateKind = 'hard' | 'soft';

// A repo of the project: a linked repo, or one inside a linked folder. Its name is what a repo
// task's `repo` field holds: the name the project gives it (app/repos.ts), or its folder's name
// while the project does not know it. `remote`: it has an origin, so its pushes leave the machine.
// `hookOutdated`: an older Otea wrote its pre-push hook, which lets a push through when Otea cannot
// check it; otea hook install --git updates it.
export type RepoSettings = {
  name: string;
  folder: string;
  gate: GateKind;
  items: number;
  remote: boolean;
  hookOutdated?: true;
};

export type PathSettings = OverviewPath & { repos: RepoSettings[] };

export type ProjectSettings = {
  id: string;
  name: string;
  storage: Storage;
  root: string;
  dataDir: string;
  // A local project is not in the registry: its one folder cannot be relinked or forgotten.
  registered: boolean;
  database: { path: string; bytes: number };
  evidence: { path: string; bytes: number; files: number };
  items: number;
  collections: Array<{ name: string; preset: string }>;
  paths: PathSettings[];
  // «The assistant may start agents: yes / ask me / no» (app/assistant-agents.ts).
  assistantAgents: AssistantAgents;
  // Who does the project's paperwork, and whether Otea's offer to is still open (app/paperwork.ts).
  paperwork: PaperworkView & { remoteAdded: RemoteAdded[] };
};

// `itemRepos`: the repository each item's branch is in (a board's guard reads it from a field);
// `known`: the repos the project knows, by what identifies them.
type RepoNames = { itemRepos: readonly unknown[]; known: readonly Repo[] };

function repoOf(path: string, parent: string, { itemRepos, known }: RepoNames): RepoSettings {
  const identity = identityAt(path);
  const name = known.find((repo) => repo.identity === identity)?.name ?? basename(path);
  return {
    name,
    folder: relative(parent, path).replaceAll('\\', '/') || '.',
    gate: hasOteaGitHook(path) ? 'hard' : 'soft',
    items: itemRepos.filter((repo) => repo === name).length,
    remote: identity?.startsWith('remote:') ?? false,
    ...(hasOutdatedGitHook(path) ? { hookOutdated: true as const } : {}),
  };
}

// The repos a path holds: itself when it is a linked repo, the ones inside a linked folder.
function reposAt(path: OverviewPath): string[] {
  if (path.missing) return [];
  return path.kind === 'repo' ? [path.path] : reposInside(path.path);
}

function pathSettings(path: OverviewPath, names: RepoNames): PathSettings {
  return { ...path, repos: reposAt(path).map((repo) => repoOf(repo, path.path, names)) };
}

// Parent folders first, then linked repos, and the missing ones last.
const byPlace = (a: OverviewPath, b: OverviewPath) =>
  Number(a.missing) - Number(b.missing) || Number(a.kind === 'repo') - Number(b.kind === 'repo');

// The paths the project links, as the registry has them; a local project's one folder.
function projectPaths(project: Project, env: Env): OverviewPath[] {
  const { identity, root } = project;
  const listed = withRegistry(env, listProjects)?.find((each) => each.id === identity.id);
  return listed?.paths ?? [{ path: root, kind: kindOf(root), missing: false }];
}

export function projectSettings(project: Project, env: Env = process.env): ProjectSettings {
  const { identity, storage, root, dataDir } = project;
  const listed = withRegistry(env, listProjects)?.find((each) => each.id === identity.id);
  const paths = projectPaths(project, env);
  const items = listItems(project);
  const boards = liveBoards(project);
  const itemRepos = items.map((item) => repoOfItem(project, item, boards));
  const names = { itemRepos, known: listRepos(project, env) };
  const database = databasePath(dataDir);
  const evidence = evidenceDir(dataDir);
  return {
    ...identity,
    storage,
    root,
    dataDir,
    registered: listed !== undefined,
    database: { path: database, bytes: sizeOf(database).bytes + sizeOf(`${database}-wal`).bytes },
    evidence: { path: evidence, ...sizeOf(evidence) },
    items: items.length,
    collections: listCollectionViews(project).map(({ name, preset }) => ({ name, preset })),
    paths: [...paths].sort(byPlace).map((path) => pathSettings(path, names)),
    assistantAgents: assistantAgents(project),
    // With the remotes Otea was never told of (added after it first saw a repository), so the person
    // learns of them here, where they turn Otea's landing on, and says «same project» with one tap.
    paperwork: { ...paperworkView(project), remoteAdded: remotesAddedLater(project, env) },
  };
}

function inRegistry<T>(env: Env, use: (registry: DatabaseSync) => T): T {
  const registry = openRegistry(env);
  try {
    return use(registry);
  } finally {
    registry.close();
  }
}

// A path this project links, or an error: the settings of one project never touch another's.
function ownPath(registry: DatabaseSync, project: Project, path: string): void {
  const key = keyOf(path).pathKey;
  const own = listProjects(registry)
    .find((each) => each.id === project.identity.id)
    ?.paths.some((linked) => keyOf(linked.path).pathKey === key);
  if (!own) throw new OteaError('not_found', `${path} is not a path of ${project.identity.name}`);
}

// Links another folder to this project; a local project has no registry entry to link it to.
export function addPath(project: Project, path: string, env: Env = process.env): OverviewPath {
  if (project.storage === 'local') {
    throw new OteaError('forbidden', 'A local project has one folder; run otea migrate first');
  }
  const linked = addPathToProject(path, project.identity.id, env);
  readReposAtFolder(project, linked.path, env);
  return { path: linked.path, kind: linked.kind, missing: false };
}

export function relinkPath(
  project: Project,
  from: string,
  to: string,
  force: boolean,
  env: Env = process.env,
) {
  return inRegistry(env, (registry) => {
    ownPath(registry, project, from);
    const { link, match } = relinkProjectPath(registry, from, to, force);
    return { path: link.path, kind: link.kind, missing: false, match };
  });
}

export function forgetPath(project: Project, path: string, env: Env = process.env) {
  return inRegistry(env, (registry) => {
    ownPath(registry, project, path);
    const { link, remaining } = forgetProjectPath(registry, path);
    return { path: link.path, remaining };
  });
}

// What writing Otea's pre-push hook into the project's repos did: the repos it wrote it into, and
// the ones it left alone with why (a pre-push hook of their own, which Otea never overwrites).
export type GitHookInstall = {
  installed: Array<{ repo: string; path: string }>;
  refused: Array<{ repo: string; message: string }>;
};

// Writes Otea's pre-push hook into every repo of the project that has none, so a push the boards
// refuse is refused by git too (P2S-R3-1); a repo that has it already is left as it is. `otea` is
// how the hook runs this Otea again, as otea hook install --git writes it.
export function installGitHooks(
  project: Project,
  otea: Launcher,
  env: Env = process.env,
): GitHookInstall {
  const repos = [...new Set(projectPaths(project, env).flatMap(reposAt))];
  const known = listRepos(project, env);
  const nameOf = (path: string) => {
    const identity = identityAt(path);
    return known.find((repo) => repo.identity === identity)?.name ?? basename(path);
  };
  const result: GitHookInstall = { installed: [], refused: [] };
  for (const repo of repos.filter((path) => !hasOteaGitHook(path))) {
    try {
      const change = installGitHook(repo, otea);
      result.installed.push({ repo: nameOf(repo), path: change.path });
    } catch (error) {
      if (!(error instanceof CommandFailure)) throw error;
      result.refused.push({ repo: nameOf(repo), message: error.message });
    }
  }
  return result;
}
