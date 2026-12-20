// Makes every picture of the README and the docs from the real desk, over made-up projects, and checks them:
//
//   npm run docs:images                      all of them: the stills and the GIFs, light and dark
//   npm run docs:images -- --only shots      the stills (desk-*.png, phone-review-*.png)
//   npm run docs:images -- --only gifs       the animated GIFs (demo-*.gif)
//   npm run docs:images -- --out <dir>       another folder than docs/images (the folder is not checked
//                                            against the sizes below when it is not docs/images)
//
// Run it for each release with visible changes, look at the pictures (git diff --stat shows which changed),
// and commit them. It builds the UI first (`npm run build:ui`), needs Playwright's Chromium
// (`npx playwright-core install chromium`) and `ffmpeg` for the GIFs, and takes about fifteen minutes (the
// Your turn still waits for a made-up agent to go quiet, which is what a stuck change is). Each scene runs in
// a throwaway folder under the system temp dir with its own OTEA_HOME and its own port, never your own Otea
// home, and every picture is checked for anything personal (name, e-mail, folders, computer) before it is
// taken. It runs at a lower priority, one scene at a time.
//
// What it makes (the file names, sizes and weights the README and the docs rely on):
//   scripts/demo/gifs.mjs            demo-agent-loop-*.gif, demo-phone-answer-*.gif, demo-matrix-*.gif
//   site/scripts/capture-docs-shots  desk-talk-*.png, desk-your-turn-*.png, desk-review-*.png, phone-review-*.png
// The logos (otea-logo-*.svg) are drawings, not captures.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const only = opt('only', 'all');
if (!['all', 'gifs', 'shots'].includes(only)) {
  console.error('docs:images: --only is gifs or shots');
  process.exit(2);
}
const out = resolve(repo, opt('out', 'docs/images'));

try {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // a system that does not let the priority change runs at the one it has
}

// The pictures: [file, width, height, most bytes]. A GIF's weight is held under 3 MB by its own script; here
// each is held near what it weighs today.
const SCHEMES = ['light', 'dark'];
const WANTED = [
  ...SCHEMES.flatMap((s) => [
    [`desk-talk-${s}.png`, 1280, 800, 260_000],
    [`desk-your-turn-${s}.png`, 1280, 800, 260_000],
    [`desk-review-${s}.png`, 1280, 1000, 280_000],
    [`phone-review-${s}.png`, 780, 1688, 340_000],
    [`demo-agent-loop-${s}.gif`, 700, 719, 220_000],
    [`demo-matrix-${s}.gif`, 700, 780, 220_000],
    [`demo-phone-answer-${s}.gif`, 700, 882, 220_000],
  ]),
];

function run(label, script, extra = []) {
  console.log(`\n== ${label}`);
  const done = spawnSync(process.execPath, [script, ...extra], {
    cwd: repo,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (done.status !== 0) {
    console.error(`docs:images: ${label} failed (exit ${done.status})`);
    process.exit(1);
  }
}

// The UI the scenes open is the built one: build it now, so the pictures are of this checkout.
console.log('== build the UI');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const built = spawnSync(npm, ['run', 'build:ui'], {
  cwd: repo,
  stdio: ['ignore', 'ignore', 'inherit'],
  windowsHide: true,
  shell: process.platform === 'win32',
});
if (built.status !== 0) {
  console.error('docs:images: the UI did not build');
  process.exit(1);
}

if (only !== 'gifs')
  run('the stills', join('site', 'scripts', 'capture-docs-shots.mjs'), ['--out', out]);
if (only !== 'shots') run('the GIFs', join('scripts', 'demo', 'gifs.mjs'), ['--out', out]);

// What came out: its size in pixels (read from the file's own header), its weight, and whether it is what
// the docs expect.
function pixels(file) {
  const b = readFileSync(file);
  if (b.toString('latin1', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 3) === 'GIF') return [b.readUInt16LE(6), b.readUInt16LE(8)];
  return [0, 0];
}
const checked = out === join(repo, 'docs', 'images');
const wanted = WANTED.filter(([file]) =>
  only === 'all' ? true : only === 'gifs' ? file.endsWith('.gif') : file.endsWith('.png'),
);
const problems = [];
console.log('\n== the pictures');
for (const [file, w, h, most] of wanted) {
  let line;
  try {
    const path = join(out, file);
    const [pw, ph] = pixels(path);
    const bytes = statSync(path).size;
    line = `${file.padEnd(32)} ${String(pw).padStart(4)}x${String(ph).padEnd(4)} ${String(Math.round(bytes / 1024)).padStart(4)} KB`;
    if (checked && (pw !== w || ph !== h)) problems.push(`${file} is ${pw}x${ph}, not ${w}x${h}`);
    if (checked && bytes > most) problems.push(`${file} weighs ${bytes} bytes, over ${most}`);
  } catch {
    line = `${file.padEnd(32)} missing`;
    problems.push(`${file} was not made`);
  }
  console.log(line);
}
if (problems.length) {
  console.error(`\ndocs:images: ${problems.length} problem(s)\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('\ndocs:images: ok');
