// A version comes out everywhere at once. release-please makes its Release as a draft, which nobody else sees: the repository,
// the download links, the site and the app's updater go on giving the version before. desktop.yml attaches the installers to
// it, npm-publish.yml stages the same version on npm and opens an issue for the owner, and the Release is published when the
// three are true: the installers are there, the owner closed that issue, and npm really gives the version. An app out before
// npm would leave the terminal's `otea` behind, and an older one refuses a database a newer app migrated.
//
//   node .github/scripts/announce-release.mjs installers <tag>   the installers are attached (desktop.yml)
//   node .github/scripts/announce-release.mjs approved <tag>     the issue was closed (release-after-npm.yml)
//
// Whichever comes last publishes it. Needs `gh` with GH_TOKEN and GH_REPO. No dependency: Node and gh.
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

// What `gh release edit` is told to publish it: the latest, unless a newer one is out. v1.2.3-rc.1 comes out as a pre-release.
export function publishFlags(tag, releases) {
  if (!isPlain(tag)) return ['--draft=false', '--prerelease', '--latest=false'];
  const newer = releases.some(
    (r) => !r.isDraft && !r.isPrerelease && isPlain(r.tagName) && older(tag, r.tagName) < 0,
  );
  return ['--draft=false', newer ? '--latest=false' : '--latest'];
}

// The issue npm-stage-notify.sh opens for the version: the newest one says it (a version staged again has another). Closed as
// not planned, the owner rejected the version.
export const issueTitle = (tag) => `Approve @otea/cli ${tag.slice(1)} on npm`;
export function approvedBy(tag, issues) {
  const [last] = issues
    .filter((i) => i.title === issueTitle(tag) && i.user?.login === 'github-actions[bot]')
    .sort((a, b) => b.number - a.number);
  return last?.state === 'closed' && last.state_reason === 'completed';
}

// Whether anyone can install the version from npm: only its own yes or no counts, asked again while it says no (its copies
// take a moment to agree). No answer is an error, never a «no» or a «yes».
export async function inNpm(tag, { get = fetch, tries = 4, pause = 10_000 } = {}) {
  for (let i = 1; ; i++) {
    const { status } = await get(`https://registry.npmjs.org/@otea%2fcli/${tag.slice(1)}`);
    if (status === 200) return true;
    if (i >= tries) {
      if (status === 404) return false;
      throw new Error(`npm answered ${status} about ${tag}`);
    }
    await new Promise((done) => setTimeout(done, pause));
  }
}

// What to do with a version now, from what is known of it. `missing` is an error only for who has just attached the files.
export function next({ step, draft, missing, approved, npm }) {
  if (!draft) return 'out';
  if (missing.length > 0) return step === 'installers' ? 'incomplete' : 'no-installers';
  if (!approved) return 'not-approved';
  return npm ? 'publish' : 'not-in-npm';
}

const run = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

// How it ends, for the workflow that closes or comments on the issue: closed with npm not giving the version, and closed with
// the installers still to come.
export const NOT_IN_NPM = 3;
export const NO_INSTALLERS = 4;

export async function main(step, tag, { gh = run, asked = inNpm } = {}) {
  if (
    !['installers', 'approved'].includes(step) ||
    !/^v\d+\.\d+\.\d+[-.0-9A-Za-z]*$/.test(tag ?? '')
  ) {
    console.error('usage: announce-release.mjs installers|approved <tag>');
    return 2;
  }
  const { isDraft, assets } = JSON.parse(gh('release', 'view', tag, '--json', 'isDraft,assets'));
  if (!isDraft) {
    console.log(`${tag} is out already`);
    return 0;
  }
  const missing = missingFrom(assets.map((a) => a.name));
  if (step === 'installers' && missing.length > 0) {
    console.error(`::error::${tag} cannot be published: it lacks ${missing.join(', ')}`);
    return 1;
  }
  const issues = gh('api', 'repos/{owner}/{repo}/issues?labels=release&state=all&per_page=50');
  if (!approvedBy(tag, JSON.parse(issues))) {
    console.log(
      `::notice title=${tag} waits for npm::Approve it on npm and close the issue «${issueTitle(tag)}»: that publishes it.`,
    );
    return 0;
  }
  // (before the installers: who closed the issue too early must know now)
  if (!(await asked(tag))) {
    console.log(`npm does not give ${tag} yet`);
    return NOT_IN_NPM;
  }
  if (missing.length > 0) {
    console.log(`${tag} has no installers yet: desktop.yml publishes it with them`);
    return NO_INSTALLERS;
  }
  const releases = JSON.parse(
    gh('release', 'list', '--limit', '50', '--json', 'tagName,isDraft,isPrerelease'),
  );
  gh('release', 'edit', tag, ...publishFlags(tag, releases));
  console.log(`${tag} is published`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv[2], process.argv[3]);
}
