import { diskView, finishFreeing, setFreeAfter } from '../app/disk.ts';
import { openProject, type Project } from '../app/project.ts';
import { type DiskView, FREE_AFTER_DAYS, type FreeAfter, isFreeAfter } from '../core/disk.ts';
import { type Command, CommandFailure, type Input, UsageError } from './command.ts';
import { personOnly } from './person-only.ts';
import { size } from './projects-delete.ts';

// otea space: what Otea's files take, and after how long closed items free their heavy ones
// (app/disk.ts). The person's, never an agent's (person-only.ts).

const ACT = 'frees files of closed items for good';

const STAYS =
  'What stays: every text, note, decision and history, and the name, size and date of every file. Each item says which files were freed and when.';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const chosenWords = (after: FreeAfter) =>
  after === 'never'
    ? 'never (nothing is freed unless you choose a time)'
    : `${after} days after an item closes`;

const planWords = ({ items, files, bytes }: DiskView['plans'][30]) =>
  files === 0
    ? 'nothing now'
    : `${size(bytes)}, ${plural(files, 'file')} of ${plural(items, 'closed item')}`;

function viewText(name: string, view: DiskView): string {
  const sizes = `${name} takes ${size(view.bytes)} on this computer (all of Otea: ${size(view.total)})`;
  if (!view.available) {
    return `${sizes}\nIts data is inside its repository (.otea/), and Otea frees files only in its own folder.`;
  }
  return [
    sizes,
    `Freeing heavy files: ${chosenWords(view.after)}`,
    'Choosing a time would free now:',
    ...FREE_AFTER_DAYS.map((days) => `  ${days} days: ${planWords(view.plans[days])}`),
    STAYS,
    ...(view.freed.files === 0
      ? []
      : [`Freed so far: ${size(view.freed.bytes)} in ${plural(view.freed.files, 'file')}`]),
    ...(view.finishing === 0
      ? []
      : [`${plural(view.finishing, 'file')} still to delete: another program holds them`]),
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
  summary:
    "Say what Otea's files take on this computer, and what freeing the heavy files of closed items would give back (otea space free-after). The person's, never an agent's",
  args: [],
  options: {},
  execute: (input) =>
    withPersons(input, (project) => {
      finishFreeing(project, process.env);
      const view = diskView(project, process.env);
      return { data: view, text: viewText(project.identity.name, view) };
    }),
};

export const spaceFreeAfter: Command = {
  name: 'space free-after',
  summary:
    "Choose after how long closed items free their heavy files (captures, videos, large files and their previews): 30, 90 or 180 days, or never (the default). What is freed cannot be brought back; texts, notes, decisions, history and each file's name, size and date stay. Says what it frees and asks first (--yes in a script). The person's, never an agent's",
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
          `Freeing ${after} days after an item closes frees now: ${planWords(view.plans[after])}.`,
          'From then on each closed item frees its heavy files when that time passes.',
          STAYS,
          'What is freed cannot be undone.',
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
      const done =
        now.files === 0
          ? 'Nothing was due to be freed now'
          : `Freed ${size(now.bytes)} in ${plural(now.files, 'file')}`;
      return {
        data: { after, ...now },
        text: `Freeing heavy files: ${chosenWords(after)}\n${done}`,
      };
    }),
};
