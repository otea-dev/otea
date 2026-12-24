import type { HarnessId } from '../core/assistant-link.ts';
import { acp } from './acp.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import type { Connect } from './types.ts';

// Every agent Otea can start: what people call it, where to get it, and how it is spoken to.

export type Harness = {
  name: string;
  site?: string;
  // Not tried with a real account yet.
  untried?: boolean;
  // It lists no permission modes.
  ownPermissions?: boolean;
  // Its own sandbox is opened to the Otea home, for the `otea` commands it runs inside it.
  writesHome?: boolean;
  // The harness named in the profile Otea declares for the agent it holds.
  profile: string;
  connect: Connect;
};

// Those that speak the Agent Client Protocol as a subcommand of their own.
const acpAs =
  (...args: string[]): Connect =>
  (input) =>
    acp({ ...input, args: [...args, ...(input.args ?? [])] });

export const HARNESS: Record<HarnessId, Harness> = {
  claude: {
    name: 'Claude Code',
    site: 'https://claude.com/claude-code',
    profile: 'claude-code',
    connect: claude,
  },
  codex: {
    name: 'Codex',
    site: 'https://developers.openai.com/codex/cli',
    untried: true,
    writesHome: true,
    profile: 'codex',
    connect: codex,
  },
  agy: {
    name: 'Antigravity',
    site: 'https://antigravity.google',
    profile: 'antigravity',
    connect: acpAs('acp'),
  },
  opencode: {
    name: 'OpenCode',
    site: 'https://opencode.ai',
    ownPermissions: true,
    profile: 'opencode',
    connect: acpAs('acp'),
  },
  // Another one, with the command the person gives.
  custom: { name: 'ACP', profile: 'acp', connect: acp },
};
