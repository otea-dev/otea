import { findProject, withRegistry } from '../app/home.ts';
import { factsOf } from '../app/removal.ts';
import {
  type Facts,
  KEEP_DAYS,
  leftWords,
  type Removal,
  type Restored,
  removeProject,
  restoreProject,
  tidyTrash,
} from '../app/trash.ts';
import { OteaError } from '../core/errors.ts';
import { type Command, CommandFailure, UsageError } from './command.ts';
import { personOnly } from './person-only.ts';

// otea projects delete / restore: the person's, never an agent's (person-only.ts). The words say what
// the project holds and what stays, the same numbers the desk's window shows (app/removal.ts).

const ACT = 'deletes a project, with everything it holds';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// What it holds: what is zero is left out, what could not be read says so, and with nothing at all it
// says that in one line.
export function factLines(facts: Facts): string[] {
  const unknown = (what: string) => `${what}: not known (it could not be read)`;
  const lines: string[] = [];
  const count = (n: number | null, one: string, many: string, what: string, extra = '') => {
    if (n === null) lines.push(unknown(what));
    else if (n > 0) lines.push(`${plural(n, one, many)}${extra}`);
  };
  count(facts.items, 'item', 'items', 'items', facts.open === null ? '' : ` (${facts.open} open)`);
  if (facts.items !== null && facts.open === null) lines.push(unknown('open items'));
  count(facts.messages, 'message', 'messages', 'messages', ' of the conversation');
  count(facts.notes, 'note', 'notes', 'notes');
  if (facts.files === null || facts.bytes === null) lines.push(unknown('attached files'));
  else if (facts.files > 0) {
    lines.push(`${plural(facts.files, 'attached file', 'attached files')}, ${size(facts.bytes)}`);
  }
  count(facts.boards, 'board', 'boards', 'boards');
  if (facts.agents === null) lines.push(unknown('agents at work now'));
  else if (facts.agents.length > 0) {
    lines.push(
      `agents at work now: ${facts.agents.map(({ name, holding }) => `${name} (${plural(holding, 'item', 'items')})`).join(', ')}`,
    );
  }
  if (facts.phones === null) lines.push(unknown('paired phones'));
  else if (facts.phones > 0)
    lines.push(`${plural(facts.phones, 'paired phone', 'paired phones')} lose it`);
  return lines.length > 0 ? lines : ['nothing saved in it'];
}

// What stays, said before and after: the repository, its files, its hooks and the other projects.
export function stayLines(facts: Facts): string[] {
  return [
    'Stays untouched: the repository and its files, and every other project.',
    facts.hooks.length === 0
      ? 'No Otea git hook is installed in its folders.'
      : `Otea's git hook stays in ${facts.hooks.join(', ')}; take it out with otea hook remove --git in each (or otea uninstall --only repos).`,
  ];
}

function removalText(removal: Removal): string {
  if (removal.nothingKept) {
    return `Deleted ${removal.name} (${removal.id}): its data folder was missing, so nothing was kept and there is nothing to bring back`;
  }
  if (removal.status === 'kept') {
    if (removal.conflict) {
      return `Kept ${removal.name} (${removal.id}), but two folders hold its data (${removal.conflict.home} and ${removal.conflict.trash}): Otea keeps both and moved neither; remove the one that is not its, then it comes back with otea projects restore ${removal.id}`;
    }
    const held = removal.held
      ? '; another program still holds its folder, and Otea moves it into the trash as soon as that lets go'
      : '';
    return `Kept ${removal.name} (${removal.id}) for at least ${KEEP_DAYS} days: otea projects restore ${removal.id} brings it back, and it is deleted by itself after that${held}`;
  }
  if (removal.status === 'finishing') {
    return `Deleted ${removal.name} (${removal.id}); its folder is still to go: another program holds it, and Otea removes it as soon as that lets go (the next otea projects list finishes it)`;
  }
  return `Deleted ${removal.name} (${removal.id}) for good`;
}

export const projectsDelete: Command = {
  name: 'projects delete',
  summary: `Delete a project (id, or a name no other project has) with all it holds: items, conversation, files, boards. By default it is kept at least ${KEEP_DAYS} days and otea projects restore brings it back; --now deletes it for good and asks for the project's name (--name <name> in a script). Never touches the repository, its files or its git hooks, nor another project. A project with agents at work is refused unless --with-agents. The person's, never an agent's`,
  args: ['project'],
  options: {
    now: { flag: true },
    name: { placeholder: 'name' },
    'with-agents': { flag: true },
  },
  execute: async (input) => {
    await personOnly(input, 'otea projects delete', ACT);
    const [ref = ''] = input.args;
    tidyTrash(process.env, new Date(), { mayPurge: true });
    const project = withRegistry(process.env, (registry) => findProject(registry, ref));
    if (!project) throw new OteaError('not_found', 'No project is registered yet');
    const facts = factsOf(process.env, project);
    const now = input.flag('now');
    if (!now && input.option('name') !== undefined) {
      throw new UsageError('--name confirms --now; the 30 days kept need no name');
    }
    const said = [
      `${project.name} (${project.id}) holds:`,
      ...factLines(facts).map((l) => `  ${l}`),
    ];
    if ((facts.agents?.length ?? 0) > 0 && !input.flag('with-agents')) {
      throw new CommandFailure(
        'in_use',
        `${said.join('\n')}\nNothing was deleted: agents are at work in it, and their next command would answer that the project was deleted. Run it again with --with-agents if that is what you want`,
      );
    }
    if (now) {
      const typed =
        input.option('name') ??
        (await input.ask(
          `${[...said, ...stayLines(facts), `This deletes it for good and cannot be undone. Type the project's name (${project.name}) to confirm: `].join('\n')}`,
        ));
      if (typed === undefined) {
        throw new UsageError(
          `--now needs the project's name: type it at the prompt, or give --name ${JSON.stringify(project.name)}`,
        );
      }
      if (typed.trim() !== project.name) {
        throw new CommandFailure('forbidden', 'The name does not match: nothing was deleted');
      }
    }
    const removal = removeProject(process.env, project.id, {
      mode: now ? 'now' : 'keep',
      facts: () => facts,
    });
    return {
      data: { ...removal, facts },
      text: [removalText(removal), ...stayLines(facts)].join('\n'),
    };
  },
};

function restoredText(restored: Restored): string {
  const lines = restored.paths.map(({ path, result, takenBy }) =>
    result === 'linked'
      ? `  ${path}  linked`
      : result === 'gone'
        ? `  ${path}  linked, but the folder is gone: otea projects relink ${path} <new folder> when it is back`
        : `  ${path}  not linked: ${takenBy} has this folder now`,
  );
  const same =
    restored.sameName.length > 0
      ? [
          `Another project has the name ${restored.name} too (${restored.sameName.join(', ')}); tell them apart by id: ${restored.id}`,
        ]
      : [];
  return [
    `Restored ${restored.name} (${restored.id}), with everything it held`,
    ...same,
    ...lines,
  ].join('\n');
}

export const projectsRestore: Command = {
  name: 'projects restore',
  summary:
    "Bring back a project kept by otea projects delete, with its items, conversation, files, boards and folder links. A folder that is gone is linked all the same and said; one another project has now is not linked. The person's, never an agent's",
  args: ['project'],
  options: {},
  execute: async (input) => {
    await personOnly(input, 'otea projects restore', 'brings a deleted project back');
    const [ref = ''] = input.args;
    // No look before a restore: a look could delete the very project the person is bringing back.
    const restored = restoreProject(process.env, ref);
    return { data: restored, text: restoredText(restored) };
  },
};

// What `otea projects list` adds: the projects kept, apart, with the days they have left.
export function keptText(
  kept: {
    id: string;
    name: string;
    daysLeft: number;
    folderHeld: boolean;
    conflict?: { home: string; trash: string };
    alsoLive?: boolean;
    dataMissing?: boolean;
    unreadable?: boolean;
  }[],
): string {
  if (kept.length === 0) return '';
  const line = (each: (typeof kept)[number]) => {
    if (each.unreadable) {
      return `${each.id}  holds data in the trash but no manifest Otea can read: kept as it is (${each.conflict?.trash})`;
    }
    const left =
      each.daysLeft === 0
        ? 'less than a day left'
        : `at least ${plural(each.daysLeft, 'day', 'days')} left`;
    const notes = [
      each.folderHeld ? 'its folder moves when the program that holds it lets go' : '',
      each.alsoLive
        ? `a project with this id is registered and an older copy is parked in ${each.conflict?.trash}: both stay`
        : '',
      !each.alsoLive && each.conflict
        ? `two folders hold its data (${each.conflict.home} and ${each.conflict.trash}): both stay`
        : '',
      each.dataMissing ? 'its data folder is gone: nothing to bring back' : '',
    ].filter((note) => note !== '');
    return `${each.id}  ${each.name}  ${left}${notes.length > 0 ? `  (${notes.join('; ')})` : ''}`;
  };
  return ['Kept (otea projects restore <id> brings one back):', ...kept.map(line)].join('\n');
}
