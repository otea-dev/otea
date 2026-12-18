# The cost of working through Otea

## Goal

A task done through Otea costs little more than the same task asked of an agent directly, with the same
or better result. The person keeps what Otea is for (nothing lands unseen, proof, a record, reviewing from
the phone or hours later) and a small plan can afford it.

Target: **at most 25 % over direct, as low as it goes**, measured on the same tasks; and no measured loss
of quality. A cut that lowers quality is undone, whatever it saves.

## Where it stands (2026-12-18, 14 runs on a copy of a real project, three small tasks, two reviews)

Unit: a thousand plain input tokens (cache read 0.1, cache write 1.25, output 5). Two runs a scenario.
Delays are worked out from the measured turns, not waited for.

| Scenario | answers at once | 10 min | 1 h | 4 h |
|---|---|---|---|---|
| Direct, an agent per task | 209 | 270 | 270 | 270 |
| Otea today, one agent for all | 380 | 508 | 787 | 1764 |
| Otea, an agent per task | 361 | 563 | 1005 | 2552 |
| Otea, an agent per task, no empty wakes | 361 | 563 | 563 | 563 |
| Otea, an agent per step | 648 | 648 | 648 | 648 |

The work itself costs about the same. The rest is procedure the agent does by hand, paying its whole context at
each turn: its copy of the repository 40, evidence and handing off about 60, waiting 29, learning what to
do 27, landing 17, starting 14 more than direct.

## Non-goals

- Cheaper by asking for less: the proof a board requires, the person's approval and what protects the
  base stay as they are.
- Savings that work in one harness only. What Otea does by itself works in all of them.
- Showing the person what each item cost. It comes after, from OpenTelemetry, which several harnesses speak.

## Constraints (decided by the owner)

- One agent has a task for its whole cycle; another task gets another agent, so its model can fit the task.
- Generic: no branch of the code asks which harness it is.
- The person's page of an item shows at least what it shows today.

## Quality: what must not get worse

Each measurement reports, beside the cost, and a milestone passes only with all of them:

- the hidden checks of each task (no agent sees them), and the project's own tests and types;
- rounds until approval, and the send-back addressed in one round;
- every part the board requires present, and made from the commit handed off;
- a task with something undecided: the agent asks instead of guessing;
- a bug: a test that fails before the fix.

## Fairness: the same conditions in every arm

- The same copy of the project at the same commit, with its dependencies there; the same model, effort,
  tools and settings; each run in a folder and an Otea home of its own.
- The same words for the task and for how it is checked, and the same send-back, word for word. The person
  answers at the same moments: after the work is handed in, and after the same delay.
- The direct arm is asked for the same result: tests, types, and a short account of what was done.
- The same hidden checks, run the same way, outside the agent's reach. A run that fails them is counted
  as a failure, never left out of the table, and its cost is shown apart.
- At least three runs an arm, interleaved (direct, Otea, direct...), never one arm's runs in a row. The
  table gives the median and the range; a difference smaller than the range is said to be none.
- Every delay is worked out from the measured turns, the same way for both arms, and one real wait past
  the cache's life checks that the working-out is right.
- Changing one thing at a time: a milestone is compared with the one before and with direct, all run again
  that day, never with an old number.

What the first measurement lacked: two runs an arm, small tasks only, no real long wait, and arms that did
not all run under the same person's timing. Its numbers say where to look, not how much was saved.

## Milestones

One session each. Each ends with the bench and its table in the pull request.

**M0. The bench, in the repository** (`scripts/cost/`, from `.local/tokens/`).
The same scripted person, the direct and the Otea arm, five tasks: the three of today, a bug, and one with
something undecided; plus one larger task, several files. Criterion: two runs of one arm differ by less
than 15 %, and the report gives cost by kind of turn and the quality list. It never touches the person's
Otea home, and runs only when asked for (it spends real tokens).

**M1. No paid waiting.**
- `otea wait --item <id>`: wakes when that item is sent back, answered, approved or closed. Today nobody
  tells the agent that its item was approved on a board with no land step.
- A worker's text is for one task, to Done. When its wait runs out it releases and ends; the assistant's
  wait starts another when the person answers, with the model it picks for the task.
Criterion: the cost at 4 h is at most that at 10 min plus one start. Files: `src/cli/commands.ts` (wait),
`src/app/wake-*.ts`, `src/core/agent-prompts.ts`.

**M2. Handing off in one command.**
`otea handoff <id> --check "<command>" --note "<note>"`: Otea runs the checks in the item's worktree, keeps
each output with its command and exit code, takes the diff against the base and hands off. A check that
fails hands nothing off and prints its failing lines only. Better proof than today: Otea ran it, on the
commit handed off. Criterion: evidence and handing off at most 2 turns a round.
Files: `src/app/evidence.ts`, `src/app/next.ts`, `src/cli/commands.ts`.

**M3. The worktree made by Otea.**
Claiming a step that works on a branch makes `.otea/worktrees/<id>` from the base and prints its path.
`node_modules` is linked when the lockfile is the base's; Otea made the link, so Otea takes it out.
Criterion: no turn spent on the copy; a link never lets an install or a removal touch the person's folder.

**M4. Landing in one command.**
`otea land <id>`: merges the base in if it moved, runs the gate, lands as the repository allows, writes the
commit and closes. A conflict goes back to its step as today. Criterion: one turn, the gate's tests pass.

**M5. Less to read.**
What `next` prints, cut to what the step needs once M2 to M4 took the procedure out of the instructions.
The assistant offers the one-step board for small things, and says when asking directly is better.
Criterion: at most 1,500 tokens over a direct start.

**M6. The rule.**
The bench runs before a minor release and its table goes in the release pull request. Over 25 %, or worse
on any line of quality, the release waits for the owner's word.

## End-to-end check

`node scripts/cost/bench.mjs --arms direct,otea --runs 2` prints: Otea at most 25 % over direct with the
person answering after 10 min and after 4 h, and every line of quality equal or better.

## Open decisions

- Boards people already have keep their instructions: M2 to M4 must work beside the old text. Default: the
  new commands also accept what the old steps ask for, and Otea proposes the board's change to the person.
- Linking other dependency folders (`.venv`, `vendor`). Default: only `node_modules` until one is asked for.
- A larger task may show a smaller share of procedure. Not measured yet: M0 says.
