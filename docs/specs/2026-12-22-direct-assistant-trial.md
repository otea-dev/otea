# The assistant held by Otea: a trial

A throwaway trial on branch `proto/direct-assistant`. Nothing in `src/` changed. The code is in
`scripts/direct/`; it uses the late-day bench of branch `feat/cost-bench` (the fixture, the messages and
the rules of what is right), which is a local branch and is not on the remote.

**Question.** If Otea held the assistant's session through the harness's own machine protocol (as Orca
does), how much faster and cheaper would the assistant be, and what would it break?

**In short.** Fewer turns and fewer units: shown, on three messages. Faster: **not shown**. The machine
was so loaded that running a command took most of every slow answer, and the ranges overlap.

## What ran

- **T, today:** the session runs `otea wait --assistant` and answers with `otea say`.
- **D1:** one Claude Code session held over stream-json. Each message is a turn that holds what the wait
  returns for it, without the lines that name `say` and `wait`. The assistant's words are the answer; the
  script records them with the product's own `say` code.
- **D2:** a fresh held session for each message, started with a brief read from Otea.
- **A1:** D1 through `@agentclientprotocol/claude-agent-acp` 0.119.0, given the installed Claude Code.

Claude Code 2.1.354, `claude-sonnet-5-5`, effort medium, Windows 11, an isolated Otea home per arm.
**693 of the 700 units** were spent (a unit is a thousand plain input tokens; cache read 0.1, write 1.25
or 2, output 5): 37 on protocol probes, 415 on two passes ended early and thrown away, 241 on the numbers
below. The first pass was ended because the fixture's leases had run out and today's assistant started a
worker; the second because the turns still carried Otea's «Answer with: otea say …» and the held sessions
obeyed that line over their own rules.

## Numbers

Median (range). Arms took turns message by message. «First word» is from the message to the first words
the person could see: for T the message appearing in Otea, for the others the first streamed text.

| Arm | n | First word (s) | Model turns | Units a message | Right by the rules | Session start (units) |
|---|---|---|---|---|---|---|
| T today | 3 | 37.2 (19.4 to 71.7) | 5 (4 to 5) | 24.2 (22.4 to 29.6) | 2 of 3 | 63 cold, 9 resumed |
| D1 held all day | 3 | 16.5 (7.5 to 109.6) | 1 (1 to 2) | 8.6 (6.2 to 12.5) | 2 of 3 | 30 cold, 13 cached |
| D2 fresh each time | 2 | 117.6, 121.4 | 2, 3 | 15.1, 24.2 | 1 of 2 | none |
| A1 held, via ACP | 2 | 11.3, 189.6 (whole 12.7, 420.9) | 1, 6 | 8.5, 41.1 | 1 of 2 | 13 cached |

Where the time of each first word went (seconds, one column per message: waits, decided, that-one):

| Arm | Running commands | The script's own Otea calls | The rest (model and harness) |
|---|---|---|---|
| T | 17.4, 23.3, 50.3 | none | 2.1, 13.8, 21.4 |
| D1 | 92.2, 0, 0 | 10.8, 12.7, 6.9 | 6.6, 3.8, 0.6 |
| D2 | –, 97.9, 102.1 | –, 12.2, 10.3 | –, 11.3, 5.3 |
| A1 | –, 0, 175.7 | –, 6.6, 6.8 | –, 4.7, 7.1 |

- **Seconds are dominated by the machine.** The processor was at 70 to 100 % with other work: `bash -c true`
  took 3 to 37 s and one `otea show` about 100 s. Read the seconds as «how many commands did it run».
- **The one promising number, n = 2:** when the held session ran no command, the words started 0.6 and 3.8 s
  after the turn reached it. The script then added 7 to 13 s of its own Otea commands, which a product would
  do in its own process (that it would take milliseconds is an estimate, not measured). The bench measured
  1.6 s for a plain chat and 11.5 s for today's assistant on a quiet machine (and 23.4 units, 5 turns: T
  here agrees).
- **Units and turns are the solid result:** D1 costs about a third of T, with no overlap, because a
  message is one turn and not the four or five of wake, read, work, say and wait. D2 is not shown to be
  cheaper than T: it writes its context again for every message and goes and reads.
- **T's «waits»** comes from the second (ended) pass, so it was not alternated with the others.
- **Right:** every «that-one» failed in every arm on the person's morning preference (the id and one word
  first). The facts in every answer were true.
- **A1 against D1:** one clean pair («decided»): same turns, same units (8.5 and 8.6), seconds within noise
  (4.7 and 3.8 s inside the session). On the other, A1 found an item stuck and started a worker, as its
  rules say: not a comparison.
- **Cold start of a fresh session:** the harness's `init` came 0.9 to 3.5 s after the process started, on
  the loaded machine. It prints nothing before the first message, but a process started ahead answered
  with `init` 34 ms after it. The adapter took 1.2 to 2.3 s to initialize and 0.3 to 0.7 s for a session
  (9 s once).
- **Not measured:** no request (nothing that makes an item), no second message while one is being
  answered, no casual or contradicting message. The budget ran out. Nothing here says what a request costs.

## What the two protocols do (haiku probes)

| | stream-json (2.1.354) | ACP adapter (0.119.0; 0.95.0) |
|---|---|---|
| Streamed text | yes | yes; 0.119.0 also sends the narration between tool calls as reply text |
| Permission | `can_use_tool` request; «no» is obeyed | `session/request_permission`; «no» and «yes» obeyed. **0.119.0 starts in Auto mode and asks nothing** until the client sets mode `default`; 0.95.0 asked |
| Cancel | `interrupt`, ended in 7 ms | `session/cancel`, `cancelled` in 8 to 18 ms |
| Holder goes while a permission waits | request aborted, tool not run, exit 0 in 1.3 s | not tried |
| Resume | after a kill mid-answer: context kept | after a clean close: context kept; after a kill: not tried |
| Two processes on one session | both answer, **no lock** | not tried |
| Turns and usage | per model call | per prompt only (all zeros once) and context used; call by call was read from Claude Code's transcript |

The adapter also sends the client the signed-in account's email, organisation, plan and quota
(`auth/status_update`). Otea would hold personal data it never held before.

## What would change in the product

Only the assistant, opt-in per project, and today's way kept: for every other harness, for workers and the
refiner, and as the fallback when the held session fails.

1. A holder in the server or the desktop app: starts the person's installed harness, keeps the session id,
   resumes it, ends its whole process tree.
2. A turn composer: the wait's content with no command lines; review ready, notes, escalations and stale
   work arrive as turns from the same judgement; a queue for what arrives while it is busy.
3. Words to the thread: streamed to the desk and the phone (new), saved as its `say`; kind and links
   inferred. Cards and topics need a structured way: in this trial **topics were lost**.
4. A permission card on the desk and the phone, or a fixed allowlist and no questions.

## What it breaks

1. **«Otea never launches an agent»** (README, product definition, getting started, working with agents).
2. **The bound-session proof.** For a held session it could be stronger (Otea knows the PID it started), but
   the rules that rest on commands run by «its own bound session» (what was told is settled, advice, cards,
   topics) need a path from inside the server. Not tried: the trial cleared the noted harness in its own
   databases. One of seven held answers after the clean-up still ran `otea say`: Otea would have to refuse
   it or take it as the answer.
3. **Liveness.** It is read from waits and commands. A held session with no wait read as `connected`; by the
   code, after the silence limit it would read offline and another session could take the role. «Held and
   alive» must count as listening. (Not waited out.)
4. **Permissions.** Someone must answer. An unanswered request blocks the turn. Today's rule is that agents
   never ask the person about tools. A headless session also loads the person's own settings, hooks and
   `CLAUDE.md` unless told not to (the trial told it not to).
5. **Closing and crashing.** Resume works. But background commands of a session outlive it: ending the
   trial's runs left `otea wait` processes behind, which had to be ended by PID.
6. **Two assistants.** Claude Code does not lock a session: Otea would need its own lock, and still refuse a
   second assistant opened by the person.

## What each harness needs

| | Protocol | Code (the trial's; a product's is an estimate) |
|---|---|---|
| Claude Code | stream-json: user messages in, events out, `control_request` for permissions and interrupt | 139 lines; product 400 to 700 |
| Codex | `codex app-server` JSON-RPC: `thread/start`, `thread/resume`, `turn/start`, `turn/interrupt`, `item/agentMessage/delta`, `item/…/requestApproval`, `thread/tokenUsage/updated` (schema generated from 0.172.0; not run) | not written; product like Claude's |
| Any ACP agent | `initialize`, `session/new`, `session/prompt`, `session/update`, `request_permission`, `cancel`, `resume` | 167 lines; product 300 to 500 |

The estimates are opinion. The shared part (turns, streaming to the desk, permission cards, lock, resume) is
likely larger than any connector.

## ACP with pinned adapters

**Which Claude Code runs.** By default the binary bundled with the SDK
(`@anthropic-ai/claude-agent-sdk-<platform>`). `CLAUDE_CODE_EXECUTABLE` points it at the installed one
(2.1.327 or newer for 0.119.0). Both answered on the login already there; Otea touches no credential. The
first start of the bundled binary passed 60 s once, the next one 0.5 s (cause not checked). Codex's adapter
runs a bundled `@openai/codex` (pinned by range, `^0.178.0`: an exact pin needs a lockfile) or `CODEX_PATH`.
Codex is not signed in on this machine: the adapter started and answered «Authentication required».

**Weight.** Both adapters without binaries: 78 MiB (measured, Windows; the Claude one was started that way
with the installed harness). With binaries: Windows x64 869 MiB (measured). Computed from npm's sizes:
macOS about 760 MiB, Linux about 800 MiB, more if the musl variant is installed too.

**Old against new.** 0.95.0 (2026-10-23) against today's installed harness: start, permission no and yes,
cancel and resume worked.

**Damage of updates, 2026-10-23 to 2026-12-22**, for a client that uses message, streamed text,
permissions, cancel and resume (from the changelogs):

| | Releases | Marked breaking | Behaviour changes that do touch those five |
|---|---|---|---|
| claude-agent-acp | 37 | 1 (0.103.0: library imports; no protocol effect) | Auto mode by default (0.101.0); follows the mode Claude Code reports (0.114.0); asks what Auto cannot check, steers a second message instead of interrupting (0.117.0); narration becomes reply text (0.119.0) |
| codex-acp | 18 | 0 (2.0.0, 2026-09-28, was) | permission profiles as modes (2.6.0); managed approvals (2.14.0); permissions kept on resume (2.16.0); cancel stops foreground commands (2.16.2) |
| ACP schema | 18 | 0 seen in v1 | v2 is in Preview since 2026-11-21 |

A v1 client keeps working with an agent that keeps serving v1, as the [v2 migration
guide](https://agentclientprotocol.com/protocol/v2/migration) asks and the Claude adapter does; against a
v2-only agent it gets an initialization error. v2 removes `session/set_mode` and changes what a
`session/prompt` response means. Pinning stops surprises, not the need to read each update.

## The three ways

| | Raw connector per harness | ACP, pinned adapters | Today |
|---|---|---|---|
| Otea writes | one connector per harness | one client; adapters carried | nothing new |
| What an update can break | the harness's protocol, when the person updates it | the adapter when Otea moves the pin, and still the installed harness | the text and the commands |
| Added weight | none | 78 MiB, or 0.8 GB with binaries | none |
| Model calls and usage | in the stream | only per prompt | the harness's own |
| Claude terms | unmodified binary, the person's sign-in | built on the Agent SDK, which has its own login rule | the person runs Claude Code |

## Terms (read 2026-12-22; not legal advice)

**Claude.** [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): «Anthropic does not
permit third-party developers to offer Claude.ai login into their own applications, or to route requests
through Free, Pro, Max, or Ultra plan credentials on behalf of their users.» Developers building products,
«including those using the Agent SDK, should use API key authentication». And: «Nor does it prevent an end
user from signing in to the unmodified Claude Code binary with their own Claude subscription, including
where a platform hosts Claude Code». The same page says that «preinstalling or running Claude Code in your
products or services» requires agreeing to the Commercial Terms.
[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview): «Unless previously approved,
Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products,
including agents built on the Claude Agent SDK.»
[Consumer terms](https://www.anthropic.com/legal/consumer-terms) forbid access «through automated or
non-human means, whether through a bot, script, or otherwise», except with an API key or where Anthropic
explicitly permits it. The Claude adapter has a flag, `--hide-claude-auth`, that refuses Free, Pro, Max and
Team logins: its authors built for integrations that must not bill them.

**It is not clear** whether a local app that starts the person's own Claude Code, on their own sign-in, is
«routing requests through plan credentials on their behalf» or the allowed case. The page does not name it.
By option (opinion): today is the least exposed; a raw connector with the installed, unmodified binary and
no login screen of Otea's has the best argument (it also still needs the Commercial Terms question
answered); the ACP or SDK route with a subscription sits closest to the sentence that forbids it. With an
API key all three are within the text. Ask Anthropic before shipping.

**Codex.** [App server](https://learn.chatgpt.com/docs/app-server): «Use it when you want a deep integration
inside your own product», and «App-server authentication has never been permitted for commercial or hosted
services.» It recommends that local and open-source apps move to Sign in with ChatGPT.
[Plan usage for open-source and local apps](https://developers.openai.com/siwc/token-sharing-open-source)
is documented; paid or hosted apps fill in an interest form. The
[Sign in with ChatGPT terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) say «Obtain express
consent before background use». [Authentication](https://learn.chatgpt.com/docs/auth): «Use API key
authentication for programmatic Codex CLI workflows». The
[Terms of use](https://openai.com/policies/terms-of-use/) forbid «Automatically or programmatically
extracting data or Output». Reading (opinion): Otea is open source (AGPL) and runs locally, which is the
case OpenAI documents as allowed, through Sign in with ChatGPT. Driving the person's existing `codex login`
reads as tolerated for local apps already built that way, not as an invitation for new ones.

## Opinion

The saving in units and turns is real and comes from having no wake to pay for. The seconds are promising
and unproven. Before building: run the eight messages, requests included, on a quiet machine, twice; and get
Anthropic's answer. Note that today's way can also lose turns (one command to answer and wait) without
breaking any rule of the product; that was not measured here.

## To run it again

```
# ../cost-bench is a checkout of feat/cost-bench
node ../cost-bench/scripts/cost/late-build.mjs . HEAD <root>/build-main
node scripts/direct/trial.mjs --root <root> --bench ../cost-bench/scripts/cost --fake --arms T,D1,D2,A1
node scripts/direct/trial.mjs --root <root> --bench ../cost-bench/scripts/cost --arms T,D1,D2 --budget <units>
node scripts/direct/probe.mjs --root <root> --bench ../cost-bench/scripts/cost --raw
```

The fake pass builds each arm's day once; the real passes start from those snapshots.
