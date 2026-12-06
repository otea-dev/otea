import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The check command the desk offers for a project, read from its own files: what a clean copy of the
// repository needs to install (from the lockfile, so the copy gets the versions the project has), then
// the script the project already has for checking itself. It is only an offer: the person confirms it
// on the desk, and nothing sets it silently (app/merge-check.ts). Null when it would have to guess.

const NODE_PLACEHOLDER = /no test specified/i;

const INSTALLS: readonly { lock: readonly string[]; install: string; run: string }[] = [
  { lock: ['pnpm-lock.yaml'], install: 'pnpm install --frozen-lockfile', run: 'pnpm run' },
  { lock: ['yarn.lock'], install: 'yarn install --frozen-lockfile', run: 'yarn run' },
  { lock: ['bun.lock', 'bun.lockb'], install: 'bun install --frozen-lockfile', run: 'bun run' },
  { lock: ['package-lock.json', 'npm-shrinkwrap.json'], install: 'npm ci', run: 'npm run' },
];

function scriptsOf(root: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts?: unknown;
    };
    return parsed.scripts !== null && typeof parsed.scripts === 'object'
      ? (parsed.scripts as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function suggestCheck(root: string): string | null {
  const scripts = scriptsOf(root);
  if (scripts) {
    const name = ['check', 'test'].find((each) => {
      const script = scripts[each];
      return typeof script === 'string' && script.trim() !== '' && !NODE_PLACEHOLDER.test(script);
    });
    const manager = INSTALLS.find(({ lock }) => lock.some((file) => existsSync(join(root, file))));
    if (name !== undefined && manager) return `${manager.install} && ${manager.run} ${name}`;
  }
  if (existsSync(join(root, 'go.mod'))) return 'go test ./...';
  if (existsSync(join(root, 'Cargo.toml'))) return 'cargo test';
  return null;
}
