// The page of a version on GitHub: what it brings in words for people (`whats-new/<version>.json`, the text the app's window
// shows) over release-please's list of commits, and on each commit's line the account that wrote it.
//
//   node .github/scripts/release-page.mjs <tag>
//
// Running it again writes the same page, so it can repair one by hand. Needs `gh` with GH_TOKEN and GH_REPO (or a checkout).
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readNotes } from '../../desktop/src/whats-new.ts';
import { notesText } from './check-whats-new.mjs';

const START = '<!-- whats-new -->';
const END = '<!-- /whats-new -->';

// The notes are plain words, never markup: what Markdown would read in them is escaped.
const plain = (text) => text.replace(/[\\`*_[\]#~|]/g, '\\$&');

const section = ({ news, fixes }, fixed) =>
  [
    ...news.map(({ title, text }) => `**${plain(title)}**\n\n${plain(text)}`),
    ...(fixes.length > 0
      ? [`**${fixed}**\n\n${fixes.map((fix) => `- ${plain(fix)}`).join('\n')}`]
      : []),
  ].join('\n\n');

export function peoplePart({ en, es }) {
  return [
    START,
    `## ${plain(en.title)}`,
    section(en, 'Fixes'),
    `<details>\n<summary>En español</summary>\n\n## ${plain(es.title)}\n\n${section(es, 'Arreglos')}\n\n</details>`,
    '---',
    END,
  ].join('\n\n');
}

// A line of release-please's list: `* **scope:** subject ([abc1234](https://github.com/o/r/commit/<sha>))`, what it closes after it.
const COMMIT =
  /^\* .*\(\[[0-9a-f]{7,}\]\(https:\/\/github\.com\/[^)\s]+\/commit\/([0-9a-f]{40})\)\).*$/;
const SIGNED = / · @[A-Za-z0-9-]+$/;

export const commitsIn = (body) => body.split('\n').flatMap((line) => COMMIT.exec(line)?.[1] ?? []);

// `authors`: the account of each commit by its sha; a commit with none keeps its line as it is.
export function pageOf(body, notes, authors) {
  const end = body.indexOf(END);
  const cut = body.startsWith(START) && end > 0 ? end + END.length : 0;
  const list = body.slice(cut).trim();
  // (with no text to read now, the one the page has stays)
  const top = notes ? peoplePart(notes) : body.slice(0, cut);
  const signed = list
    .split('\n')
    .map((line) => {
      const author = authors[COMMIT.exec(line)?.[1]];
      return author && !SIGNED.test(line) ? `${line.trimEnd()} · @${author}` : line;
    })
    .join('\n');
  return `${top ? `${top}\n\n` : ''}${signed}\n`;
}

// The account GitHub gives a commit: it knows it by the commit's email. None for a bot, or an email of no account.
export const accountOf = ({ author }) =>
  author?.type === 'User' && /^[A-Za-z0-9-]+$/.test(author.login) ? author.login : undefined;

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input });

function authorsOf(shas) {
  const out = {};
  for (const sha of shas) {
    try {
      out[sha] = accountOf(JSON.parse(gh(['api', `repos/{owner}/{repo}/commits/${sha}`])));
    } catch {
      console.warn(`No author for ${sha}: GitHub did not answer`);
    }
  }
  return out;
}

function main(tag) {
  if (!/^v\d+\.\d+\.\d+/.test(tag ?? '')) {
    console.error('usage: release-page.mjs <tag>');
    return 2;
  }
  const version = tag.slice(1);
  const text = notesText(version, join(import.meta.dirname, '..', '..'));
  const read = text === undefined ? undefined : readNotes(text, version);
  if (!read?.ok)
    console.warn(`The page of ${tag} has no text for people: ${read?.reason ?? 'none'}`);
  const { body } = JSON.parse(gh(['release', 'view', tag, '--json', 'body']));
  const list = body.replaceAll('\r\n', '\n');
  const page = pageOf(list, read?.ok ? read.notes : undefined, authorsOf(commitsIn(list)));
  gh(['release', 'edit', tag, '--notes-file', '-'], page);
  console.log(page);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv[2]);
}
