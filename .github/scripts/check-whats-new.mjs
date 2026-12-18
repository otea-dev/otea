// The release pull request fails while the version it proposes has no text for people.
// `whats-new/<version>.json` (one file per version, in English and Spanish) is what the app's
// «Qué hay de nuevo» window shows; release-please writes only a list of commits. ci.yml runs this on
// the release pull request's branch; `desktop.yml` runs it again before it attaches the file to the
// Release (there a missing text only warns). The text is read from the checkout and, when it is not
// there, from `origin/main`: it lands on main after the release branch was made (release-please does
// not rebuild the branch for a docs commit), and the release merges onto main, so main's is the text
// that ships. Usage: node check-whats-new.mjs [version] [folder-of-the-repository]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNotes } from '../../desktop/src/whats-new.ts';

// The file of the version on origin/main, or undefined when main has none (or there is no main).
function fromMain(version, root) {
  try {
    return execFileSync('git', ['show', `origin/main:whats-new/${version}.json`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return undefined;
  }
}

// The text of a version as it is written, from the checkout or else from main.
export function notesText(version, root) {
  const file = join(root, 'whats-new', `${version}.json`);
  return existsSync(file) ? readFileSync(file, 'utf8') : fromMain(version, root);
}

// What is wrong with the text of a version, in a sentence a person can act on; undefined if nothing.
export function problemWithNotes(version, root) {
  // A pre-release (0.12.0-rc.1) is told to nobody: it has no text and needs none.
  if (!/^\d+\.\d+\.\d+$/.test(version)) return undefined;
  const where = `whats-new/${version}.json`;
  const text = notesText(version, root);
  if (text === undefined) {
    return `${where} is missing, here and on main. Otea ${version} has no text for people yet: write it (title, 1 to 5 things that are new, the fixes, in English and Spanish; see whats-new/ and CONTRIBUTING.md > Releasing), merge it to main, and run this check again (the release pull request's CI: Actions > CI > Run workflow on the release branch; release-please.yml also runs it when a text lands on main).`;
  }
  const read = readNotes(text, version);
  return read.ok ? undefined : `${where} is not right: ${read.reason}.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[3] ?? join(import.meta.dirname, '..', '..');
  const version =
    process.argv[2] ?? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const problem = problemWithNotes(version, root);
  if (problem) {
    console.error(`::error title=What is new in ${version}::${problem}`);
    console.error(problem);
    process.exit(1);
  }
  console.log(`whats-new/${version}.json is there and well formed`);
}
