import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Env } from './project.ts';

// The settings an organisation puts on this computer for Claude Code, which it reads over the
// person's own (code.claude.com/docs/en/settings, «Settings files»). What the computer imposes
// through its registry, a device manager or Anthropic's servers is not a file and is not seen here.
export function managedSettingsFiles(env: Env, platform = process.platform): string[] {
  const folders =
    platform === 'win32'
      ? [env.ProgramFiles ?? 'C:\\Program Files', env.ProgramData ?? 'C:\\ProgramData'].map((dir) =>
          join(dir, 'ClaudeCode'),
        )
      : platform === 'darwin'
        ? ['/Library/Application Support/ClaudeCode']
        : ['/etc/claude-code'];
  return folders.flatMap((folder) => {
    const parts = join(folder, 'managed-settings.d');
    let extra: string[] = [];
    try {
      extra = readdirSync(parts)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(parts, name));
    } catch {
      // No folder of them.
    }
    return [join(folder, 'managed-settings.json'), ...extra];
  });
}
