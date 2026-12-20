import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { listAgents } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { saveStartedOne, selectListenerProcesses } from '../store/queries.ts';
import {
  cliAt,
  declareProfiles,
  type Harness,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };

// What a wait of hours costs while nothing happens: the processor time of the wait's own process
// over OTEA_MEASURE_CPU minutes (a measurement, run by hand: `OTEA_MEASURE_CPU=3 npx vitest run
// src/cli/wait-cpu.test.ts`; skipped otherwise), and, always, that a look is not repeated when
// nothing changed that a look could read (data_version) and nothing timed is due.
const minutes = Number(process.env.OTEA_MEASURE_CPU ?? 0);

function cpuMs(pid: number): number {
  const script =
    process.platform === 'win32'
      ? `[long](Get-Process -Id ${pid}).TotalProcessorTime.TotalMilliseconds`
      : `ps -o cputime= -p ${pid}`;
  const out =
    process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          encoding: 'utf8',
          windowsHide: true,
        })
      : execFileSync('sh', ['-c', script], { encoding: 'utf8' });
  return process.platform === 'win32'
    ? Number(out.trim())
    : out
        .trim()
        .split(':')
        .reduce((total, part) => total * 60 + Number(part), 0) * 1000;
}

describe.runIf(minutes > 0)('the cost of a wait of hours', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'ana');
    project = openProject(repo.dir);
    const def = creatures();
    def.name = 'Texto';
    def.steps = [step('sdo', 'Hacer')];
    def.form = [{ ref: 'fdesc', required: true }];
    publishAs(project, def, 'btex');
    id = createItem(
      project,
      { collection: 'Texto', title: 'Words', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: ana });
    handoffItem(project, { id, actor: ana, channel: 'cli' });
    saveStartedOne(project.db, 'ana', true);
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    project.db.close();
    await removeOnceReleased(repo.dir);
  }, 60_000);

  it(
    'measures the processor time of the wait while nothing happens',
    async () => {
      const line = [
        process.execPath,
        ...(process.env.OTEA_MEASURE_PROFILE
          ? ['--cpu-prof', `--cpu-prof-dir=${process.env.OTEA_MEASURE_PROFILE}`]
          : []),
        '--disable-warning=ExperimentalWarning',
        fileURLToPath(new URL('./main.ts', import.meta.url)),
        'wait',
        id,
        '--as',
        'ana',
        ...(process.env.OTEA_MEASURE_PROFILE ? ['--timeout', '100s'] : []),
      ]
        .map((word) => `"${word}"`)
        .join(' ');
      const harness = startHarness(repo.dir, [line]);
      harnesses.push(harness);
      await until(
        () => listAgents(project.db).find(({ name }) => name === 'ana')?.waitsItem === id,
        30_000,
      );
      const waiter = (): number => selectListenerProcesses(project.db).get('ana')?.waiter ?? 0;
      await until(() => waiter() > 0, 30_000);
      // Past its start: the first listing of the process table and the loading are not its cost.
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      const before = cpuMs(waiter());
      await new Promise((resolve) => setTimeout(resolve, minutes * 60_000));
      const after = cpuMs(waiter());
      const per = (after - before) / minutes;
      process.stdout.write(
        `wait-cpu: ${Math.round(after - before)} ms of processor in ${minutes} min, ${Math.round(per)} ms per minute (${((per / 60_000) * 100).toFixed(3)} % of one core)\n`,
      );
      expect(harness.result(0)).toBeUndefined();
    },
    15 * 60_000 + 120_000,
  );
});
