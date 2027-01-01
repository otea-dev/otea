# Several accounts of the same agent

## Goal
A person with two accounts of Claude Code (or more) uses either in Otea without signing out anywhere. Each account is a clone of the first one's configuration and
they stay the same, in both directions: only who is signed in and its quotas differ.

## Non-goals
Choosing an account by itself when a quota runs out. An account for each worker (workers run inside the assistant's program). Sharing an account between people. Reading Orca's folders.

## Constraints (decided by the owner, or by how the programs work)
- An account changes the login and the quotas, never the frame of work. A change made under any account reaches all of them.
- The official program signs in, in its own folder. Otea never reads, copies, prints or moves a credential.
- Only the person adds, signs in, chooses or removes an account: the signed-in desk or their terminal, never an agent, a phone or a page of another origin.
- The first account is the person's own folder as it is. Otea creates nothing in it but what a sync brings, and never deletes anything in it but an MCP server they removed under another account.
- Which folder that is (`~/.claude` unless `add --from` says another) is recorded once for this computer with the first `add`, and every command uses the recorded one, whatever `CLAUDE_CONFIG_DIR` the terminal
  has; a first `add` in a terminal that names another folder is refused with both choices, and the folder cannot change while there are accounts (with none left it is chosen again).
- An added account runs on its own sign-in or not at all: the keys, provider switches and gateway variables (`ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS`) are taken from its environment, and with one of them in the `env`, or an `apiKeyHelper`, in the shared settings, the account's, those of the folder it starts in or the computer's managed settings files, it is not started (nor when one of those files cannot be read or parsed).
- Changing account always begins a new session (measured: the cache is not shared, a resume costs $0.30 against $0.13).
- An agent at work inside the program is never cut by a change: it waits, or the person says so knowing how many.

## Context
Accounts move a program by one variable: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`. Entry files: `src/harness/env.ts`, `src/server/harnesses.ts` (`heldEnv`), `src/server/assistant-host.ts`,
`src/app/assistant-renewal.ts`, `src/app/assistant-link.ts`, `src/store/machine.ts`, `ui/src/components/AssistantSection.tsx`. Links and their removal: `src/app/tidy.ts`. Invariants: `docs/internal/invariants/assistant-direct.md`.

## What a clone is (Claude Code), in `<Otea home>/accounts/<id>/claude`
| Kind | What | How |
|---|---|---|
| Shared | every folder of the first one not listed as own (skills, agents, commands, plugins, projects, themes, ...) | a link (a junction on Windows); one that appears later is linked at the next sync |
| Shared text | `CLAUDE.md` | one line that imports the first one's; edited in the clone, it is left and said |
| Merged | `settings.json`, `settings.local.json`, `keybindings.json` | by key, three ways against the last common copy; the same key changed on both sides: the file written last wins, and the other value is kept in a backup |
| Merged | the person's own MCP servers | the same rule. Read from the `mcpServers` key of `.claude.json` (the program has no faithful way to list them), written with the program's own `mcp` commands, never by editing that file. A side where none of the servers it had is there any more is not believed: nothing is removed on the other, and it is said |
| Own | the credential, `.claude.json` (but for that one key: nothing else of it is kept, shown or logged), organisation policy files, `sessions`, `cache`, `state`, `backups`, `daemon`, `statsig`, `telemetry`, and any FILE not named above | never read, linked or copied |

A sync runs when an account is added, before each start, after each end, and at most once a minute while the desk is open and a file changed. It writes whole files by rename, reads the file again just before,
never writes over JSON it cannot read, and a failure is said and starts nothing with half a configuration.
A merged file deleted whole in the clone is brought back from the first folder and said; deleted in the first folder, it is taken out of the clone too, but for what was changed there since.

## Milestones
- **M1 The clone and its sync.** New module, no server or UI: create, sync, inspect, remove. *Criterion:* over temporary homes, each row of the table, both directions, conflicts, unreadable JSON, a kill at any step, and removing a clone leaves every
  linked folder of the first one whole. *Command:* `npx vitest run src/accounts --maxWorkers=2`.
- **M2 Accounts of this computer.** `machine.db`: id, harness, name, folder, added. `otea accounts` (list, add, sign in, remove) and `otea accounts run <name>` to open the program in the person's terminal with it. *Criterion:* person only; the sign-in is the
  program's own; nothing of a credential in any output, log or event. *Command:* the CLI tests, plus a real `claude auth status` in a clone.
- **M3 The assistant's account.** Chosen for each project; a change begins a new session with the hand-over of 0.42 whatever the hour, after the agents inside end. *Before:* one login. *Criterion:* fake harness: the environment of the program, no message lost or
  answered twice, the change waits for an agent. Real: one conversation over two accounts.
- **M4 The desk.** Settings: accounts, add, sign in, remove; the assistant's selector with each account's quota as last read and when. Guide moment, docs with Spanish twins, `shown-facts`, invariants. *Criterion:* captures on desktop and phone width; the owner looks.
- **M5 Codex**, by the same rules, after its own table is checked against the installed version.

## Rollback
With no added account nothing changes. Removing the accounts gives back today's behaviour; the first folder needs no undo.

## End-to-end check
On this computer, with a copied home: add an account, change a setting, a skill and an MCP server on each side, see both equal; change the assistant's account in the middle of a talk and get the answer that needs the earlier talk; remove the account; the first folder is as it was.

## Open decisions (default taken)
- The account is chosen for each project; the first one is the default.
- macOS keeps the login in the keychain: whether a second folder gets an entry of its own is to be proved before it is offered there.
- What an organisation imposes on its account, and claude.ai connectors, cannot be cloned: said where the account is added.
