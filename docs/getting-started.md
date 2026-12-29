# Getting started

**A local board where your AI agents hand you their work, and you hand back decisions, without keeping their sessions open.**

You talk with one agent, your assistant: it turns what you ask into work and keeps your other agents busy.
You only review and decide, on the desk or on your phone. Otea has no cloud and no accounts, and keeps its data on your computer; [what it does send out](security.md#what-leaves-the-machine) is short, and listed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-talk-dark.png">
  <img src="images/desk-talk-light.png" alt="Assistant, the desk's conversation page: a short conversation with the assistant, whose living mark stands beside the title. Each request became a change, shown under the answer with who works on it, and the Topics list in the column on the right names each topic of the conversation and says where its work stands">
</picture>

## Start in 2 minutes

Pick the path that fits you; both end at the same three steps below.

**With a terminal.** You need [Node.js](https://nodejs.org/) 22.18 or later.

```sh
npm i -g @otea/cli
cd /path/to/your/project     # usually a repository
otea start
```

`otea start` makes the project and a first board (**Changes** in a git repository, **To-dos** in a plain folder), starts the desk and opens it in your browser. It prints the three steps below as well.

**Without a terminal.** Use the desktop app: no Node, no npm.

1. **Download the installer** for your system from the [latest release](https://github.com/otea-dev/otea/releases/latest) and open it ([how to get past the "unsigned" warning](#install)).
2. **Open Otea and pick a folder**: the one your project lives in, or a new empty one. A new project, with no boards and no assistant, opens on **Assistant**, where you connect it (the steps below). To pick a board yourself instead, go to **Your turn** and click **Pick a board** (**To-dos** if you do not code, **Changes** for a repository), look it over and **Publish** it: a board starts as a draft that nobody sees until you publish it. Later boards are under the gear menu at the foot of the sidebar, in **Studio**.
3. **On macOS**, click the Otea icon in the menu bar and choose **Install the otea command**, so your agent can run `otea`. Windows and the Linux `.deb` do it when they install.

**Then, the same for both:**

1. On the desk open **Assistant** (from another view, **Connect assistant** takes you there), choose your coding agent among the ones on this computer (Claude Code, Codex, Antigravity, OpenCode, or another that speaks ACP with its command) and click **Connect**. Otea starts it with your own account and plan, as when you open it in the terminal. Nothing starts before you click.
2. Write to it. It reads the project before its first answer. In a project with no boards of its own it asks how you work, one question at a time, and drafts the boards with you; you publish them in **Studio**. From then on you ask for things in **Assistant** and decide in **Your turn**. This is the one onboarding.

**Or by hand**, when your agent is not on the list or you want it in your own terminal: choose **I would rather connect it by hand**, click **Copy the text** (in a terminal, `otea prompt --role assistant` prints the same), start a new session of your agent **in that same project folder**, paste the text and send it. If it asks for permission, allow `otea`. In a new project [Otea prepares each agent's copy and lands what you approve](working-with-agents.md#when-otea-prepares-checks-and-lands), so `otea` is enough for that. Allow `git worktree add` and `git push` only where the agents do that work themselves (a project you already had, until you switch it in Settings) on boards that work on branches or push (**Changes** and **Bugs** do), or the agent stops halfway, and leave them out if you [handle git yourself](working-with-agents.md#if-you-handle-git-yourself). Both ways are the same assistant, and you change between them in **Settings** ([how it is connected](working-with-agents.md#how-the-assistant-is-connected)).

**The boards fit how you work, not the other way round.** Templates are a starting point. Tell the assistant how you work and it drafts boards for that: which steps there are, what you need to see before you approve, whether it uses branches, who commits and pushes, and what must never happen without you. The more detail you give it, the closer the first draft is. Nothing is in use until you publish it, and you can change a board later. To have the assistant design the first one with you, choose `3` (no board now) when `otea start` asks; if you already have a board, ask the assistant for another.

The assistant, the workers and the refiner are sessions of your own agent. Otea starts the assistant's, once you connected it; the assistant starts the others, as many at once as you allow. Without an assistant, one agent can still work alone: [`otea prompt`](working-with-agents.md#what-to-paste-into-an-agents-chat) prints the text for it.

## To define a project

Otea is for planning too, not only for tasks you already have. When what you have is an idea, a direction, or a plan written somewhere else (a document, a page, a web tool), tell your assistant: it reads the plan if it can (a file, a link), and if not you paste it. It then proposes a board for that kind of work, such as **Ideas → Tasks** ([the boards](boards.md)): an agent researches, asks you what it needs, proposes and draws, and you **send it back with comments** (which opens another round) or **approve**; the tasks that come out go to a second board for the agents to do.

A board is the route each request follows between you and your agents, and it can be changed. There can be several, one for each kind of work, and a board can exist only to define a project. When a request does not fit the boards you have, ask your assistant for another.

## What your assistant does, and what it never does

**Your decisions stay yours.** Only your tap approves, sends back, drops or answers, on the desk or on the phone.

What the assistant does:

- Turns what you ask in Assistant into items on your boards (a request) or into an answer (a consultation), and says which it did.
- Keeps one agent per board that has work, and a refiner for your Notes, running: it launches them with their own texts, or tells you how many sessions to open when your harness cannot run background agents.
- Tells you in Assistant when something reaches your review or gets stuck, with a link, and answers "what is waiting for me?" from what Otea counts, never from memory.
- Offers a one-tap card when you change your mind about something in review: your tap sends it back with your note.

What it never does:

- Do an item itself, or take, claim or hand one off: that is the agents' work.
- Approve, send back, drop or answer for you. An agent may pass on your words, and the desk shows them as relayed, never as your own act; a decision that lands code or closes an item is never relayed. The timeline records only your tap as `human (ui)`.

## The desk and the phone

- **Assistant** is the conversation with your assistant, whose living mark shows whether it listens, thinks or is away. **Topics** (a column on a wide window, a tab on a narrow one) groups the conversation by matter: what waits for you, what is in progress, the rest, each with where it stands (read from its items), when it was talked about and how many messages it holds. Open one to read only its messages, with the time of each, and to write in it; **#** or **Pick up a topic** in the box writes in an older one, and a message can be cited from its menu. Your assistant sorts the turns, and what you move, rename or join stays as you set it, with **Undo**. **Notes** keeps your loose ideas (**New item › Quick note**, or **Panel › New item › Quick note** on a phone): the refiner turns each one into an item and asks you what is missing, with buttons.
- **Your turn** is what waits for you: questions, reviews, your own steps and what is **Stuck**. **Review one by one**, at its end, shows the reviews one card at a time.
- **Ask your assistant**, a button on every page but Assistant (**Ctrl+J**, **⌘J** on a Mac), opens the assistant in a panel. A chip over its box says what you are looking at, and goes with your message.
- **Search**, the first row of the side bar (**Ctrl+K**, **⌘K** on a Mac; a magnifier on the phone), finds any item by its title, its id or a word, closed ones too, and what was said to the assistant.
- On a phone, the bottom bar is **Your turn** · **Assistant** (the living mark, opens the Assistant view) · **Panel**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-your-turn-dark.png">
  <img src="images/desk-your-turn-light.png" alt="The desk's Your turn page in a demo project: a stuck item, two questions, a change to review, a bug to triage and, at the foot, the start of what is on the way with agents">
</picture>

**Your turn**: what waits for you, and what the agents are on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-review-dark.png">
  <img src="images/desk-review-light.png" alt="A change under review on the desk: the agent's diff and its before and after screenshots, side by side">
</picture>

A change under review, with the evidence its step asked for: the diff and before-and-after screenshots.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-review-dark.png">
  <img src="images/phone-review-light.png" alt="The same change on a phone: the agent's handoff note and its screenshots, with Send back and Approve" width="300">
</picture>

The same change on a phone, with the agent's note and your two moves.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/demo-agent-loop-dark.gif">
  <img src="images/demo-agent-loop-light.gif" alt="A change's page on the desk: the agent ticks the checklist (branch, diff, screenshots), the route moves from its lane to yours, and the delivery waits there for the person, with Review the delivery. Caption: The agent does the steps. You only review.">
</picture>

**The agent does the steps; you only review.** It ticks the checklist the board asks for, the route moves from its lane to yours, and all that is left for you is Approve. The handoff lives in the item, not in the session: evidence, history and the next step are stored with it, so an agent can hand it over and its session can close.

## Your phone and notifications

**Settings › Phone** has three options, and you can switch at any time: only this computer (the default), your phone on the same Wi-Fi at home (plain HTTP), or from anywhere with Tailscale (HTTPS on your own network; its Personal plan is free for non-commercial use). **Pair a phone** shows a QR code and a code that works once, for 10 minutes. Offline, the installed phone app is read-only except **New**: a capture waits in a queue on the phone and goes when it is back.

Notifications need no setup in the desktop app, which uses the system's own and shows what waits for you in the tray or menu bar. A phone gets them as Web Push, which browsers give only to HTTPS pages: that means Tailscale. Turn them on in **Preferences › Notifications**; they include your assistant's replies and a note that it went offline with messages waiting. [Several projects and a phone](phone.md) has the steps.

## What Otea stops, and what it cannot

Otea stops an agent that misuses its own interfaces, the command line and MCP: it holds each agent to its role, binds a name to the session that declared it, keeps an item's request and fields still while it waits for your review, and refuses an approval from anything but your tap.

It cannot stop a process running as you on this computer: one can read `~/.otea/ui-token`, edit `otea.db` directly or push with `--no-verify`. Keep sign-in links to yourself, and if you want a hard boundary, run the agents in a sandbox or under another account. [What Otea stops, and what it cannot](working-with-agents.md#what-otea-stops-and-what-it-cannot) and [Security and data](security.md) say how.

## Install

The **desktop app** and the **`otea` command from npm** are the same Otea, with the same boards, phone and agents. **Windows**: the desktop app (one click, it updates itself and puts `otea` in your terminal). **macOS**: the desktop app for its own window and notifications (you download each new version), or npm if you already use Node. **Linux**: the `.deb` on Debian or Ubuntu, the AppImage elsewhere, or npm.

<details>
<summary><strong>What each one gives you</strong> (a table, if you want to compare)</summary>

| | Desktop app | npm (`npm i -g @otea/cli`) |
| --- | --- | --- |
| How you open Otea | Its own window, from the app icon | A tab in your browser, after `otea serve` in a terminal |
| Icon in the tray or menu bar | ✅ Shows what waits for you; closing the window keeps it running | ❌ |
| Count on the taskbar or Dock | ✅ Windows and macOS · ❌ Linux | ❌ |
| Notifications on this computer | ✅ The system's own | The browser's, only while a tab of Otea is open (opt in in Preferences) |
| Updates | ✅ Windows · ✅ Linux (the `.deb` asks for your password) · macOS: it tells you, you download it | The desk tells you and gives you the command (`npm i -g @otea/cli`) |
| `otea` in your terminal | ✅ Windows and `.deb` · macOS: one click in the menu bar · ❌ AppImage | ✅ |
| Needs Node.js | ❌ It brings its own | ✅ Node.js 22.18 or later |

</details>

**The desktop app.** Download from the [latest release](https://github.com/otea-dev/otea/releases/latest): `Otea-Setup-<version>.exe` (Windows), `Otea-<version>-mac.dmg` (macOS, Apple silicon and Intel), `Otea-<version>-amd64.deb` (Debian, Ubuntu) or `Otea-x86_64.AppImage` (any other Linux). The installers are not signed yet, so your system warns you the first time:

- **Windows.** Your browser may warn about the download: in **Edge** click the arrow next to **Delete**, then **Keep** (then **Show more**, **Keep anyway**); in **Chrome** open the download's menu and choose **Keep**. Open the `.exe`; if a blue window says "Windows protected your PC", click **More info**, then **Run anyway**. It installs for you alone, with no administrator. If an install or an update is cut short (the computer is turned off, the installer is ended) and Otea does not open or is gone, download the installer from the latest release and run it again: it installs over what is left, and your projects and settings are kept.
- **macOS.** Open the `.dmg`, drag Otea to Applications and open it. When macOS says it cannot check it, click **Done**, open **System Settings › Privacy & Security** and click **Open Anyway** next to the message about Otea. To have `otea` in your terminal, click the Otea icon in the menu bar and choose **Install the otea command**.
- **Linux.** `.deb`: `sudo apt install ./Otea-*.deb` (Otea in the apps menu and `otea` in your terminal). AppImage: `chmod +x Otea-x86_64.AppImage && ./Otea-x86_64.AppImage`. An AppImage runs from a temporary folder that changes at every start, so a pin made from the open window is lost: the first time, Otea offers to add itself to the applications menu (a launcher, `~/.local/share/applications/otea.desktop`, that points at the real file; it is never written without your yes, never over a launcher that is not Otea's, and **Preferences › Window** takes it out again). When the AppImage updates itself the new one takes the file's place, under the same name. One downloaded with a version in its name (`Otea-<version>-x86_64.AppImage`) is renamed to `Otea-x86_64.AppImage` by its next update, once: the launcher follows it, and a shortcut or pin you made yourself to the old name has to be made again. If you move or delete the file yourself, the launcher stops working until you open Otea from its new place; it then points there, but only once the file it named is gone (another copy that is still there never takes it).

In the app, Ctrl (Cmd on a Mac) with + and − or with the wheel zooms the window from 50% to 300%, and Ctrl 0 goes back to 100%; **Preferences › Window** shows it and remembers it for every window.

Each release has a `SHA256SUMS.txt`: compare it with `Get-FileHash .\Otea-Setup-*.exe` (Windows PowerShell), `shasum -a 256 Otea-*-mac.dmg` (macOS) or `sha256sum -c --ignore-missing SHA256SUMS.txt` (Linux).

**The `otea` command.** Node.js 22.18 or later (Node 24 recommended), then `npm i -g @otea/cli` and `otea --version`. If it fails with a permission error (EACCES), do not use `sudo`: install into a folder of your own, `npm i -g --prefix "$HOME/.otea-npm" @otea/cli`, and put that folder's `bin` on your `PATH` (on Windows, the folder itself: `npm i -g --prefix "$HOME\.otea-npm" @otea/cli`; update and remove with the same `--prefix`). On Windows, an agent's shell that is not Git Bash may fail to find `otea` or refuse `otea.ps1`: call `otea.cmd`, or allow scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. In Git Bash, set `MSYS_NO_PATHCONV=1` for a command whose argument starts with `/`.

**From source**, to work on Otea or run what is not released yet (Git and Node.js 22.18 or later): `git clone https://github.com/otea-dev/otea.git`, then in it `npm ci`, `npm run build:ui` and `npm link`. To build the desktop app, see [`desktop/README.md`](https://github.com/otea-dev/otea/blob/main/desktop/README.md).

## Connect your agent with MCP

An agent can also work Otea as MCP tools instead of through the command line (the assistant still needs a shell). Run `otea connect` in the project: it adds a short block to `AGENTS.md` and prints the exact `command`, `args` and, when there is one, `env` of the server to add to your harness's own config, for this project only. Copy them as printed: the desktop app, Windows and a checkout each print a different form. [MCP](mcp.md) says where Cursor, VS Code, Antigravity, OpenCode, Codex and Gemini CLI keep that config, and `otea connect --check` says whether the agent was heard.

## Everyday commands

| You run | What it does |
| --- | --- |
| `otea start` | the first minutes in one command: the project, a first board, the desk in the background and the steps to your assistant; run again, it reports what exists |
| `otea init` | makes the project for this folder |
| `otea serve` | opens the desk in your browser |
| `otea prompt` | prints the text to paste into an agent's chat; `otea prompt --role assistant` the one for the session you talk with in Assistant (with no boards of its own, the text also has it draft them with you) |
| `otea pending` | what waits for you, counted the way the desk counts it |
| `otea connect` | adds the `AGENTS.md` block and prints the MCP server to add to an agent's config |
| `otea board add <name> --template <key>` | adds a board from a template, published at once |
| `otea projects lang en\|es` | changes the language of the project's boards and texts |
| `otea devices list` | lists the paired phones; `otea devices revoke <id>` unpairs one |
| `otea hook install --git` | in a repo: a pre-push hook that checks each push against the boards |
| `otea uninstall --dry-run` | lists what removing Otea from your repos and this computer would touch |

| Agents run | What it does |
| --- | --- |
| `otea next` | says which item to take now and what its step asks |
| `otea claim <id>` | holds the item for this step, so no other agent writes it |
| `otea handoff <id>` | hands the step on, refused until it carries what the step asks |
| `otea search "<words>"` | finds what was said or decided before, in the items (title, fields, the whole thread) and, for your assistant alone, in your conversation with it; `--all-projects` adds the items of every other project on this computer, read without opening them. Agents run it before asking you again |
| `otea wait --turn agent --unclaimed` | blocks until there is work, then `otea next` again |
| `otea wait --assistant` | the assistant listens for your messages, your notes and what reaches your review, and what it returns holds your messages whole; with `otea say` it answers |
| `otea notes take --next --wait` | the refiner takes the next note from your Notes (`otea notes` lists them, `otea create --from-note` files one as an item, `otea notes close` closes one that needs no item) |
| `otea run -- <command>` | runs a heavy command when the computer has room; with [turns for heavy tasks](turns.md) off it just runs it |

`otea help` lists every command, and `otea <command> --help` its options; the [docs](#docs) go into each part.

## What Otea writes in your repo

| What | Written by | Removed by |
| --- | --- | --- |
| A block in `AGENTS.md`, between `<!-- otea:begin -->` and `<!-- otea:end -->`, that points to `otea board` | `otea connect`, `otea init --agents-md` | `otea uninstall` |
| The `pre-push` hook (in `.git/hooks`, or where `core.hooksPath` points), marked `# otea-hook` | `otea hook install --git` | `otea uninstall`, or `otea hook remove --git` |
| `.otea/` in the repo, and a line `.otea/` in `.git/info/exclude` | `otea init --local` | `otea uninstall --purge-data` deletes `.otea/`; the `.git/info/exclude` line stays (inside `.git`, never committed) |
| `.otea/worktrees/<item id>` and `.otea/tmp/<item id>/` | a worker agent on a code board: its own git worktree, and scratch files it deletes at handoff | `git worktree remove`; `otea uninstall --purge-data` deletes `.otea/` |

`otea init` in the default storage and the desktop app write nothing in the repo. Otea writes no harness config: if you added its MCP server to an agent's own config, remove it there. [Projects](projects.md#files-otea-writes-in-the-repo) has the detail.

## Upgrade and remove

**Upgrade.** `npm i -g @otea/cli` again (`otea --version` says what you run; `otea version` also says where it runs from and whether the `otea` on your `PATH` is another install: an older one first on the `PATH` stops at a database a newer Otea made, and from this version on its error names both installs. A build already published cannot say that, so there `where otea` (Windows) or `which -a otea` lists the installs). The background server keeps the old version until restarted: `otea serve stop`, then `otea serve start`. The desktop app updates itself on Windows and Linux (`.deb`); on macOS you download each new version. When the app has updated, it also brings an older `otea` installed with `npm i -g @otea/cli` to the app's version (only that, never the other way round; [the desk](desk.md) says how, and has a switch to turn it off). Your projects, boards and history live in the Otea home (`~/.otea`, or `$OTEA_HOME`), and an upgrade keeps them. Once a day, at a terminal, `otea` asks the npm registry whether a newer version exists and prints one line if so; `OTEA_NO_UPDATE_CHECK=1` turns it off ([when it never asks](security.md#what-leaves-the-machine)).

**Remove.** `otea uninstall --dry-run` lists every repo and file it would touch and changes nothing; `otea uninstall` takes Otea's hook and `AGENTS.md` block out of every repo and stops the background server, leaving your data alone. `--purge-data` also deletes the Otea home and the repo's `.otea/` (every project, board and item, with no way back) after you type `yes`. Deleting the data is yours to run: an agent or a scheduled job is refused, with `--yes` too. Then remove the command: `npm uninstall -g @otea/cli`, Settings › Apps on Windows, drag Otea out of Applications on macOS, `sudo apt remove otea-desktop` on Linux. [Removing Otea](security.md#removing-otea) has what it removes, line by line.

## Why Otea, and when not

An issue tracker or a TODO.md holds what to do. Otea also holds how, and checks it:

- **The board is the procedure.** An agent reads each step's instructions from the board (`otea next`), not from a prompt you repeat in every session.
- **Handoffs carry evidence.** The diff, the screenshots, the test output or the recording come with the item, and you review them there.
- **A gate checks what an agent can push.** The pre-push hook checks each push made through it: a branch only while its item's step allows it, and a base branch the board protects only once you approved. A push that skips the hook is not checked ([what Otea stops, and what it cannot](working-with-agents.md#what-otea-stops-and-what-it-cannot)).
- **Local-first and harness-neutral.** Data stays with your project (no cloud, no accounts), and any agent with a shell can use it. Every change is an append-only event, with who made it and through which channel.

When not to use it: you pair live with one agent and never step away (the chat already is the handoff); you need cloud sync or accounts; you need a signed installer.

> From the Spanish verb *otear*: to scan from a high vantage point, to watch what is happening and what is coming.

## Docs

- [Working with agents](working-with-agents.md): the assistant, the workers and the refiner, the commands agents run, leases, relaying a decision, waiting and events, profiles, what to paste into an agent's chat, and what your harness must allow.
- [MCP](mcp.md): working from an MCP client, `otea connect`, the tools and where each harness keeps its config.
- [The desk](desk.md): `otea serve`, the web UI, what only the desk does, and its API.
- [Several projects and a phone](phone.md): one server for every project, the phone on the local network or Tailscale, and notifications.
- [Dictation](dictation.md): speaking instead of typing on the desk or the phone, the models and where each one runs.
- [Turns for heavy tasks](turns.md): one queue for the whole computer so projects do not fight over it, what is in use, and `otea run`.
- [Sending feedback](reports.md): for invited people, what fails or what you would like, with a picture you mark, and exactly what is sent.
- [Projects](projects.md): where a project lives, the files Otea writes in the repo, linking several repos, and moving a local project to common storage.
- [Boards](boards.md): templates, the Matrix, boards that divide into others, an agent drafting a board, archiving, and the moves and git gates of agents.
- [Evidence](evidence.md): attaching files as proof, and how the item page draws them.
- [Relations](relations.md): parents, blockers and the other links between items.
- [Security and data](security.md): where Otea keeps its data, what listens and where, what leaves the machine, what it writes in your repos, and how to remove it.
- [Development](development.md): tests, `npm run dev:ui` and the token budget.
- [Product definition](otea-product-definition.md): the original design draft (v1), whose wording is older than the desk's.
