import { diskView, finishFreeing, restoreFiles, setFreeAfter } from '../app/disk.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  type DiskView,
  FREE_AFTER_DAYS,
  type FreeAfter,
  isFreeAfter,
  moreDays,
  TRASH_DAYS,
} from '../core/disk.ts';
import { type Command, CommandFailure, type Input, UsageError } from './command.ts';
import { personOnly } from './person-only.ts';
import { size } from './projects-delete.ts';

// otea space: what Otea's files take, after how long closed items free their heavy ones, and what
// waits in the trash (app/disk.ts). The person's, never an agent's (person-only.ts).

const ACT = 'frees files of closed items';

const STAYS =
  'What stays: every text, note, decision and history, and the name, size and date of every file. Each item says which files were freed and when.';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const chosenWords = (after: FreeAfter) =>
  after === 'never'
    ? 'never (nothing is freed unless you choose a time)'
    : `${after} days after an item closes`;

function planWords({ items, files, bytes, previews }: DiskView['plans'][30]): string {
  const moved =
    files === 0
      ? 'nothing to the trash now'
      : `${size(bytes)}, ${plural(files, 'file')} of ${plural(items, 'closed item')}, to the trash`;
  return previews === 0 ? moved : `${moved}; previews of ${size(previews)} go at once`;
}

function trashLines({ trash }: DiskView): string[] {
  if (trash.files === 0) return [];
  return [
    `In the trash: ${size(trash.bytes)} in ${plural(trash.files, 'file')}, still on the disk`,
    ...trash.items.map(
      ({ id, title, files, bytes, daysLeft }) =>
        `  ${id} ${title}: ${plural(files, 'file')}, ${size(bytes)}, deleted ${daysLeft === 0 ? 'at the next check' : `after ${moreDays(daysLeft)}`}`,
    ),
    'Bring an item’s files back with: otea space restore <item>',
  ];
}

function viewText(name: string, view: DiskView): string {
  const sizes = `${name} takes ${size(view.bytes)} on this computer (all of Otea: ${size(view.total)})`;
  if (!view.available) {
    return `${sizes}\nIts data is inside its repository (.otea/), and Otea frees files only in its own folder.`;
  }
  return [
    sizes,
    `Freeing heavy files: ${chosenWords(view.after)}`,
    'Choosing a time would do this now:',
    ...FREE_AFTER_DAYS.map((days) => `  ${days} days: ${planWords(view.plans[days])}`),
    `A freed file waits ${TRASH_DAYS} days in the trash before it is deleted.`,
    STAYS,
    ...trashLines(view),
    ...(view.freed.bytes === 0 ? [] : [`Really freed so far: ${size(view.freed.bytes)}`]),
    ...(view.finishing === 0
      ? []
      : [`${plural(view.finishing, 'file')} still to move: another program holds them`]),
    'Change it with: otea space free-after <30|90|180|never>',
  ].join('\n');
}

async function withPersons<T>(input: Input, use: (project: Project) => T | Promise<T>): Promise<T> {
  await personOnly(input, 'otea space', ACT);
  const project = openProject(input.cwd);
  try {
    return await use(project);
  } finally {
    project.db.close();
  }
}

export const space: Command = {
  name: 'space',
  summary: `Say what Otea's files take on this computer, what freeing the heavy files of closed items would do (otea space free-after) and what waits in the trash (otea space restore). The person's, never an agent's`,
  args: [],
  options: {},
  execute: (input) =>
    withPersons(input, (project) => {
      finishFreeing(project, process.env);
      const view = diskView(project, process.env);
      return { data: view, text: viewText(project.identity.name, view) };
    }),
};

export const spaceRestore: Command = {
  name: 'space restore',
  summary: `Bring back the files of an item that wait in the trash (they stay there ${TRASH_DAYS} days): they are kept, and never freed again. The person's, never an agent's`,
  args: ['item'],
  options: {},
  execute: (input) =>
    withPersons(input, (project) => {
      const [item = ''] = input.args;
      const restored = restoreFiles(project, process.env, { item });
      const { files, bytes, held } = restored;
      const lines = [
        ...(files === 0
          ? []
          : [
              `Brought back ${size(bytes)} in ${plural(files, 'file')} of ${item}: kept, and not freed again`,
            ]),
        ...(held === 0
          ? []
          : [
              held === 1
                ? '1 file: another program has it open; it comes back on its own once it lets go'
                : `${held} files: another program has them open; they come back on their own once it lets go`,
            ]),
      ];
      return { data: { item, ...restored }, text: lines.join('\n') };
    }),
};

export const spaceFreeAfter: Command = {
  name: 'space free-after',
  summary: `Choose after how long closed items free their heavy files (captures, videos, large files and their previews): 30, 90 or 180 days, or never (the default). Freed files wait ${TRASH_DAYS} days in the trash before they are deleted; texts, notes, decisions, history and each file's name, size and date stay. Says what it does and asks first (--yes in a script). The person's, never an agent's`,
  args: ['days'],
  options: { yes: { flag: true } },
  execute: (input) =>
    withPersons(input, async (project) => {
      const [raw = ''] = input.args;
      const after: unknown = raw === 'never' ? raw : Number(raw);
      if (!isFreeAfter(after)) {
        throw new UsageError(`otea space free-after takes ${FREE_AFTER_DAYS.join(', ')} or never`);
      }
      const view = diskView(project, process.env);
      if (after !== 'never' && view.available && !input.flag('yes')) {
        const said = [
          `Freeing ${after} days after an item closes does this now: ${planWords(view.plans[after])}.`,
          'From then on each closed item frees its heavy files when that time passes.',
          `A freed file waits in the trash and is deleted ${TRASH_DAYS} days later; until then you can bring it back (otea space restore <item>).`,
          STAYS,
        ].join('\n');
        const answer = await input.ask(`${said}\nType yes to confirm: `);
        if (answer?.trim().toLowerCase() !== 'yes') {
          throw new CommandFailure(
            'forbidden',
            `${said}\nNothing was changed: run it again with --yes to confirm`,
          );
        }
      }
      const now = setFreeAfter(project, process.env, after);
      const done = [
        now.trashed.files === 0
          ? 'Nothing was due to be freed now'
          : `Moved ${size(now.trashed.bytes)} in ${plural(now.trashed.files, 'file')} to the trash: deleted in ${TRASH_DAYS} days`,
        ...(now.back === 0 ? [] : [`${plural(now.back, 'file')} came back from the trash`]),
      ];
      return {
        data: { after, ...now },
        text: [`Freeing heavy files: ${chosenWords(after)}`, ...done].join('\n'),
      };
    }),
};
