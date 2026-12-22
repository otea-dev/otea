import { findProject, withRegistry } from '../app/home.ts';
import { databasePath } from '../app/project.ts';
import { factsOf } from '../app/removal.ts';
import {
  type Facts,
  KEEP_DAYS,
  type Kept,
  keptRef,
  leftWords,
  purgeKept,
  type Removal,
  type Restored,
  removeProject,
  restoreProject,
  tidyTrash,
  trashed,
} from '../app/trash.ts';
import { OteaError } from '../core/errors.ts';
import { standingOf } from '../core/standing.ts';
import { type Command, CommandFailure, UsageError } from './command.ts';
import { canBeRead } from './noted-sessions.ts';
import { personOnly } from './person-only.ts';

// otea projects delete / restore: the person's, never an agent's (person-only.ts). The words say what
// the project holds and what stays, the same numbers the desk's window shows (app/removal.ts).

const ACT = 'deletes a project, with everything it holds';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function size(bytes: number): string {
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

// A project that is kept (it is not in the registry): deleting it again is deleting it for good, with the
// same confirmation, so the terminal has the way the docs and migrate's refusal tell the person about.
async function deleteKept(input: Parameters<Command['execute']>[0], ref: string) {
  let kept: ReturnType<typeof keptRef>;
  try {
    kept = keptRef(process.env, ref);
  } catch (error) {
    if (error instanceof OteaError && error.code === 'not_found') {
      throw new OteaError(
        'not_found',
        `No registered or kept project "${ref}"; run otea projects list`,
      );
    }
    throw error;
  }
  if (!input.flag('now')) {
    throw new UsageError(
      `${kept.name} (${kept.id}) is kept already: otea projects delete ${kept.id} --now deletes it for good (its name is asked, or --name)`,
    );
  }
  const typed =
    input.option('name') ??
    (await input.ask(
      `${kept.name} (${kept.id}) is kept. This deletes it for good and cannot be undone. Type the project's name (${kept.name}) to confirm: `,
    ));
  if (typed === undefined) {
    throw new UsageError(
      `--now needs the project's name: type it at the prompt, or give --name ${JSON.stringify(kept.name)}`,
    );
  }
  if (typed.trim() !== kept.name) {
    throw new CommandFailure('forbidden', 'The name does not match: nothing was deleted');
  }
  const removal = purgeKept(process.env, kept.id);
  return { data: removal, text: removalText(removal) };
}

// The data file of the registered project `ref` names, if one does.
function databaseOf(ref: string): string | undefined {
  try {
    return withRegistry(process.env, (registry) =>
      databasePath(findProject(registry, ref).dataDir),
    );
  } catch {
    return undefined;
  }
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
    const [ref = ''] = input.args;
    // The project being deleted may be the one whose data cannot be read: deleting it is the way
    // out. Others may be damaged too, and each would stop the deleting of the next; with a project
    // that reads, they still do. What is deleted is kept for a while either way.
    const own = databaseOf(ref);
    const damaged = own !== undefined && !canBeRead(own);
    await personOnly(input, 'otea projects delete', ACT, (path) => damaged || path === own);
    tidyTrash(process.env, new Date(), { mayPurge: true });
    const found = withRegistry(process.env, (registry) => {
      try {
        return findProject(registry, ref);
      } catch (error) {
        if (error instanceof OteaError && error.code === 'not_found') return undefined;
        throw error;
      }
    });
    if (!found) return deleteKept(input, ref);
    // A name that a live project and a kept one share is never taken for the live one.
    const sharing =
      found.id === ref
        ? []
        : trashed(process.env).filter((each) => each.state === 'kept' && each.name === ref);
    if (sharing.length > 0) {
      throw new OteaError(
        'invalid_name',
        `Several projects are named "${ref}" (live: ${found.id}; kept: ${sharing.map((each) => each.id).join(', ')}); use its id`,
      );
    }
    const project = found;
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
// What `otea projects list` says of the projects that were deleted, by what each is (src/core/standing.ts):
// only what a restore brings back is under «Kept»; what is kept but cannot come back by itself is told
// apart, with its own reason; one deleted for good whose folder is still to go is outside Kept; a folder
// of the trash Otea cannot read is told as that. No days are said where none run.
export function listedText(kept: Kept[]): string {
  if (kept.length === 0) return '';
  const left = (days: number) =>
    days === 0 ? 'less than a day left' : `at least ${plural(days, 'day', 'days')} left`;
  const groups: Record<string, { title: string; lines: string[] }> = {
    kept: { title: 'Kept (otea projects restore <id> brings one back):', lines: [] },
    blocked: { title: 'Kept, but not to be brought back by itself:', lines: [] },
    finishing: { title: 'Deleted for good, its folder still to go:', lines: [] },
    unreadable: { title: 'In the trash, not readable (kept as it is):', lines: [] },
  };
  for (const each of kept) {
    const standing = standingOf(each);
    const folders = each.conflict ? `${each.conflict.home} and ${each.conflict.trash}` : '';
    if (standing.kind === 'finishing') {
      groups.finishing?.lines.push(
        `${each.id}  ${each.name}  its folder is still to go: it goes as soon as the program that holds it lets go`,
      );
    } else if (standing.why === 'unreadable') {
      groups.unreadable?.lines.push(
        `${each.id}  holds data in the trash but no manifest Otea can read (${each.conflict?.trash})`,
      );
    } else if (standing.why === 'link') {
      groups.unreadable?.lines.push(
        `${each.id}  a folder of it is a link, which Otea never follows (${each.conflict?.trash})`,
      );
    } else if (standing.why === 'live') {
      groups.blocked?.lines.push(
        `${each.id}  ${each.name}  a project with this id is registered and an older copy of its data is parked (${folders}): both stay`,
      );
    } else if (standing.why === 'two') {
      groups.blocked?.lines.push(
        `${each.id}  ${each.name}  two folders hold its data (${folders}): both stay, and no day runs until one is removed`,
      );
    } else if (standing.kind === 'nothing') {
      groups.blocked?.lines.push(
        `${each.id}  ${each.name}  its data folder is gone: there is nothing to bring back, it can only be deleted for good`,
      );
    } else {
      const note = each.folderHeld
        ? '  (its folder moves when the program that holds it lets go)'
        : '';
      groups.kept?.lines.push(`${each.id}  ${each.name}  ${left(each.daysLeft)}${note}`);
    }
  }
  return Object.values(groups)
    .filter((group) => group.lines.length > 0)
    .map((group) => [group.title, ...group.lines].join('\n'))
    .join('\n');
}
