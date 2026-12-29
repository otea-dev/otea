import type { AgentStatus } from '../../src/core/agent-status.ts';
import { projectPage } from './base.ts';
import { listOf, t } from './i18n/i18n.ts';
import { hashFor } from './selection.ts';
import type { ProjectAgent, ProjectOverview, WaitingItem } from './types.ts';

// An agent in one of the projects, with the server's status for it there (core/agent-status.ts).
export type AcrossAgent = ProjectAgent & {
  project: Pick<ProjectOverview, 'id' | 'name' | 'current'>;
};

// What needs a look first: no signal, then away (it left an item stuck), then at work, then
// waiting, then merely connected.
const ATTENTION: readonly AgentStatus[] = ['silent', 'away', 'working', 'listening', 'connected'];

// The agents of every readable project, the ones that need a look first. The same agent working in
// two projects is two rows: each is its own session of work. The server lists an away agent only
// while it has an item stuck; every one it lists is shown, in the word it has everywhere.
export function agentsAcross(projects: readonly ProjectOverview[]): AcrossAgent[] {
  return projects
    .filter((project) => project.unavailable === undefined)
    .flatMap((project) =>
      (project.agents ?? []).map((agent) => ({
        ...agent,
        project: { id: project.id, name: project.name, current: project.current },
      })),
    )
    .sort(
      (a, b) =>
        ATTENTION.indexOf(a.status) - ATTENTION.indexOf(b.status) ||
        a.project.name.localeCompare(b.project.name) ||
        a.name.localeCompare(b.name),
    );
}

// How many things wait for you in a project: its items on your turn, and what asks you that is no
// item (a question on a note, the assistant's, what agents escalated while it is away).
export const waitingIn = (project: Pick<ProjectOverview, 'waiting' | 'asking'>): number =>
  project.waiting.length + (project.asking?.length ?? 0);

// What waits for you outside the project this server serves: for a line beside the switcher.
export function waitingElsewhere(projects: readonly ProjectOverview[]): {
  count: number;
  projects: number;
} {
  const others = projects.filter((project) => !project.current && waitingIn(project) > 0);
  return {
    count: others.reduce((sum, project) => sum + waitingIn(project), 0),
    projects: others.length,
  };
}

// What waits in every project: this one's number as its own Te toca says it, plus the others'.
export const everywhereCount = (yours: number, projects: readonly ProjectOverview[]): number =>
  yours + waitingElsewhere(projects).count;

// The projects no number of every one can count, said beside that number; none when all were read.
export function leftOutOf(projects: readonly ProjectOverview[]): string | undefined {
  const unread = projects.filter((project) => project.unavailable !== undefined);
  if (unread.length === 0) return undefined;
  const names = listOf(unread.map((project) => project.name));
  return t('all.unread', { count: unread.length, projects: names });
}

// What the row of a project that could not be read says.
export function unreadLine(project: Pick<ProjectOverview, 'name' | 'unavailable'>): string {
  const reason = t(`projects.why.${project.unavailable ?? 'unreadable'}`);
  return t('projects.unavailable', { name: project.name, reason });
}

// Where a row of the inbox leads: the item, here or on its project's page of this same server.
export function itemHref(project: ProjectOverview, item: WaitingItem): string {
  if (project.current) return hashFor(item.id);
  return projectPage(project.id, hashFor(item.id));
}

// `stay`: the hash to open the other project at (Hablar stays Hablar when you switch).
export function projectHref(
  project: Pick<ProjectOverview, 'id' | 'current'>,
  stay?: string,
): string {
  if (project.current) return '#/';
  return projectPage(project.id, stay);
}

// The first path of a project that is still there, to name where it lives.
export function whereOf(project: Pick<ProjectOverview, 'paths'>): string | undefined {
  return (project.paths.find((path) => !path.missing) ?? project.paths[0])?.path;
}

// A folder, said short: from the home folder as «~/», and only its last two names when it is deep
// (`C:\Users\ana\AppData\Local\Temp\run\scratch\shop` reads «…/scratch/shop», not the whole way).
// The full path is the tooltip's.
export function placeOf(path: string): string {
  const slashed = path.replace(/\\/g, '/');
  const drive = /^[A-Za-z]:/.exec(slashed)?.[0] ?? '';
  const parts = slashed.slice(drive.length).split('/').filter(Boolean);
  const homed = (parts[0] === 'Users' || parts[0] === 'home') && parts.length > 2;
  const names = homed ? parts.slice(2) : parts;
  if (names.length === 0) return path;
  // The home folder is «~/»; any other place keeps its drive, if it has one.
  const start = homed ? '~/' : `${drive}/`;
  return names.length <= 3
    ? `${start}${names.join('/')}`
    : `${start}…/${names.slice(-2).join('/')}`;
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

// A size in bytes, in the largest unit that keeps it at 1 or more, with one decimal under 10.
export function sizeLabel(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const shown = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown} ${UNITS[unit]}`;
}
