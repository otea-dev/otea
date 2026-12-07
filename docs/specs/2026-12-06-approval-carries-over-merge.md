# Delta spec: an approval carries over a merge of main that Otea checked

> **Status: deferred to 0.9. Not in 0.8.** The implementation (commits 9465b7a0 to 3eff676a, kept in
> the local branch `wip/approval-carry` of the repository's owner at the time) was taken out of 0.8
> before release. A merge of main into approved work goes to the person's review again, with the
> `mergeRoundIn` words (`src/core/board/merge-round.ts`), as before. Migrations 65 and 66
> (`check_command`, `check_timeout_ms`, `check_changes`) stay in `src/store/migrations.ts`, inert,
> because databases that ran a release candidate hold them and a database refuses a build that
> knows fewer migrations than it ran. Nothing reads or writes them.

## 0. Why it was deferred: what two reviews of the implementation found
The two reviews' findings, as reported when the decision was taken (the reviews' own texts are not
in the repository):
- **It can carry an approval the person withdrew.** The carry decides from the item's events that
  an approval still stands. A send-back, a note, a comment or a rewrite of the request by the person
  must each stop it (aa24833b made it only the agent's own return from the land step with nothing of
  the person's since, `approvedReturn`), but a review still found a path where a withdrawn approval
  was carried, so every way a person can withdraw or change an approval has to be known by that one
  rule, now and in every later feature.
- **It can leave landings stuck.** The push gate held a landing to the tree Otea had checked
  (`landingPinOf`) once main moved past it, and held an approved item that never came back to merge
  the same way when the project had a check command. A landing held to a tree that main had moved
  past, or waiting on a check that did not finish (no desk server alive, a restart), left the item
  with nothing but the person approving again.
- **The second review found more, each to be closed by design in 0.9** (written down so 0.9 can
  start from them, not to be fixed on the wip branch):
  - A request rewritten by the assistant after the approval still carried: only the person's
    (`human`) events counted as withdrawing it, so the rule must read every actor's change of the
    request, not only the person's.
  - The checked-tree rule guarded only the pre-push hook push. A merge through a pull request
    (`mergeRefusal`), a recorded squash, and the landing with no remote (`landOnBase`) did not hold
    the landing to the tree Otea checked.
  - Two approved items in one push went unchecked, or could never pass: the check ran for one
    combination and the push carried two.
  - A held landing was invisible and unbounded: nothing told the person or the agent that it was
    held, why, or until when, and nothing ended it.
  - Queued checks read «could not finish» after 30 s, counting the time in the queue as time of the
    check.
  - Windows cleanup errors (a locked file in the temporary copy) could discard a check that had
    passed.
  - By default no check command was set (it is the person's, set only in Settings), so nothing
    carried until the person set one: the feature did nothing out of the box.
- Both come from one cause: the carry makes an approval of one commit cover another, so the carry
  rule, the landing gate and every path that can withdraw an approval must agree. 0.9 should start
  from a smaller model: the approval names a tree, and what lands is exactly that tree or a clean
  merge, squash or rebase of it (see `src/app/gates.ts`), with no separate «carried» state.
- The setting of the check command, the check run in a copy outside the project, and the desk
  server's background checker were a large surface that could not be exercised end to end before 0.8.
- **Known limits of the push gate that 0.9 starts from** (found while closing the unapproved-landing
  holes of 0.8; written down, not fixed):
  - An agent can reach a review with no tip recorded: `otea move <id> <step>__review`, or a handoff
    made outside the repo. With no approved commit the gate has nothing to hold a landing to, and a
    commit recorded on the item stands on the agent's word (`recordedRefusal` compares only items
    whose handoff recorded a tip). A move into a review should record the tip, or be refused.
  - In a project with two repos, a board with no repo field matches an item's branch in whichever
    repo the push is made (`baseCheck`, `recordsOf`), so a branch of the same name in the other repo
    is taken for it.

## 1. Goal
When the person has approved an item and main moves before it lands, Otea merges main in and checks the combined result itself. If the merge changes nothing in what the person approved and the project's checks pass on the combined result, the approval stands, and Otea lands it, saying what it checked. If another agent's work changed what was approved, or the combination breaks a check, Otea does not land it. It keeps the item in review and tells the person exactly why: the files, the commit from the other item, and the failing output.

Evidence: comparative study cmp-rc21. There were 3–14 re-approvals per session, many with `merge.files=[]`. t01's board session had 14 re-approvals for 12 approvals. Persona t10 named this as its uninstall reason, and it was the only P2 the judge confirmed (3 personas).

## 2. Non-goals
- No carrying over when the person's approval was of a plan, not a delivered change.
- No semantic analysis beyond the project's own checks. Otea does not judge code.
- No change to how first approvals work.

## 3. Constraints (locked)
- **Otea checks, never the agent's word.** The same rule as the `mergeRoundIn` invariant applies: «only the merge changed» is said only of a round Otea checked.
- **«No variation» means two conditions hold together:**
  - The item's own change is identical before and after the merge. Compare the diff of approved-commit vs its base with the diff of the new tip vs new main, by patch-id or equivalent. A conflict resolution that touched the item's lines is a variation.
  - The project's check command passes on the merged tree, in an isolated worktree. It never runs in the person's checkout.
- **Carry and land:** the approval carries and the item lands. Every event Otea writes for this is signed `otea` (invariant: no `kind: 'human'` on Otea's acts). The history says what Otea checked: the commit pair, the check command, the result and how long it took.
- **Warn on any failure:** a variation, a failing check, a check that times out, or no check command configured all mean Otea warns. The item stays in review with the cause and the evidence: the files that changed, the other item and commit that brought them, and the tail of the check output. It is counted by the one waiting rule (`src/core/waiting.ts`) like any review.
- **Every surface tells the same story:** the desk, the phone, `otea pending`, `otea show` and Te toca read one fact. Add it to `docs/internal/shown-facts.md`. A new invariant row in AGENTS.md gets a guard test.
- **Real git in tests:** use a bare remote with two items, the way `src/cli/merge-unchecked.test.ts` does.

## 4. Context
`src/app/branch-files.ts` (`mergeRoundAt` ~185), `src/core/board/merge-round.ts` (`mergeRoundIn`), `src/app/approval-wait.ts`, `src/app/gates.ts`, `src/app/tips.ts` (`approvedTipOf`), `src/core/board/bounce-cause.ts`, `ui/src/views/detail/BoardSections.tsx` (~430), `ui/src/views/toca/blocks.tsx` (~173), `src/cli/merge-unchecked.test.ts`, `src/app/merge-round.test.ts`, AGENTS.md invariants, `docs/internal/shown-facts.md`.

## 5. Milestones
- **M1: the check.**
  - A pure-ish function `checkMergeRound(item) → {carried: true, evidence} | {carried: false, cause, evidence}`. It covers the patch equivalence and runs the check command in a temp worktree, with a timeout.
  - The project check command comes from project config. Find where Otea keeps project settings and add `check` there, with a CLI/desk way to set it.
  - Tests use real git and cover: an empty merge that passes; an empty merge whose check fails; a merge that changed the item's lines; a conflict that was resolved; no check configured; a check that times out.
- **M2: carry and land.** When M1 says carried, Otea keeps the approval, lands through the normal gate, and writes events signed `otea` with the evidence. Guard test, plus an invariant row.
- **M3: warn.** When M1 says not carried, the item stays in review with the cause and evidence on every surface, en and es. Guard test in `ui/src/shown-facts.test.tsx` and `src/app/shown-facts.test.ts`.
- **M4: end to end.** A smoke flow in `D:\otea-explore\kit\smoke`: two items, the second approved, the first lands. Both outcomes are exercised: carried and warned.

## 6. End-to-end check
`npm run check` is green. The new smoke flow passes on the packed rc and fails when M2 is reverted.

## 7. Open decisions (default taken)
- **No check command configured:** default is to warn (never carry). The desk offers to set one.
- **Check timeout:** default 10 min, configurable.
- **Where the check runs:** default is a temp worktree under the project's `.otea/tmp`, removed after the check.
