# Worker handoff: M4 (feat/review-m4), merge of M3

Delete this file before the milestone lands.

## State

- `origin/feat/review-m3` (0477419c5) is merged into `feat/review-m4`; every conflict is resolved and
  committed (EvidenceViewer.tsx, ItemSheet.tsx, approve-short.test.tsx, caution.ts). Nothing pushed.
- The last pushed commit is 4853b3db2 (PR #823, draft).

## Done in the merge

- The page is M3's; the desk reader is the new review. `ask` is the step's requirements only,
  `confirm(handoff)`, `extra`, `targets`, `to`, `asReason`, blocked, `onSeen`; `markSeen` by showing
  only on the phone.
- The bar's «N de M sin ver» is the hand-in's (`views/detail/use-unseen.ts`), with the local opened
  count only where the hand-in cannot be read.
- The page's own moves carry the hand-off: `item.handIn` (showItem) and `showsHandIn` (api.ts).
- Freed files say «freed» in the review and are never fetched or called «ok».
- A Width Lens report's files are no longer counted by the hand-in (they stayed unseen for good).
- A question with files and nothing handed in names no round and claims nothing seen.
- Notes typed and not saved are saved as notes of the round before an approval
  (`letThrough(to, wrote)` in caution.ts lets that press through although the item was updated).

## Checks

- Before the last small edit (noRound header + words): typecheck clean, lint exit 0, detail and
  component suites 1182/1182. A full `ui src/server src/app` run had 4 failures, all fixed since.
- After the last edit: `ui/src/components/review` 80/80 only. Typecheck and lint NOT re-run.
- `npm run build:ui`, `npm run build`: ok (before the freed/noRound/approve edits; rebuild).
- item-bar-check: ok. review-e2e: ok, 8 runs in a row.
- guide-check: 1 failure, `start 2560x1440 dark: its frames last 711 ms` (limit 700), while another
  browser ran. Re-run alone before judging it.
- edge-check: NOT run.

## The e2e timeout after a send-back

Not reproduced, so not explained and not fixed. 30 and 60 immediate reopenings after a send-back all
showed «Revisar la entrega» in about 0.5 s; on a browser throttled 8x the page took 13 to 30 s to show
it (slow, not lost). One timeout appeared at the script's own unthrottled reopening, right after 24
throttled ones. Next: in `desk()` of `scripts/toast-check/review-e2e.mjs`, when the wait fails, print
`page.url()`, the body text and the `/api/` requests and responses, then loop the script until it
fails; that tells a lost click (no `#/i/<id>` in the URL) from a slow or missing item view.

## Left, in order

1. `npm run typecheck`, `npm run lint`, `npm run build:ui`, `npm run build`.
2. `npx vitest run ui src/server src/app --maxWorkers=2`.
3. review-e2e, guide-check (alone, `--shots` to a scratch folder), edge-check, item-bar-check.
4. The e2e timeout above.
5. Fresh pictures of the item page and the review over a served desk, light and dark, 1366 and 1920,
   into `.local/backlog/V1/m4`, and look at them. Also look there at a closed item and the Responsive
   card (not checked over a real desk).
6. AGENTS.md: add to the review's invariant row the page's moves carrying the hand-in, freed files and
   typed notes on approval.
7. Push, report with the head commit.
