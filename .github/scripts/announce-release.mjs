// A version is announced (GitHub's «latest»: what the download links, the site and the desktop app's updater read) only when its
// installers are there. release-please makes the Release minutes before desktop.yml has built them, and a system with no free
// runner can take much longer (0.9.1: the downloads led to an empty Release until macOS got one).
//
//   node .github/scripts/announce-release.mjs hold <tag>       right after the Release is made: it waits as a pre-release
//   node .github/scripts/announce-release.mjs announce <tag>   once the files are attached: it becomes the latest
//   node .github/scripts/announce-release.mjs approved <tag>   the owner closed the npm issue: the same, if npm has it
//   node .github/scripts/announce-release.mjs needs-npm <tag>  prints whether the app's version waits for npm's
//
// A version that changes the database also waits for npm to have it. The app migrates a project's database, and the older
// `otea` of a terminal then refuses it, so an app that came out first would leave the agents with nothing to work with until
// the owner approved npm's (which takes its own time to check a version too). Closing the issue that asks for the approval is
// what announces it (announce-after-npm.yml).
//
// Needs `gh` with GH_TOKEN and GH_REPO. No dependency: Node and gh.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// What a complete Release carries: an installer per system and the three files the updater reads.
const NEEDED = [
  [/^Otea-Setup-.+\.exe$/, 'the Windows installer'],
  [/-mac\.dmg$/, 'the macOS installer'],
  [/-mac\.zip$/, "the macOS updater's zip"],
  [/\.AppImage$/, 'the Linux AppImage'],
  [/\.deb$/, 'the Linux deb'],
  [/^latest\.yml$/, 'latest.yml'],
  [/^latest-mac\.yml$/, 'latest-mac.yml'],
  [/^latest-linux\.yml$/, 'latest-linux.yml'],
  [/^SHA256SUMS\.txt$/, 'SHA256SUMS.txt'],
];

export const missingFrom = (assets) =>
  NEEDED.filter(([pattern]) => !assets.some((name) => pattern.test(name))).map(([, what]) => what);

const numbers = (tag) => (/^v(\d+)\.(\d+)\.(\d+)$/.exec(tag) ?? []).slice(1).map(Number);
// Negative when `a` is the older one. Only plain versions compare: v1.2.3, never v1.2.3-rc.1.
export function older(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
export const isPlain = (tag) => numbers(tag).length === 3;

// The version people get while `tag` waits: the newest plain one that is announced already.
export const standIn = (tag, releases) =>
  releases
    .filter((r) => r.tagName !== tag && !r.isDraft && !r.isPrerelease && isPlain(r.tagName))
    .map((r) => r.tagName)
    .sort(older)
    .at(-1);

// The `gh release edit` calls each step makes.
export function holdCalls(tag, releases, assets) {
  // (a Release that is complete is out already: a second run must not take it back)
  if (missingFrom(assets).length === 0) return [];
  const previous = standIn(tag, releases);
  return [[tag, '--prerelease'], ...(previous ? [[previous, '--latest']] : [])];
}
export function announceCalls(tag, releases, assets) {
  const missing = missingFrom(assets);
  if (missing.length > 0)
    throw new Error(`${tag} is not announced: it lacks ${missing.join(', ')}`);
  // (v1.2.3-rc.1 stays a pre-release)
  if (!isPlain(tag)) return [];
  const newest = standIn(tag, releases);
  // (the workflow run again on an old tag to replace its files does not make it the latest)
  const latest = newest === undefined || older(newest, tag) < 0;
  return [[tag, '--prerelease=false', latest ? '--latest' : '--latest=false']];
}

// Every change of the database is a migration of this file; user_version counts them.
const DATABASE = 'src/store/migrations.ts';

// The version people have when `tag` comes: the newest plain one out that is older.
export const before = (tag, releases) =>
  standIn(
    tag,
    releases.filter((r) => isPlain(r.tagName) && older(r.tagName, tag) < 0),
  );

// Whether the app's version waits: only one still held back, that changes the database, with npm without it.
export const waitsForNpm = ({ held, changesDatabase, inNpm }) => held && changesDatabase && !inNpm;

export const isHeld = (tag, releases) =>
  releases.some((r) => r.tagName === tag && r.isPrerelease) && isPlain(tag);

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

const fileAt = (tag) =>
  gh('api', `repos/{owner}/{repo}/contents/${DATABASE}?ref=${tag}`, '--jq', '.sha').trim();

function changesDatabase(tag, releases) {
  const previous = before(tag, releases);
  return previous !== undefined && fileAt(previous) !== fileAt(tag);
}

// Whether anyone can install the version from npm: only its own yes or no counts, asked again while it says no (its copies
// take a moment to agree). No answer is an error, never a «no» or a «yes».
export async function inNpm(tag, { get = fetch, tries = 4, pause = 10_000 } = {}) {
  for (let i = 1; ; i++) {
    const { status } = await get(`https://registry.npmjs.org/@otea%2fcli/${tag.slice(1)}`);
    if (status === 200) return true;
    if (status !== 404 && i >= tries) throw new Error(`npm answered ${status} about ${tag}`);
    if (i >= tries) return false;
    await new Promise((done) => setTimeout(done, pause));
  }
}

// `approved` ends with this when npm does not have the version: the issue was closed too early.
const NOT_IN_NPM = 3;

async function main(step, tag) {
  const calls = { hold: holdCalls, announce: announceCalls, approved: announceCalls }[step];
  if ((!calls && step !== 'needs-npm') || !/^v\d+\.\d+\.\d+[-.0-9A-Za-z]*$/.test(tag ?? '')) {
    console.error('usage: announce-release.mjs hold|announce|approved|needs-npm <tag>');
    return 2;
  }
  const releases = JSON.parse(
    gh('release', 'list', '--limit', '50', '--json', 'tagName,isDraft,isPrerelease'),
  );
  if (step === 'needs-npm') {
    console.log(isPlain(tag) && changesDatabase(tag, releases));
    return 0;
  }
  if (step === 'approved' && !(await inNpm(tag))) {
    console.log(`npm does not have ${tag}`);
    return NOT_IN_NPM;
  }
  const assets = JSON.parse(gh('release', 'view', tag, '--json', 'assets')).assets.map(
    (a) => a.name,
  );
  const held = isHeld(tag, releases);
  if (step === 'approved' && (!held || missingFrom(assets).length > 0)) {
    console.log(
      held ? `${tag} has no installers yet: desktop.yml announces it with them` : `${tag} is out`,
    );
    return 0;
  }
  if (step === 'announce' && missingFrom(assets).length === 0 && held) {
    const changes = changesDatabase(tag, releases);
    if (waitsForNpm({ held, changesDatabase: changes, inNpm: !changes || (await inNpm(tag)) })) {
      console.log(
        `::notice title=${tag} waits for npm::It changes the database and npm does not have it yet. Approve it there, then close its issue: that announces it.`,
      );
      return 0;
    }
  }
  for (const args of calls(tag, releases, assets)) {
    gh('release', 'edit', ...args);
    console.log(`gh release edit ${args.join(' ')}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv[2], process.argv[3]);
}
