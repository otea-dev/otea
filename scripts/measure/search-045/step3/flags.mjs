// The model and the bare harness of every session, as in old-or-fresh.
export const MODEL = 'claude-sonnet-5-6';
const SETTINGS = JSON.stringify({
  claudeMdExcludes: ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/.claude/rules/**'],
});
export const FLAGS = [
  ...['--setting-sources', 'project,local', '--strict-mcp-config', '--settings', SETTINGS],
  ...['--model', MODEL, '--effort', 'medium'],
];
