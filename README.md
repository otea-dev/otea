<h1 align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/otea-logo-dark.svg">
<img src="docs/images/otea-logo-light.svg" alt="Otea" width="116" height="161">
</picture><ruby><rp>Otea</rp></ruby>
</h1>

<p align="center">
<a href="https://www.npmjs.com/package/@otea/cli"><img src="https://img.shields.io/npm/v/@otea/cli?label=npm&color=2d54d3" alt="npm version"></a>
<a href="https://github.com/otea-dev/otea/releases/latest"><img src="https://img.shields.io/github/v/release/otea-dev/otea?label=download&color=2d54d3" alt="Latest release"></a>
<a href="https://github.com/otea-dev/otea/actions/workflows/ci.yml"><img src="https://github.com/otea-dev/otea/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.18-339933" alt="Node &gt;=22.18"></a>
</p>

<p align="center">
<a href="https://otea.lartweib.com/en/">Website</a> ·
<a href="https://otea.lartweib.com/en/docs/">Docs</a> ·
<a href="README.es.md">Español</a>
</p>

**A local board where your AI agents hand you their work, and you hand back decisions, without keeping their sessions open.**

An agent that finishes usually sits in its terminal with the session open, waiting for you, and with a few of them you lose track of which one it was. In Otea it leaves the diff or the screenshots its step asked for on a board on your computer, and its session can close. When you come back it is waiting in **Your turn**, on the desk or on your phone, and you approve it or send it back with a note. You talk to one of your agents, the assistant, who turns what you ask into work for the others.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-your-turn-dark.png">
  <img src="docs/images/desk-your-turn-light.png" alt="The desk's Your turn page in a demo project: a stuck item, two questions, a change to review, a bug to triage and a change an agent is working on">
</picture>

## Install

**The desktop app**, if you would rather not use a terminal. Download the installer for your system from the [latest release](https://github.com/otea-dev/otea/releases/latest). The installers are not signed yet, so your system warns you the first time; [how to get past it](docs/getting-started.md#install). Open Otea, pick your project's folder and then a board (**Changes** for a git repository, **To-dos** for anything else), look it over and publish it. On macOS, click the Otea icon in the menu bar and choose **Install the otea command**, so your agent can run `otea` (Windows and the Linux `.deb` do it when they install).

**From npm**, with [Node.js](https://nodejs.org/) 22.18 or later:

```sh
npm i -g @otea/cli
cd /path/to/your/project
otea start
```

`otea start` creates the project, offers a first board, starts the desk and opens it in your browser.

## Your first assistant

1. On the desk, open **Assistant** (a project with no boards of its own and no assistant opens on it) and click **Copy the text** (from another view, **Connect assistant** opens the same steps; in a terminal, `otea prompt --role assistant` prints it).
2. Open a new session of your coding agent (Claude Code, Codex, OpenCode or any other with a shell) in that same project folder, paste the text and send it. If it asks for permission, allow `otea`. In a new project [Otea prepares each agent's copy and lands what you approve](docs/working-with-agents.md#when-otea-prepares-checks-and-lands), so `otea` is enough for that. Allow `git worktree add` and `git push` only where the agents do that work themselves (a project you already had, until you switch it in Settings) on boards that work on branches or push (**Changes** and **Bugs** do), or the agent stops halfway, and leave them out if you [handle git yourself](docs/working-with-agents.md#if-you-handle-git-yourself).
3. Give it a minute or two, because it reads the project before it first answers. With no boards yet, it then asks how you work and drafts them with you, for you to publish. From then on you ask for things in **Assistant** and decide in **Your turn**.

**The boards fit how you work, not the other way round.** Templates are a starting point. Tell the assistant how you work and it drafts boards for that: which steps there are, what you need to see before you approve, whether it uses branches, who commits and pushes, and what must never happen without you. The more detail you give it, the closer the first draft is. Nothing is in use until you publish it, and you can change a board later. To have the assistant design the first one with you, choose `3` (no board now) when `otea start` asks; if you already have a board, ask the assistant for another.

**Otea is for planning too, not only for tasks you already have.** To define a project (an idea, or a plan written somewhere else), tell your assistant: [To define a project](docs/getting-started.md#to-define-a-project).

Otea does not start agents: the assistant and the workers it asks for are sessions of your own agent.

## Who it is for

It is for you if:

- you leave agents working and go do something else;
- you have lost track of which terminal was waiting for you;
- you want to see the diff or the screenshots before you approve.

Skip it if:

- you work with one agent and never leave it, because the chat is enough;
- you need accounts or cloud sync;
- you can only install signed apps;
- you have to contain an agent completely. Otea can stop an agent that misuses its commands but not a process running as you, so use a sandbox or another account ([what Otea stops and what it cannot](docs/working-with-agents.md#what-otea-stops-and-what-it-cannot)).

## What leaves your computer

Boards, history and evidence stay on your computer, in `~/.otea` by default. There is no account and no cloud, and Otea sends no telemetry. It does check for updates (the desktop app when it starts and every four hours, the `otea` command at most once a day, which `OTEA_NO_UPDATE_CHECK=1` turns off), Tailscale and phone notifications use the network only if you turn them on, and your agents keep talking to their own model providers. [Security and data](docs/security.md#what-leaves-the-machine) lists every call.

## Docs

The [website](https://otea.lartweib.com/en/docs/) has them all, and they are the files in [`docs/`](docs/).

- [Getting started](docs/getting-started.md): the full install, the commands, what Otea writes in your repo, upgrading and removing.
- [Working with agents](docs/working-with-agents.md): the assistant, the workers, what your agent must allow and what Otea stops.
- [The desk](docs/desk.md) and [phone](docs/phone.md): the web UI, several projects, Tailscale and notifications.
- [MCP](docs/mcp.md): working from an MCP client.
- [Projects](docs/projects.md), [boards](docs/boards.md) and [security and data](docs/security.md).

## Status and help

Early and changing fast, but usable. The [changelog](https://github.com/otea-dev/otea/blob/main/CHANGELOG.md) says what each release changed. Questions and bugs go to [GitHub Issues](https://github.com/otea-dev/otea/issues); report a security problem privately, as [SECURITY.md](SECURITY.md) says.

## License

Otea is free software under the [GNU Affero General Public License v3.0](LICENSE). Running it on your own team's computers for your own work asks nothing of you. If you distribute a modified version, or let people use it over a network, you publish its source under the same license ([using it inside a company](SECURITY.md#using-otea-inside-a-company-the-agpl)).

If the AGPL does not fit your use, for example embedding Otea in a closed product, a commercial license is available: open an issue or contact Federico Daniel Ara ([@Lartweib](https://github.com/Lartweib)). "Otea" and its logo identify this project, so a fork needs another name. Contributions are accepted under the [Contributor License Agreement](https://github.com/otea-dev/otea/blob/main/CLA.md); see [CONTRIBUTING.md](https://github.com/otea-dev/otea/blob/main/CONTRIBUTING.md).
