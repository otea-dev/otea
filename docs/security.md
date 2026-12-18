# Security and data

What Otea keeps on your computer, what it listens on, what it sends out, what it writes into your repositories and how to remove it. Everything here is read from the code; if you find a line that no longer matches what Otea does, that is a bug worth reporting (see [SECURITY.md](../SECURITY.md)).

## In short

- Otea runs on your computer. The CLI and the MCP server read and write local files and make no network call of their own, apart from the `otea` command's daily version check and the git and GitHub calls you ask for. `otea serve` and the desktop app run a small web server for the desk.
- That server listens on `127.0.0.1` only, unless you open the local network for a phone. Even on `127.0.0.1` it answers only a browser that signed in with the key in `ui-token`, or a paired device.
- Otea has no account, no cloud service and no telemetry. Its few network calls, two of them update checks that run by default, are listed in [What leaves the machine](#what-leaves-the-machine).
- Otea writes into a repository only when you ask it to: [What Otea writes in your repositories](#what-otea-writes-in-your-repositories).
- Otea's rules (who reviews, what only you approve on the desk, what lands on main through Otea's pre-push hook) hold against an agent's mistakes and overreach through `otea` and its MCP server. They do not stop an agent that sets out to act as you: one that runs as your user account with a shell can read the Otea home (the key is the file `ui-token`) or edit the database directly. Otea itself never hands an agent a way in: `otea open`, `otea serve` and the `--no-open` of `otea serve start` and `otea start`, which print a sign-in link, refuse an agent (one that gives a name, or whose command runs under an agent's harness; see [What Otea stops](working-with-agents.md#what-otea-stops-and-what-it-cannot)). Keep a link you ask for to yourself. If you need a hard boundary, run the agent in a sandbox or under another account without access to the Otea home.

## Where data lives

Everything is under the Otea home: `$OTEA_HOME`, which defaults to `~/.otea` (on every OS, so `C:\Users\<you>\.otea` on Windows).

| What | Where | Notes |
| --- | --- | --- |
| Each project's items, notes, events, boards and agents | `<home>/data/<project id>/otea.db` (SQLite) | One database per project. A project made with `otea init --local` keeps it in `.otea/otea.db` at the repository root instead. |
| Evidence files (screenshots, logs, anything attached to an item) | `<home>/data/<project id>/evidence/<sha256>` | Stored once by content hash. A copy under the attached name is linked at `files/<number>/<name>` beside it, for agents to open. Each file is capped at 50 MB. |
| Which folders belong to which project | `<home>/registry.db` | |
| Paired devices, phone settings, notification targets, the local projects the server serves | `<home>/machine.db` | A device's token is stored only as a hash. |
| The sign-in key | `<home>/ui-token` | 32 random bytes, base64url. Created on the first `otea serve` and reused. |
| The server's Web Push keys | `<home>/push-keys.json` | Used to send notifications to paired phones. |
| Where the server runs | `<home>/serve.json` | The port and the process id, nothing secret. |
| The port it last ran on | `<home>/serve-port` | Written by the background server (`otea serve start`, not for `--port 0`), kept after it stops, so the next start comes back on it. Nothing secret. |
| Single-use sign-in links | `<home>/signin-links/` | What `serve --no-open`, `serve start --no-open`, `start --no-open` and `open --no-open` print for the person, instead of the key (an agent is refused them): one file per link, named by the hash of its token, holding when it ends (10 minutes). Removed when used; the ones that ended go when the next link is made. A transcript that keeps a printed link holds nothing that signs in after one use or after 10 minutes. Redeeming a link sets the browser's session cookie, which carries the key itself (the same cookie `otea open` sets), so the link limits what a transcript leaks, not what a signed-in browser holds. |
| What the background server prints | `<home>/serve.log` | Written by `otea serve start`. It holds no sign-in link, and is emptied at the next start once it passes 256 KB. |
| The desktop app's preferences and recent projects | Electron's user data folder for `Otea` | `settings.json`, `recent-projects.json` and cached icons. |

Otea restricts `ui-token`, `push-keys.json` and `serve.log` to your user (mode `0600`; on Windows, which ignores the mode, an ACL for your account alone). It does not change the permissions of the databases or the evidence files: they have the permissions of the folder they are in, which for a home folder is normally your user's alone. The databases are not encrypted. If your disk needs to be protected at rest, use your operating system's disk encryption.

Otea moves nothing of this off the computer by itself. Backing up the Otea home (or a project's `data/<id>/`) is a plain copy of those files.

## What listens, and where

| What | Listens on | When |
| --- | --- | --- |
| `otea serve`, `otea serve start`, the desktop app | `127.0.0.1`, port 4400 (`--port` changes it) | While it runs. One server runs per Otea home. |
| The same server, on your private network addresses | each private address of this computer (`10.x`, `172.16-31.x`, `192.168.x`, Tailscale's `100.64-127.x`, link-local), at the same port | Only after you open the local network: Settings > Phone, `otea phone lan --open` or `otea serve --lan`. `otea serve start` never opens it. Closing it stops those listeners. |
| `otea mcp` | nothing: it speaks to the agent over standard input and output | While the agent runs it. |
| The CLI | nothing | |

The local network is plain HTTP and is closed by default. A phone gets in only after pairing: you read a code on the desk (valid for 10 minutes, burned by 5 wrong tries, 10 attempts a minute per address) and the phone sends it back; the server answers with a device token the phone keeps in a cookie. `otea devices revoke` or Settings > Phone ends a pairing at once. Over the local network a request must also name one of this computer's own private addresses or its `.local` name; any other name is refused. Through Tailscale, Otea runs `tailscale serve` (HTTPS on your tailnet, forwarding to `127.0.0.1`) only after you confirm the exact command shown in Settings > Phone.

### Reading from this computer needs the key too

Reaching `127.0.0.1:4400` is not enough to read the desk. The server answers its API (items, notes, evidence, events, live streams, settings) only to:

- a browser signed in with `otea open` (or `otea serve`, or the desktop app), which holds the session cookie `otea_session_<port>` (HttpOnly, `SameSite=Strict`); or
- a paired device, which holds its own cookie.

Anything else gets `401 unauthorized`. That includes other programs on this computer, other users of a shared machine, and web pages that point a browser at `localhost`. Two calls stay open without a session: `GET .../api/session`, which only says the caller cannot act, and the pairing calls, which have their own code check. The static page itself (its scripts and styles) carries no project data and is served to anyone who can reach the port, and `/` redirects to the first project's page, so its id (a name and six random characters) is visible. The sign-in at `/auth` is open too, but takes only the key.

The key is the file `<home>/ui-token`. `otea open` puts it in a one-time link to your own browser (sent with `Referrer-Policy: no-referrer`) and the server answers with the session cookie; `otea phone` and the desktop app read the file and send the same cookie. Anything that can read your home folder as you can read the key, and could read the databases directly too: the key protects against other users and against pages in your browser, not against code running as you. To get a new key, stop the server, delete `ui-token` and start it again; every browser then signs in again with `otea open`.

Writes need more still: the signed-in browser, the page's own origin (checked on every write), and, for what changes a project's setup, the desk's own browser rather than a paired phone.

### What a paired phone may do with a board

One exception to that rule, and only one: **a paired phone may approve a board an agent drafted.** It reads the draft (`GET /api/boards/:id/phone-review`), publishes it (`POST /api/boards/:id/publish`, or `…/publish-pair` for the two boards of a pair made together) and undoes that publish (`POST /api/boards/:id/restore`, `…/restore-pair`; `POST /api/boards/:id/phone-undo` says whether it still can: it tries the undo and rolls it back, so it is a POST that takes the database's write lock, never a read or a cached answer, and a busy database answers 503 `busy`). Drawing, saving or merging a draft, discarding, creating, archiving, unarchiving and deleting boards, and every other route that sets the project up, stay on this computer's signed-in browser: a paired phone gets `desk_only` (403), also for these routes on a board it may publish.

Which board: one whose draft an agent handed in, whose Request waits for the person, and that the person never saved or merged into on the computer (a draft you drew, or one an agent adopted from your own unfinished draft with `otea board draft --change`, stays on the computer). It goes alone or with the boards of its set: only a never-published draft that nobody touched, that has no Request of its own and that names the board back in its own `madeWith` (an agent writes `madeWith` in its draft, so it never reaches a board you are drawing).

The phone's publish is its own check, not a loosened one, and it runs inside the transaction that publishes:

- The stamp of the draft it read (a hash of what the draft says and of the version in use it changes, so the same draft handed in again over the same version is still the one read) is required, and a draft that differs now, or a set of boards that is not the one read, is refused with `draft_changed` and nothing is published.
- **The tick.** A change to a board in use needs `acknowledged: true` (the page's «I understand what changes»), whatever it is, words included: there is no list of exceptions. Words decide too (with the names of two choices swapped, a lead that reads one of them sends other items past a review, and a hint or an instruction is what agents follow). So does what the plan holds or moves (items that change step, items that now wait or whose branch freezes, handoffs that need more). The refusal is `needs_understanding` with the reasons, and the sheet says each one in plain words. A board nobody published needs it only when it protects a branch, or has a lead or way that skips a step someone reviews. One rule in `src/core/board/phone-approval.ts` decides it for the server and the page.
- **Nothing unread.** The page lets the person open every change, one by one, with its before and its now, and a new board line by line. The list is made by comparing the two boards whole (`src/core/board/lines.ts`), not from a list of what can change, so what the page has no sentence for is there too, the order of its fields and steps included. The only things it leaves out are the format's own version number and what the template said in other languages. A setting that holds the id of a step, a field or a choice is said by that one's name; everything else is said as it is written, each text in a box of its own, with any character that does not show (zero-width, direction marks) said by its code. A board protects one branch: a second protected branch field is refused. So is a condition (a part asked only when…, a shortcut) on a value its field cannot have. What a draft says in other languages is never taken from the agent.
- The items of a removed step go where the plan suggests, sent explicitly and shown; another place, or a plan with no place, is refused (`phone_moves`) and is done on the computer.
- The act is yours, signed `human`, with `surface: "phone"` in its events. There is no command or tool for it, so an agent has no way to it; a request needs the paired device's cookie and the page's own origin. It is never kept to be sent later: offline, the page says it cannot. A retry of a publish that went through (a double tap, a bad network) is answered with what happened and publishes nothing twice. An undo names the version it undoes (`publish_undone` if it was undone already) and takes back only the boards that same act published, which the Request's closing event records; a board you published on the computer is never taken back.

## What leaves the machine

Otea has no server of its own to send anything to, and sends no usage data. It makes the network calls below and no others. Two run by default, the desktop app's update check and the `otea` command's version check; the rest are tied to something you did.

- **The desktop app's updates.** An installed desktop app (not `otea` from npm) checks the project's GitHub Releases for a newer version when it starts and every four hours, and downloads it in the background when there is one (an unsigned macOS build only tells you a newer one exists). When it finds one it also reads that release's `whats-new.json` (a small text for people, at most 12 kB, read as data with a fixed shape and never as HTML) to show what is new, from the same GitHub Release; no cookie, no identifier.
- **The `otea` command's version check.** At most once a day, when you run `otea` at a terminal, it sends one `GET` to the npm registry (`https://registry.npmjs.org/@otea%2Fcli/latest`, no cookie, no identifier, no body) and prints one line if a newer `@otea/cli` exists. The registry sees your IP address and that request, as for any `npm` call. The answer is kept in `update-check.json` in the Otea home, and a failed or slow try (it waits at most about a second) is tried again in an hour. It never runs in CI (`CI` set), under `--json`, when the output is piped, for an agent (`--as`, or `OTEA_AGENT` set), for `otea mcp`, `check`, `serve`, `wait`, `events` or `uninstall`, or in the desktop app. `OTEA_NO_UPDATE_CHECK=1` turns it off.
- **The desk's notice of a new version (the npm package only).** The desk served by `otea` from npm (not the desktop app, which has its own update check above, and not a checkout) tells you in the browser, on this computer's signed-in desk only (never on a paired phone), that a newer `@otea/cli` exists. It uses the command's own check and its stored answer (`update-check.json`): a day has one request to the registry however many commands or tabs ask, a server left open for days looks again once a day, and `OTEA_NO_UPDATE_CHECK=1` turns off both. The answer is read as data (a plain x.y.z that is newer, or nothing; a failure says nothing). When you open the «What is new» window, the server reads that version's `whats-new.json` from its GitHub Release (`https://github.com/otea-dev/otea/releases/download/v<version>/whats-new.json`: at most 12 kB, a fixed shape, never HTML, no cookie, no identifier); your browser asks nothing of any other address, so the page's content security policy does not change. What was told is kept in `desk-update.json` in the Otea home. It never installs anything: the window gives the `npm i -g @otea/cli` command for you to run.
- **The desktop app updating your terminal's `otea`.** When the `otea` your terminal finds is the global npm package `@otea/cli` (proved from its files, and from its `repository` being Otea's) and is older than the app, the app runs npm on your computer, by itself, with no prompt: at its start and when you open the «What is new» window (and again after 15 minutes, 1 hour and 4 hours when the registry does not have the version yet or a file was in use), to install exactly the app's version into the same folder. npm is run as `node npm-cli.js install --global --prefix <that folder> @otea/cli@<version> --registry=https://registry.npmjs.org/ --@otea:registry=https://registry.npmjs.org/ --ignore-scripts`, without a shell, from a folder of the app's own, never with administrator rights, with `npm_config_*` variables of the app's environment dropped (your `.npmrc`, with its proxy and certificates, still counts). npm contacts the public registry (it sees your IP address and the package request, as for any `npm i`); before telling you a version is not in npm yet, the app asks the registry itself (`GET https://registry.npmjs.org/@otea%2Fcli/<version>`, no cookie, no identifier). Before npm runs the app writes a small marker in its data folder (`installing.json`: the two versions and the folder), and removes it once `otea --version` confirmed the result; if the app is cut in the middle, its next start reads the marker (believing it only as far as the files agree) and finishes the install or puts the earlier version back. Only one install runs at a time per npm folder, across every copy of the app on the computer: a small lock file in `locks/` in your Otea home (`~/.otea`, or `$OTEA_HOME`; the home is never made for it: with none, in the app's own data folder), written whole and so never without its holder, which is known by process id and start time and is dead after 20 minutes at most; it makes no network call. One switch in the «What is new» window (`updateTerminal` in `settings.json`) turns all of this off, and updating npm never touches the app.
- **Git and GitHub, in your repositories.** When a board protects a branch, `otea check` and the desk ask the repository's own remote what it holds (`git ls-remote`, and `git fetch` of that branch) to compare it with what was approved. That is the remote you already configured, using your git credentials. `otea hook install --forge` runs the `gh` CLI, signed in as you, to set a GitHub ruleset on the protected branches. Otea sends nothing to any other server.
- **Notifications to a paired phone.** If you subscribe a phone to notifications (this needs Tailscale's HTTPS), the server posts an encrypted Web Push message to the push service your phone's browser named (its address is in the subscription). The push service sees the message's size and timing, not its text.
- **Phone status checks.** `otea phone status` and Settings > Phone fetch `/manifest.webmanifest` from the phone URLs (this computer's `.local` name and private addresses, or your Tailscale host name) to tell whether Otea answers there. They are requests to your own computer or your own tailnet name, nothing else.
- **Tailscale.** If you choose it, your phone reaches the desk through Tailscale's network, as that service works. Otea only runs the `tailscale` command on your computer.

Apart from the list above, Otea sends no usage data and makes no other network request. If that changes, this page changes with it.

**What your agents send is not on this list.** An agent that reads an item, a note or an attached file through `otea` or MCP has them in its session, and its harness sends them to the model provider you chose for it, as it does with everything else it reads. Otea does not control or see that traffic.

The web page the server serves loads its fonts and scripts from the server itself, not from a CDN.

## What Otea writes in your repositories

Common storage (the default for `otea init`) writes nothing into the repository. Otea writes there only when a command asks it to:

| File | Written by | Notes |
| --- | --- | --- |
| `AGENTS.md` | `otea init --agents-md`, `otea connect` | A short block between `<!-- otea:begin -->` and `<!-- otea:end -->` that tells agents to read `otea board` and run `otea next`. Yours to commit. |
| `.git/hooks/pre-push` (or where `core.hooksPath` points) | `otea hook install --git` | Runs `otea check` before a push and refuses a push a board protects. Never overwrites another pre-push hook. Never committed when under `.git`. |
| a GitHub ruleset on the repository | `otea hook install --forge` | Set through `gh`, only when you run it. |
| `.otea/` and a line `.otea/` in `.git/info/exclude` | `otea init --local` | The project's data, kept out of git. |

Otea writes no agent configuration: no `.mcp.json`, no `.claude/` files. `otea connect` prints the MCP server entry, and each agent adds it to its own harness. Older versions could write Claude Code hooks to `.claude/settings.local.json`; Otea no longer does, and `otea hook remove --claude` takes out what they wrote.

More on these files in [Projects](projects.md#files-otea-writes-in-the-repo).

## Deleting a project

Deleting a project removes folders, so it is the person's alone: the desk's routes need this computer's signed-in browser (a paired phone gets a refusal, `desk_only`), and `otea projects delete` and `restore` refuse an agent by name, by harness or by a detached parent, as `otea open` does. The code that removes a folder works only inside the Otea home: the project's `data/<id>` and `trash/<id>`, the id being a lowercase slug (never empty, a path, `..` or a drive), no step of the way a link, and the registry's data folder equal to that one; anything else is refused and nothing is removed. Adding a project from the desk reads the disk only as far as the folder typed: whether it exists, is a folder, is writable, which project covers it and its repository's root; it lists nothing. See [Projects](projects.md#deleting-a-project).

## Removing Otea

The short way: `otea uninstall --dry-run` lists what it would do, and `otea uninstall` does it in every repository the registry knows (the pre-push hook and the `AGENTS.md` block, only when they are exactly what Otea wrote) and stops the server; `--purge-data` also deletes the Otea home after you confirm. What `otea uninstall` does exactly: it goes through the repo you are in and every repo or folder the registry links to a project (`otea projects list`), and leaves each as it was before `otea init`. It removes only what is exactly Otea's: a pre-push hook that is, line for line, one of the hooks Otea has written, and an `AGENTS.md` block that is the one Otea writes, once, between its markers (when `AGENTS.md` is a link, the block is taken out of the file it points to, and a link to a file that would be left empty stays). If it cannot read the registry it says so and only cleans the repo you are in. A hook you edited or added to, another pre-push hook, markers that are repeated or have your text inside them, and every other line of `AGENTS.md` stay, and it says so; `AGENTS.md` is deleted only when nothing else is in it. It says what it removed, which registered folder no longer exists and any folder it could not clean (it goes on with the others, and exits 1). It stops this Otea home's background server by its process id. `--only repos` or `--only machine` does one half. It does not touch your data: `--purge-data` also deletes the Otea home and the repo's `.otea/` (every project, board and item in them, with no way back) after you type `yes` (`--yes` answers for a script). It stops the background server first, whatever `--only` says, refuses if it cannot, and only deletes a folder that holds Otea's registry and is not a filesystem root, a folder holding your home folder or where you run it, or a folder holding a repo or folder registered to a project. A GitHub ruleset from `otea hook install --forge` goes with `otea hook remove --forge`, before the command is gone.

The steps by hand:

1. Stop the server: `otea serve stop` (and quit the desktop app).
2. In each repository you used it in, take out what it wrote: `otea hook remove --git`, `otea hook remove --forge` and, if an older version wrote them, `otea hook remove --claude`; delete the block between `<!-- otea:begin -->` and `<!-- otea:end -->` in `AGENTS.md`; delete `.otea/` and any `.otea.migrated-*` folder of a local project, and the `.otea/` line in `.git/info/exclude`.
3. Remove Otea's MCP server from each agent's configuration (the entry named `otea`).
4. If you set up Tailscale for a phone: `tailscale serve --https=443 off`.
5. Uninstall the program: `npm uninstall -g @otea/cli`, or uninstall the desktop app with your system's usual way (the Windows installer takes its `PATH` entry with it; on macOS delete `/usr/local/bin/otea` if you added it).
6. Delete the Otea home, `~/.otea` or whatever `$OTEA_HOME` names. This is every project's data, the evidence files and the keys, and it cannot be undone. Export or copy what you want to keep first.
7. Delete the desktop app's user data folder (`Otea` in your system's application data folder), if you used it.

## Reporting a problem

See [SECURITY.md](../SECURITY.md).
