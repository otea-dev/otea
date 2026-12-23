import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { HarnessId } from '../core/assistant-link.ts';

// What a project can bring that an agent runs as soon as it opens there: hooks, plugins, servers of
// tools. In a terminal Claude Code first asks whether the folder is trusted; held by another program
// it does not, so the page says it before the person connects. Tried with the real programs: Codex
// leaves out the settings of a project it was not told to trust.
const FILES: Partial<Record<HarnessId, readonly string[]>> = {
  claude: ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'],
  opencode: ['opencode.json', 'opencode.jsonc', '.opencode'],
};

export const broughtBy = (root: string, id: HarnessId): string[] =>
  (FILES[id] ?? []).filter((file) => existsSync(join(root, file)));
