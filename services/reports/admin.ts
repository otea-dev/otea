// The owner's commands over the invitations and the way in to the panel. They go to the database
// through wrangler, with the owner's own Cloudflare login: the service has no route that makes a
// setup code.
//
//   node admin.ts create "<name>"
//   node admin.ts list
//   node admin.ts revoke <id>
//   node admin.ts access-code
//
// `--local` acts on the database of `wrangler dev` instead of the deployed one.

import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ACCESS_CODE_MS, mintAccessCode } from './src/access-code.ts';
import { mint, NAME } from './src/invitations.ts';

export type Run = (sql: string) => Promise<Record<string, unknown>[]>;

const USAGE = 'Usage: node admin.ts create "<name>" | list | revoke <id> | access-code   [--local]';

const day = (ms: unknown) =>
  typeof ms === 'number' ? new Date(ms).toISOString().slice(0, 10) : '-';

export async function admin(args: string[], run: Run, print: (line: string) => void) {
  const [command, value, ...more] = args;
  if (command === 'create' && value && !more.length) {
    // The rule also keeps the name safe inside the SQL below.
    if (!NAME.test(value)) {
      throw new Error('A name has 1 to 40 letters, numbers, spaces, dots, _ or -.');
    }
    const { code, hash } = await mint();
    const [made] = await run(
      'INSERT INTO invitations (name, code_hash, created_at) ' +
        `VALUES ('${value}', '${hash}', ${Date.now()}) RETURNING id`,
    );
    print(`Invitation ${made?.id} for ${value}. This code is shown only now:`);
    print(code);
  } else if (command === 'list' && !value) {
    const rows = await run(
      'SELECT id, name, created_at, last_used_at, revoked_at FROM invitations ORDER BY id',
    );
    print('id\tname\tcreated\tlast used\trevoked');
    for (const row of rows) {
      const dates = [row.created_at, row.last_used_at, row.revoked_at].map(day);
      print([row.id, row.name, ...dates].join('\t'));
    }
  } else if (command === 'revoke' && /^\d+$/.test(value ?? '') && !more.length) {
    const rows = await run(
      `UPDATE invitations SET revoked_at = ${Date.now()} ` +
        `WHERE id = ${value} AND revoked_at IS NULL RETURNING name`,
    );
    print(rows[0] ? `Revoked ${value} (${rows[0].name}).` : `No active invitation ${value}.`);
  } else if (command === 'access-code' && !value) {
    const { code, hash } = await mintAccessCode();
    const expires = Date.now() + ACCESS_CODE_MS;
    await run(
      'INSERT INTO access_code (one, code_hash, expires_at) ' +
        `VALUES (1, '${hash}', ${expires}) ON CONFLICT (one) ` +
        'DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at',
    );
    print('This code registers one passkey, for 30 minutes, and replaces any earlier one.');
    print('It is shown only now:');
    print(code);
  } else {
    throw new Error(USAGE);
  }
}

function wrangler(target: '--local' | '--remote'): Run {
  const folder = fileURLToPath(new URL('.', import.meta.url));
  const bin = fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', import.meta.url));
  return async (sql) => {
    // Node runs wrangler's own script, with no shell to read the SQL.
    const ran = spawnSync(
      process.execPath,
      [bin, 'd1', 'execute', 'DB', target, '--yes', '--json', '--command', sql],
      { cwd: folder, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], windowsHide: true },
    );
    if (ran.status !== 0) {
      throw new Error(`wrangler failed: ${ran.stdout ?? ran.error?.message ?? ''}`);
    }
    return (JSON.parse(ran.stdout) as [{ results: Record<string, unknown>[] }])[0].results;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((arg) => arg !== '--local');
  const target = process.argv.includes('--local') ? '--local' : '--remote';
  admin(args, wrangler(target), (line) => console.log(line)).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
