// The environment a harness starts in: the person's, with nothing of the session that started Otea.
// A server started from inside an agent's session would otherwise hand its markers on, and the new
// program would take itself for that session's child. The server adds what it wants the program to
// have (OTEA_HOME) after this.

// What Claude Code and Codex set for the commands they run, each by its name: most of their other
// variables are the person's own settings (their gateway, their certificates), which a prefix would
// take with them. ELECTRON_RUN_AS_NODE is the desktop app's, to run Otea's own code.
const SESSION = [
  'CLAUDECODE',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_CODE_ARTIFACT',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
  'CLAUDE_EFFORT',
  'CLAUDE_ENV_FILE',
  'CLAUDE_PID',
  'CLAUDE_PLUGIN_ROOT',
  'CLAUDE_PROJECT_DIR',
  'CODEX_CI',
  'CODEX_MANAGED_BY_BUN',
  'CODEX_MANAGED_BY_NPM',
  'CODEX_MANAGED_PACKAGE_ROOT',
  'CODEX_SANDBOX',
  'CODEX_SANDBOX_NETWORK_DISABLED',
  'CODEX_THREAD_ID',
  'AI_AGENT',
  'ELECTRON_RUN_AS_NODE',
  'OPENCODE',
];
// Otea's own and Orca's say nothing but which session this is.
const PREFIXES = /^(OTEA|ORCA)_/i;

export function harnessEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(from).filter(
      // Windows reads names without case.
      ([name]) => !PREFIXES.test(name) && !SESSION.includes(name.toUpperCase()),
    ),
  );
}
