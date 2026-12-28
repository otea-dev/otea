// Run by the maintainer after publishing a release, never by CI: it closes the reports of invited
// people that the release fixes, so their Otea tells them. A commit that fixes one says so in a
// line of its message, `Report: 12` (the issue's number in the private repository). Uses the
// signed-in `gh`; no other secret.
//
// Usage: node scripts/reports-done.mjs <version> [--dry-run]
//
// Of the issues named between the previous release tag and this one, it touches only those that are
// open and were made by the reports service (services/reports): it adds `listo:<version>`, which is
// what the service reads (services/reports/src/state.ts), takes `en curso` off and closes them as
// completed. Running it again changes nothing.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const REPO = 'otea-dev/feedback';

const VERSION = /^v?(\d+\.\d+\.\d+)$/;

export const doneLabel = (version) => `listo:${version}`;

// Every number of every `Report:` line, once each, in order.
export function reportNumbers(log) {
  const found = [...log.matchAll(/^Report: *#?([1-9]\d{0,8}) *\r?$/gm)].map((m) => Number(m[1]));
  return [...new Set(found)].sort((a, b) => a - b);
}

const parts = (version) => version.split('.').map(Number);
const order = (a, b) => {
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

// The release tag before `version`, among the tags there are; undefined when there is none.
export function previousTag(tags, version) {
  const earlier = tags
    .flatMap((tag) => /^v(\d+\.\d+\.\d+)$/.exec(tag.trim())?.[1] ?? [])
    .filter((other) => order(other, version) < 0)
    .sort(order);
  const last = earlier.at(-1);
  return last === undefined ? undefined : `v${last}`;
}

// The service opens its issues with a marker and as a GitHub App.
export const madeByService = ({ body, author }) =>
  typeof body === 'string' && body.startsWith('<!-- otea-report:') && author?.is_bot === true;

const firstLine = (error) => String(error?.stderr || error?.message || error).split('\n')[0];

// `run(command, args)` gives the command's output and throws when it fails. Returns the exit code.
export function reportsDone({ args, run, print }) {
  const dry = args.includes('--dry-run');
  const rest = args.filter((arg) => arg !== '--dry-run');
  const version = rest.length === 1 ? VERSION.exec(rest[0])?.[1] : undefined;
  if (!version) {
    print('Usage: node scripts/reports-done.mjs <version> [--dry-run]');
    return 2;
  }
  const tags = run('git', ['tag', '--list', 'v*'])
    .split('\n')
    .map((tag) => tag.trim());
  const to = `v${version}`;
  const from = previousTag(tags, version);
  if (!tags.includes(to) || !from) {
    print(`No tag ${tags.includes(to) ? 'before ' : ''}${to} here: run git fetch --tags.`);
    return 1;
  }
  const numbers = reportNumbers(run('git', ['log', '--format=%B', `${from}..${to}`]));
  if (numbers.length === 0) {
    print(`No "Report:" line between ${from} and ${to}.`);
    return 0;
  }

  const gh = (...command) => run('gh', [...command, '--repo', REPO]);
  const label = doneLabel(version);
  let labelled = false;
  // Created once, only when there is an issue to close.
  const ensureLabel = () => {
    if (labelled) return;
    const found = JSON.parse(
      gh('label', 'list', '--search', 'listo:', '--limit', '500', '--json', 'name'),
    );
    if (!found.some(({ name }) => name === label))
      gh('label', 'create', label, '--color', '2da44e', '--description', 'Llega en esta versión');
    labelled = true;
  };

  let failed = false;
  for (const number of numbers) {
    const say = (words) => print(`#${number}: ${words}`);
    try {
      const issue = JSON.parse(
        gh('issue', 'view', String(number), '--json', 'state,author,body,labels,milestone'),
      );
      if (!madeByService(issue)) say('not made by the service, left alone');
      else if (issue.state !== 'OPEN') say('already closed, left alone');
      else {
        const working = issue.labels.find(({ name }) => name.toLowerCase() === 'en curso');
        // The service reads a milestone before a label.
        const milestone = VERSION.exec(issue.milestone?.title ?? '')?.[1];
        if (milestone && milestone !== version)
          say(`its milestone says ${milestone}, which wins over the label`);
        const does = `${label}, ${working ? '«en curso» off, ' : ''}closed as completed`;
        if (dry) say(`would be ${does}`);
        else {
          ensureLabel();
          gh(
            'issue',
            'edit',
            String(number),
            '--add-label',
            label,
            ...(working ? ['--remove-label', working.name] : []),
          );
          gh('issue', 'close', String(number), '--reason', 'completed');
          say(does);
        }
      }
    } catch (error) {
      failed = true;
      say(`not done: ${firstLine(error)}`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = reportsDone({
    args: process.argv.slice(2),
    run: (command, args) =>
      execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    print: (line) => process.stdout.write(`${line}\n`),
  });
}
