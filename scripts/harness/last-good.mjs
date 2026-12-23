// Which version of an agent stopped working: the published ones before the one that failed, newest
// first, tried with the same contract until one does what the failed one does not. None that does
// says as much: then it is not the update, but the machine or Otea's own code.
//   node scripts/harness/last-good.mjs <claude|codex|opencode> <npm package> <file check.mjs left>
// Adds `back` to the agent's result in that file: what each version did, and the last good one.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOST = 8;
const LIMIT_MS = 20 * 60_000;
const [id, npmPackage, file] = process.argv.slice(2);
const result = JSON.parse(readFileSync(file, 'utf8'));
const failed = result.checks[id];
const lost = failed.steps.filter((each) => each.result === 'broken').map((each) => each.step);

const npm = (args, cwd) => {
  const windows = process.platform === 'win32';
  return spawnSync(windows ? 'npm.cmd' : 'npm', args, {
    cwd,
    encoding: 'utf8',
    shell: windows,
    windowsHide: true,
  });
};
const parts = (version) => version.split('.').map(Number);
const compare = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

function tryVersion(version) {
  const folder = mkdtempSync(join(tmpdir(), 'otea-back-'));
  try {
    writeFileSync(join(folder, 'package.json'), '{}');
    const put = npm(['install', '--no-audit', '--no-fund', `${npmPackage}@${version}`], folder);
    if (put.status !== 0) return 'not installed';
    const out = join(folder, 'result.json');
    const check = fileURLToPath(new URL('./check.mjs', import.meta.url));
    spawnSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', check, id, '--root', folder, '--out', out],
      { encoding: 'utf8', windowsHide: true },
    );
    const { steps } = JSON.parse(readFileSync(out, 'utf8')).checks[id];
    return lost.every((step) => steps.some((each) => each.step === step && each.result === 'ok'))
      ? 'works'
      : 'broken';
  } catch {
    return 'not checked';
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    } catch {
      console.error(`${folder} could not be removed`);
    }
  }
}

if (lost.length) {
  const published = JSON.parse(npm(['view', npmPackage, 'versions', '--json']).stdout)
    .filter((each) => /^\d+\.\d+\.\d+$/.test(each) && compare(each, failed.version) < 0)
    .sort(compare)
    .reverse()
    .slice(0, MOST);
  const began = Date.now();
  failed.back = { tried: [] };
  for (const version of published) {
    if (Date.now() - began > LIMIT_MS) break;
    const did = tryVersion(version);
    console.log(`${id} ${version}: ${did}`);
    failed.back.tried.push({ version, result: did });
    if (did === 'works') failed.back.good = version;
    writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
    if (did === 'works') break;
  }
}
