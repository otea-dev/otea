// Every step of measure.ts for a list of candidates, one process at a time.
//   node all.ts --models <folder> --data <folder> --work <folder> --names a,b [--affinity mask]
//     [--steps one,index,search]
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    models: { type: 'string', default: '' },
    data: { type: 'string', default: '' },
    work: { type: 'string', default: '' },
    names: { type: 'string', default: 'e5-small@today' },
    affinity: { type: 'string', default: '0' },
    steps: { type: 'string', default: 'one,index,search' },
  },
});
const run = (step: string, name: string) =>
  execFileSync(
    process.execPath,
    [
      '--expose-gc',
      join(import.meta.dirname, 'measure.ts'),
      step,
      ...['--models', values.models ?? '', '--data', values.data ?? ''],
      ...['--work', values.work ?? '', '--affinity', values.affinity ?? '0', '--name', name],
    ],
    // The runtime warns about the processor on stderr.
    { stdio: ['ignore', 'inherit', 'ignore'], timeout: 1_500_000 },
  );
run('prepare', '');
for (const name of (values.names ?? '').split(','))
  for (const step of (values.steps ?? '').split(',')) run(step, name);
process.exit(0);
