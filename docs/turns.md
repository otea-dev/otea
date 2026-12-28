# Turns for heavy tasks

Several projects at work at once compete for the same computer. With turns on, a heavy task asks for room first, waits its turn and runs when there is room, and you see how much of each thing is in use. It is one switch and one queue for the whole computer, across all your projects, and it is off until you turn it on.

## Turning it on

On your computer, open **Settings**, find **Computer resources** and turn on **Turns for heavy tasks**. Only you turn it on or off, from the signed-in desk: no agent command or tool does, and a paired phone cannot.

From then on, `otea next` tells an agent that takes work to run its heavy tasks with [`otea run`](#otea-run), and the text of your assistant says the same about its own. Turning the switch off takes those words away, and whatever was waiting runs at once.

## The line in the menu

While turns are on, the menu has **Resources** just above Preferences: how many tasks are waiting, and a row of dots and a percentage for the CPU, the RAM and the GPU. Blue is what agents use and grey is everything else. Press it for the whole page. On a phone it is the **Computer resources** row in Panel.

## The page

- **The mode**: how much turns may take (below).
- **Use**: the processor, the memory and the graphics card, each with its percentage, how much of it is agents and how much everything else, and its last 10 minutes. The dashed line is as far as turns may go.
- **Working**: the tasks that hold a turn, each with its project, what it asked for and how long ago it started.
- **Waiting for room**: the tasks in the queue, in the order they asked, each with why it waits.

A value Otea cannot read says «no reading», never zero, and a moment nobody measured is a gap in the curve. Measuring is done by the desk's server, every 5 seconds: with no server running the queue still works, from the computer's totals. «Agents» means what runs under a turn or under an agent session Otea knows; anything else is «everything else». A program that begins and ends between two readings is in none of them: on Windows, those a turn starts are counted all the same (Otea puts the turn's programs in a Windows job, which limits nothing); elsewhere, or outside a turn, they are in «everything else».

## The two modes

| Mode | What turns leave free |
| --- | --- |
| **I am using the computer** (the one you start with) | a quarter of the processor cores and of the memory, and never less than one core and 2 GB; what you already use counts inside it |
| **Use everything** | one core and 2 GB (less on a very small computer) |

You change the mode on the page, on the computer or on a paired phone. Changing it stops no task that is running.

## What waits, and why

A task starts when what it asks for fits both what the running turns have not reserved and what is really free. The graphics card goes to one task at a time. A smaller task may pass a bigger one that does not fit; once one has waited 10 minutes, room is kept for it.

A size, or none, is an estimate, not a need of the command. When no turn is running, so that none will give room back, such a task starts with what is really free, never below small (1 core and 1 GB), and the page and `otea run` say the numbers it got. Numbers you give with `--cpu` and `--ram` are exact: the task waits until they are free.

The page says for each one which of these holds it back: the card, the processor, the memory, other programs (no turn is running, and only they can free it), the mode (it starts only if you choose **Use everything**), a task that asked before, or room kept for a task that has waited longer.

## Freeing a turn

A turn is given back when its task ends. If whoever asked for it is gone and its programs are still running, the page says so and offers **Free the turn**, on the computer or a paired phone: the programs keep running and Otea stops holding room for them. A turn whose owner is still there cannot be freed.

## `otea run`

```sh
otea run [--cpu <cores>] [--ram <GB>] [--gpu] [--size small|medium|large] [--label "<what>"] -- <command> [args...]
```

It is for what is heavy: a full test run, a build, end-to-end tests, a render, a model, anything that uses the video card. Quick commands need none. With turns on, it waits for room, runs the command below normal priority and gives the turn back when it ends. The command is run as it is, with no shell, in the same folder, with the same environment, input and output; for a line with `&&` or pipes, pass your shell: `-- bash -c "a && b"`.

| Option | What it asks for |
| --- | --- |
| `--size small` | 1 core and 1 GB |
| `--size medium` | 4 cores and 4 GB |
| `--size large` | half the computer |
| `--cpu <cores>`, `--ram <GB>` | exactly that |
| `--gpu` | the graphics card, one task at a time |
| `--label "<what>"` | the name the task has on the page (up to 80 characters) |
| `--as <name>` | the agent's name (or `OTEA_AGENT`): while the task waits or runs, what its session holds stays its own |

With no size or numbers it asks for 4 cores and 4 GB, and never more than a quarter of the computer. A size is fitted to what **I am using the computer** leaves. A request the computer can never give (more than all its cores but one, or all its memory but 2 GB) is refused at once, with the numbers (exit 2). Of the command, Otea keeps the program's name and your label, not its arguments.

**Waiting.** It says on stderr why it waits, and again when the reason changes. A wait can be long: an agent runs it in the background where its environment tells it that a command ended, else in the foreground. If the command is stopped while it waits, it leaves the queue and runs nothing; run the same command in the same folder again and within 3 minutes it takes back its place.

**Ending.** `otea run` exits with the command's own code (127: not found, 126: could not start). Stopped while it holds a turn, the command has 10 seconds to end by itself; after that it and all it started are ended. A command already inside a turn starts at once, with no second turn (`--gpu` there needs the outer one to have the card).

**PowerShell** takes the `--` out of what it gives `otea.ps1`, so the command starts at the first word that is not one of the options above:

```powershell
otea run --size large --label "All tests" npm test
```

**Checks Otea runs.** In a project where Otea runs the checks at a handoff, they take a turn too, and nothing is handed in while there is no room. The checks run while Otea lands what you approved take no turn: landing never waits.

## What it does not do

- It limits only what goes through `otea run`. It stops nobody: what did not ask for a turn runs as ever, and shows in the use.
- It does not manage services that stay up, such as Docker containers or a development server you leave running.
- The graphics card's use is read on Windows for any card, and on Linux only for NVIDIA cards, through `nvidia-smi`; a Mac shows «no reading». The one-task-at-a-time rule for the card holds either way.
- Measuring on Linux and macOS has not been tried on a real computer.

## With turns off

There is no queue, no meter and no measuring, nothing is added to what agents read, and `otea run` just runs the command. The on-screen guide may tell you once that the switch exists, when agents are at work in two projects or more.
