# Projects

`otea init` creates the project for the repository root (or the folder itself outside git) in common storage: its data goes to `$OTEA_HOME/data/<id>/` (`OTEA_HOME` defaults to `~/.otea`), the user-level registry links the root to it, and `init` itself writes nothing into the repo. Three commands do, when asked: `otea init --agents-md` and `otea connect` add a marked block to `AGENTS.md`, and `otea hook install --git` writes the pre-push hook (see [Files Otea writes in the repo](#files-otea-writes-in-the-repo)); `otea uninstall` removes all of it. `otea init --local` keeps the data in `.otea/` at the root instead, excluded from git through `.git/info/exclude`. Every command finds the project from any subfolder or git worktree of that repo: the nearest registered folder containing the working directory or the main repo root, or else the nearest folder above the main repo root holding `.otea/otea.db`. So one project can also live in a product folder above several repos (the folder need not be a repo): run `otea init` there, and commands from inside any of those repos use it. `otea init` inside a repo that such a project already covers refuses; `otea init --here` creates a separate project at the repo, which then wins for it. `OTEA_PROJECT=<path>` skips discovery and names the project folder directly (or a registered folder, or a project id). The MCP server and `otea serve` find the project the same way (`otea serve` then opens that project's page on the computer's one server).

Each project has an identity stored in its database: a name (its folder's) and an id, the name as a slug plus six random base32 characters (`my-app-k3x7qa`). `otea init --json` prints both next to `root`, `path` (the data folder) and `storage`, and `GET /api/project` returns them. A database created before identities gets one the first time it is opened.

## Files Otea writes in the repo

Common storage keeps every item, board and event outside the repo. Inside it, Otea writes only when a command asks it to, and it keeps each file that names this machine out of git through `.git/info/exclude` (never `.gitignore`, which is tracked):

| File | Written by | In git |
| --- | --- | --- |
| `.otea/` | `otea init --local` | excluded: the project's data |
| the `pre-push` hook (`.git/hooks`, or where `core.hooksPath` points) | `otea hook install --git` | never committed under `.git/hooks` |
| `AGENTS.md` | `otea connect`, `otea init --agents-md` | yours to commit: it tells every agent to use Otea |
| `.otea/worktrees/<item id>` and `.otea/tmp/<item id>/` | a worker agent on a code board (its `git worktree add`, and its scratch files, which it deletes when it hands off) | the worker adds `.otea/` to `.git/info/exclude` when `git status` lists it; `git worktree remove` takes a worktree away |

The `AGENTS.md` block is the text between `<!-- otea:begin -->` and `<!-- otea:end -->`. It points to `otea board` and holds no copy of the agent guide, so it does not go stale; the rest of the file is yours and is never touched. `otea connect` says each time it writes or updates the block, naming the file (with `--json`, `agentsMd` has its `path` and `action`: `created`, `added`, `updated` or `unchanged`).

`otea uninstall` takes all of it out, and only what carries Otea's mark: the hook (a pre-push hook that is not Otea's stays), the block, and the file when nothing else is in it. It goes through the repo you run it in and every repo or folder the registry links to a project (a linked folder that no longer exists is skipped and named), and `--dry-run` lists every repo and file it would touch first. It never deletes `.otea/` or the Otea home unless `--purge-data` says so and you confirm. See [Removing Otea](security.md#removing-otea).

Otea writes no harness config (no `.mcp.json`, `opencode.json` or other): each agent adds Otea's MCP server to its own harness, as `otea connect` tells it (see [Working from an MCP client](mcp.md#working-from-an-mcp-client)).

## Linking several repos to one project

A product split across separate repos (not nested in one folder) can share one project, since common storage keeps it in the Otea home (`OTEA_HOME`, default `~/.otea`) instead of in any repo:

```sh
cd ~/code/api && otea init               # creates the project, prints its data folder
otea projects current                    # api-k3x7qa  api  common, then the root and the data folder
cd ~/code/web && otea init --join api-k3x7qa   # or the project's name, when it is unique
otea projects add ~/notes/api --to api-k3x7qa  # any other folder
otea projects list                       # every registered project with its linked folders
otea projects relink ~/code/web ~/src/web     # the repo moved
otea projects forget ~/notes/api         # unlink a folder; the project and its items stay
otea repos list                          # the repos its items name: api  remote:github.com/acme/api
otea repos add ~/code/web --name web     # add a repo (or rename one); every clone of it is web
```

A remote added to a repo after `otea init` changes what the repo is known by (its origin, no longer its first commit). Otea does not assume it is the same repo, since every fork shares that commit: until the person says so, every push from it is refused. `otea next` and `otea claim` tell the agent in that checkout, which asks the person; the person's word is `otea repos add --name <repo>`, run once in the checkout.

Commands, the MCP server and `otea serve` in any linked folder (and its subfolders and worktrees) then use that project: an item created from `api` is listed from `web`. Common storage writes no data into the repo, not even `.otea/` (only `otea init --agents-md`, `otea connect` and `otea hook install` write files there, when asked, and `otea uninstall` removes them). The user-level registry (`$OTEA_HOME/registry.db`) records which folders lead to which project: a folder belongs to one project only, a folder with its own `.otea/` project cannot be linked, and when both a linked folder and a local project contain the working directory, the nearer one wins. A local project (`otea init --local`) cannot be shared this way.

When a repo moves, `otea projects relink <old> <new>` points its link at the new folder, but only when the new folder is the same repo: the same origin URL (a trailing `.git` or `/` aside) or the same root commit, compared with the old folder if it still exists and else with what was recorded when it was linked. Another repo is refused (exit code 17, `different_repo`) unless `--force`; when neither can be checked (plain folders, a repo with no remote and no commit) it relinks with a warning. `otea projects forget <path>` removes a link and never the data: a project left with no linked folder stays registered with its items, nothing resolves to it, and `otea init --join` or `otea projects add` links a folder to it again. A project knows its repos by their origin URL (its https, ssh and `git@host:path` forms are one; without an origin, by the root commit), under the name a repo task's `repo` field holds: the repos at its folders are added under their folder names when it is created or a folder is linked, so a clone or worktree in any other folder still goes by the repo's name, and a gate check (`--repo` with no name) in a repo the project does not know refuses until `otea repos add` names it. A command run where no project resolves says so (exit code 3); when projects are registered, it also suggests `otea init --join <id>` and `otea projects list`. `otea projects list` marks linked folders that no longer exist with `(missing)`.

## Adding a project

The project menu (the pill at the top left) ends with **Add a project**. In the desktop app it opens the system's folder chooser and asks what the first screen asks: a folder that has a project opens it, one that has none asks before anything is made, one inside a project asks whether to open that project or make a separate one. In a browser there is no system chooser for a path, so the window has a box for the folder's whole path, checked by the server as you type (it exists, it has a project, a project covers it, Otea may write there, and where the project would go: the repository's root) and it makes the project only when you press **Create the project**. Only the signed-in desk of this computer adds: the phone does not offer it and says it is done from the computer. The projects overview has the same button, and `otea init` in a folder does the same from a terminal.

## Deleting a project

```sh
otea projects delete api-k3x7qa           # kept at least 30 days: leaves every list, comes back whole
otea projects delete api-k3x7qa --now     # for good: asks you to type the project's name (--name <name> in a script)
otea projects restore api-k3x7qa          # brings a kept project back
otea projects list                        # the kept ones are listed apart, with the days they have left
```

The same two ways are in Settings, in **Delete this project** at the foot of the page (the desk of this computer only; the phone does not offer it). Before anything is done it says what the project holds, every number read from the project: its items (and how many are open), the messages of the conversation, notes, attached files and their size, boards, the agents at work in it now and the paired phones that lose it. And what it does not touch: the repository and its files, every other project, and Otea's git hook in the repositories (take it out with `otea hook remove --git` in each, or `otea uninstall --only repos`). Agents at work in it, or a lease that holds, ask for one more tap (`--with-agents` in a terminal): their next command answers that the project was deleted, with nothing half written, and never makes it again by itself.

**Kept** means the project's data folder, with what the registry had of it (written in a manifest), waits in `trash/<id>/` of the Otea home for at least 30 days of use and is deleted by itself after them. The days are counted as lived, not read off a date: each look at the projects adds the time since the last one, at most one day and, within one boot, never more than the computer's own uptime says went by; a clock found behind the last look is taken off what was counted, whole and never under 0, so what is counted never passes the wall clock's own span and only the skew of the moment is left. Every surface says «at least N days» (counted to 30, «less than a day» on the last one), and the project is purged at 31 counted days, so that skew never purges it early; a computer that is off every night still counts its days, and one that is mostly off keeps the project longer. Only the person's own desk server, or a command of the person's, deletes what ran out of days; a read an agent can run counts days and deletes nothing. **Recover** (or `otea projects restore`) brings back everything: items, conversation, files, boards and the links to its folders. A folder that is gone is linked again all the same and said (relink it when it is back); a folder another project has linked meanwhile is not linked, and said. **Delete now** on a kept project deletes it for good, with its name typed.

Deleting takes all of that project and nothing else: its data folder (database, evidence, files), its rows in the registry (folders, the homes of agents' names) and the machine's database, what the desktop app and the browser remember of it, and its place in the lists and tabs. A running server closes the project's database first (on Windows an open database holds its folder). A kept project whose folder another process still holds is kept all the same, and its folder moves when that lets go (said so in the list); one deleted for good is deleted with its folder still to go, and the next look finishes it. The registry decides: a project that is registered is live, and nothing moves or deletes its data whatever a manifest on disk says; a delete, a purge or a restore that was killed at any step is read by the next look in one way (see `src/app/trash.ts`), and a restore can be repeated from any point (a restore never deletes anything first). A trash folder that holds data and no manifest Otea can read (or one whose folder is a link) is listed as unreadable, kept as it is; a project deleted for good whose folder is still held is listed as finishing until it is gone; two folders holding the data are never purged, at the end of the days either. `otea projects list` groups them by what each is: «Kept» holds only what a restore brings back (with its days), a project kept but not to be brought back by itself (two folders, a live project with its id, no data folder) is told apart with its own reason and no days, one deleted for good with its folder still to go is listed outside «Kept», and an unreadable folder or a link says which. While two folders hold the data no day runs, and the days are never fewer than a week once the stray folder is removed. `otea projects delete <id> --now` deletes a kept project for good (its name is asked, or `--name`). Deleting a live project for good refuses while an older kept copy of its data is parked, naming both folders. `otea migrate` refuses over a project that is kept (restore it or delete it for good first), so it never erases the only copy. If two folders hold a kept project's data, both stay and Otea says where. A project whose database cannot be read is the one that most needs deleting: what could not be read is said as not known, and reading never writes to it. The pages open on the project say it was deleted and lead to another project or to the start. A project kept in its folder's `.otea/` (a local project) is never deleted by Otea: run `otea migrate --to common` first. Only the person deletes: the desk's signed-in routes, and a terminal that is the person's; an agent is refused.

## Disk space

```sh
otea space                        # what the project takes, what each time would free and what waits in the trash
otea space free-after 90          # free the heavy files of items closed 90 days ago, from now on
otea space free-after never       # the default: nothing is freed
otea space restore TASKS-12       # bring back that item's files from the trash
```

Otea frees nothing on its own unless you choose a time: 30, 90 or 180 days after an item closes, in Settings, **Disk space** (the desk of this computer only), or with `otea space free-after`. Before anything moves it says how much, from how many items and what stays, and asks you to confirm (`--yes` in a script). From then on the desk server frees what comes due.

What goes is the heavy files of items that are done or discarded: captures, videos and sound, and any other file of 256 KB or more. What stays is every text, note, decision and the whole history, and the name, size and date of every file. Links and item pages keep working, and where a file was, the page says it was freed and when.

**The trash.** A freed file waits 7 days in the project's own trash (`trash/` in its data folder) before it is really deleted. Meanwhile the item says how many days of use are left before it is deleted and offers **Bring it back**; Settings lists what waits, item by item; `otea space restore <item>` does the same. A file another program has open comes back on its own once it lets go, and Otea says so. A file you bring back is kept and never freed again. It also comes back on its own when its item is opened again, when the same file is attached again, or when you choose **Never** or a longer time than the item has been closed. Space is said as freed only once it has left the disk; what waits in the trash is said apart. Previews, and the copies agents are given to read a file, are made from it, so they go at once, with no trash, and are made again when needed. The copies of what was attached in the conversation or to a note go the same way once that message or note is older than the time chosen; what was attached stays. Until a copy is taken away, a file an agent has read takes its space twice (some disks, such as APFS or Btrfs, can make the copy without using more).

**Days are counted as lived**, for how long an item has been closed and for the days in the trash, as for [a deleted project](#deleting-a-project): each look adds the time since the last one, at most one day and never more than the computer's uptime says, so a clock that jumps forward frees nothing early, and a computer that is mostly off takes longer. The copies of what was attached in the conversation or to a note are the exception: their age is read off the date it was attached, and only a copy goes, made again when needed. Everything is judged again just before a file moves and just before it is deleted.

A file is kept as its bytes are: while an open item, a closed one that is not due yet, the conversation or Notes also holds the same file, it stays. Nothing outside this project's folder in the Otea home is touched, no link is followed, and a project that keeps its data in `.otea/` inside its repository frees nothing. Each step is written down, so a computer that stops half way finishes it the next time. Once for each project, when its data passes 1 GB, the guide says so and leads to its setting. Only the person chooses and brings back: an agent is refused, and a paired phone has no way to it.

## Moving a local project to common storage

A project created in `.otea/` (with `otea init --local`, or before common storage was the default) stays there until you move it; Otea never migrates on its own. `otea migrate --to common`, run from the project:

1. copies the database into `$OTEA_HOME/data/<id>/` with `VACUUM INTO` and checks the copy (`PRAGMA integrity_check`, and the same row count and last row id in every table);
2. copies `evidence/` and `presets/`, registers the project (same id) and links its folder;
3. renames `.otea/` to `.otea.migrated-<date>-<time>/`, a backup Otea never deletes (excluded from git like `.otea/`);
4. prints what it did and how to undo it: `otea projects forget <folder>`, rename the backup back to `.otea`, and delete the copied data folder once it is no longer needed.

It refuses (exit code 18, `in_use`) while this computer's `otea serve` runs (it holds the project's database open), and when another process holds or writes the database during the move, leaving everything as it was. Running it again on a migrated project does nothing; if a run stopped after registering the project, the next one only moves the old folder aside, once its contents match the copy.
