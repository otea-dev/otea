// A version is announced (GitHub's «latest»: what the download links, the site and the desktop app's updater read) only when its
// installers are there. release-please makes the Release minutes before desktop.yml has built them, and a system with no free
// runner can take much longer (0.9.1: the downloads led to an empty Release until macOS got one).
//
//   node .github/scripts/announce-release.mjs hold <tag>       right after the Release is made: it waits as a pre-release
//   node .github/scripts/announce-release.mjs announce <tag>   once the files are attached: it becomes the latest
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

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

function main(step, tag) {
  const calls = { hold: holdCalls, announce: announceCalls }[step];
  if (!calls || !tag) {
    console.error('usage: announce-release.mjs hold|announce <tag>');
    return 2;
  }
  const releases = JSON.parse(
    gh('release', 'list', '--limit', '50', '--json', 'tagName,isDraft,isPrerelease'),
  );
  const { assets } = JSON.parse(gh('release', 'view', tag, '--json', 'assets'));
  for (const args of calls(
    tag,
    releases,
    assets.map((a) => a.name),
  )) {
    gh('release', 'edit', ...args);
    console.log(`gh release edit ${args.join(' ')}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv[2], process.argv[3]);
}
