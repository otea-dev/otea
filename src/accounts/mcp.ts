import { objectIn, readWhole } from './whole.ts';

// The person's own MCP servers of one configuration, read from the program's record (`.claude.json`):
// the program has no faithful way to list them. Only the `mcpServers` key is taken: nothing else of
// the record is kept, returned or said.
//
// `file` is the record itself. For the person's default folder it is `~/.claude.json`, beside
// `~/.claude`, and the program is then run with no `CLAUDE_CONFIG_DIR`; for any other folder it is
// `<folder>/.claude.json`.
export function claudeServers(
  file: string,
): { servers: Record<string, unknown>; writtenMs: number } | undefined {
  const read = readWhole(file);
  if (read.kind === 'none') return undefined;
  const record = read.kind === 'file' ? objectIn(read.bytes) : undefined;
  // Half written, or something else: never read as «none».
  if (read.kind !== 'file' || !record) throw new Error('the program record cannot be read');
  const servers = record.mcpServers ?? {};
  if (servers === null || typeof servers !== 'object' || Array.isArray(servers))
    throw new Error('the program record cannot be read');
  return { servers: servers as Record<string, unknown>, writtenMs: read.writtenMs };
}
