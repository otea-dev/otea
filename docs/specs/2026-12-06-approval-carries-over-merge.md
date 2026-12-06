# Delta spec: an approval carries over a merge of main that Otea checked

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
