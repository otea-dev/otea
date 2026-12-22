# SPEC: Otea's content review and the item page

## 1. Goal

Reviewing what agents hand in is the best experience Otea offers, on the desk and on the phone, for every kind of
content: screenshots, code diffs, prose, diagrams, data, video and GIF, PDF. A person opens a task and finds at once
what was asked, what blocks it and the decision expected of them; the decision is always in sight. «Revisar la
entrega» opens one review of the whole hand-in: a checklist of everything delivered (changed / unchanged / seen / ok /
needs change), «next change» that walks only what changed since the last round, each kind shown at its best and
compared with its counterpart of the round before (an aligned picture difference, a word-level prose redline, a code
diff with only what is new, diagrams drawn, data by key, video frame by frame), notes anchored to the exact place,
and one send-back that carries them all. It is the reason to choose Otea over a terminal even when it costs a little more.

## 2. Non-goals

- Editing the content (Otea shows and annotates; the agent changes it).
- Running code, scripts or anything from a delivered file (diagrams are drawn by Otea's own parser).
- A cloud service for rendering; everything runs on the person's computer.
- Changing how agents hand in (the CLI/MCP commands stay; only what they attach gets facts and previews).

## 3. Constraints (decided by the owner, 2026-12-21; do not re-ask)

- The prototypes on `proto/review-viewer` (visor2) and `proto/item-page` (V2) are the design; their decision pages
  (`.local/backlog/V1/visor2/visor2.md`, `.local/backlog/V2/pagina-item.md`) were approved with every recommendation.
- **Aprobar is never disabled by what was not seen.** A press with parts unseen, or with parts marked «Hay que
  cambiarlo», or with notes not sent, says so beside the button («No revisaste 3 de 11 archivos»; «Marcaste 1 para
  cambiar y dejaste 2 notas») and a second press approves anyway, the pattern Otea already uses for a step's
  requirements. Real blocks (a blocking link, a refusal of the server) still disable it, with the reason.
- **The decision is always in sight** on the item page: a decision bar at the foot of the item's pane (desk, panel,
  phone) with Aprobar / Devolver, their state, «N de M sin ver», and a count that opens the review notices; the full
  notices stay in «Tu decisión».
- Page order: what blocks it (only while something does) → what was asked (short) → what was delivered (cards with
  small previews) → the decision → folded «Más información». In a question, a stuck item or an agent at work, the
  action goes first.
- Pairing across rounds is one reading for every surface (desk, phone, CLI), never by position; it replaces
  `namePairs`, `earlierRoundPair`, `imagePairs` and agrees with `fileMarks`.
- The aligned picture difference is the default; pixel-by-pixel one tap away. Code opens on «only what is new» from
  round 2. Unchanged files are folded and not asked about. A note whose place changed in the next round says
  «este lugar cambió» and is kept. The phone uses cards. The new review replaces today's reader when done.
- The review is left with a back arrow on the left naming the task («← CAM-3»), never a close cross; Esc does the
  same. The top right holds only the decision.
- Motion says where you come from and go back: the pressed card grows into the review and the review shrinks back
  into it (scroll kept, notes' mark shown); approving, sending back or discarding from the review closes toward the
  item and its route dot moves to show the consequence, then Undo. Reduced motion: a short crossfade. (Prototype:
  `.local/backlog/V1/visor2/movimiento/`; the owner wants it bolder and memorable: `movimiento2/`.)
  **Chosen (owner, 2026-12-21): «Cuerda»** from `.local/backlog/V1/visor2/movimiento3/vivo.html`: the card's outline
  becomes a string of springs on the lanes' own engine (`Cord`, the same curves), sweeping top to foot to uncover the
  review behind it, no leading thread; the dot rides the route with an undulating trail on approve and send back.
- Sending back from the review uses the notes left as the reason; no second ask.
- The item page's decision bar is the flush band at the pane's foot (variant B, composition b3: the short status
  centred above two equal-width buttons, Devolver left and Aprobar right) (`.local/backlog/V2/barra/b3/`).
- Every invariant in `AGENTS.md` keeps holding; what an invariant requires may move or fold, never vanish. The
  shown-facts, review-notices, rounds and decisions guard tests pass at every milestone.
- One send-back is atomic (all notes and the move, or nothing). The server stays permissive for agents and the CLI.
- Words in neutral Spanish (`ui/src/i18n/es.ts` lists what to avoid) and English; Otea's voice; nothing untrue.
- Light on the PC during work (one browser, `vitest --maxWorkers=2`); never the owner's `~/.otea` or port 4400.

## 4. Context

- Prototypes: `git log origin/main..proto/review-viewer` (`ui/src/components/review/`, `ui/src/components/viewer/`,
  `ui/src/styles/review.css`, `viewer.css`, wired in `ui/src/components/evidence/DeskReader.tsx` and
  `ui/src/views/detail/PhoneItem.tsx`); `git log origin/main..proto/item-page` (`ItemSheet`, `Delivery.tsx`,
  `item-v2` words, switch `OTEA_ITEM_V2`). Harness: `scripts/toast-check/` (`viewer.mjs`, `review-*.mjs`, scenes).
- Server: notes (`NoteAnchorInput`), evidence routes (`src/server/evidence.ts`), rounds (`fileMarks`,
  `distinctFiles` in `ui/src/views/detail/phone-review.ts`), `reviewNotices`.
- Gate: `npm run check`; targeted `npx vitest run <files> --maxWorkers=2`; `node scripts/toast-check/run.mjs`.

## 5. Milestones

Each milestone is one pull request, reviewed by a fresh `reviewer` (and `judge` for taste on M3, M4, M7), merged
only green. A milestone that touches what the person sees ships pictures desk/phone, light/dark, es.

- **M1 The hand-in on the server.** One pairing rule and a `GET /api/items/:id/hand-in?round=N` reading (kind,
  counterpart, changed by bytes, size of the change) with an invariants row and guard test; the typed note anchor
  (zone, lines, text, cell, path, time, node, item; with its round and quote; old fields still read) and how the
  agent reads it in `otea show`/`pending`; `review_marks` (seen / ok / fix, shared desk and phone); the atomic
  `POST /api/items/:id/send-back`. Check: CLI and desk say the same «2 de 11» and the same note place.
- **M2 Facts and previews at attach.** Image size, video duration/fps/poster, GIF frames, PDF pages, `preview?w=`
  in WebP, diff parsed and paged with `generated` from `.gitattributes`; Mermaid drawn by the product's parser.
  Check: fixtures of each kind give their facts and previews; a 100-file diff pages.
- **M3 The item page.** The new order and cards, the decision bar always in sight, the confirm-on-second-press
  Aprobar, blocking links on top; the switch and the old layout removed; `handed-first.test.tsx` rewritten; phone
  cards. Check: `edge-check.mjs`, the guard tests, pictures at 390/480/1366/1920.
- **M4 The review shell on the desk.** Rail, walk (`n`/`p`), verdicts, notes panel and composer, the Aprobar rule
  above, «ronda N lista» while open, keyboard map, a11y; opened from «Revisar la entrega». Pictures and diagrams in
  it: camera, compare modes, aligned difference, size groups, zone and node notes.
- **M5 Code, prose, data.** Syntax highlight (lazy, ten languages), split/unified, moved blocks, huge diffs paged;
  prose redline on a real Markdown tree; CSV/JSON of any size; stale notes. Check: a 100-file diff, a 50 000-row table.
- **M6 Video, GIF, PDF, and the phone.** Frame-true video and GIF, PDF pages with text redline; the phone's cards,
  gestures, safe areas, keyboard, offline notes in the queue. Today's reader removed.
- **M7 Weight and polish.** Memory and time budgets, reduced motion, a screen-reader pass, docs and twins, a guide
  moment for the review, whats-new text.

## 6. End-to-end check

`node scripts/toast-check/review-e2e.mjs` (made in M4, extended each milestone): in a served desk with a temporary
Otea home, an agent hands in a mixed round 2 (capture, diff, prose, diagram, CSV, GIF, PDF); the person opens the
task, sees the decision bar, opens the review, walks every change with `n`, marks one «Hay que cambiarlo» with a zone
note and one line note, presses Aprobar and is told what is unseen and flagged, then sends back; the agent's
`otea show` prints both notes with their places, and the phone shows the same «quedan» count.

## After this spec (owner, 2026-12-21)

The zone and note tools built in M4 are one annotation base that will also serve: an annotated screenshot when
attaching an image in the conversation (BACKLOG V6, first), live diagrams as a task's deliverable (V5), and diagrams the
assistant draws in the conversation (V6). Build M4's annotation as a reusable component, not tied to the review shell.

## 7. Open decisions (default taken)

- Mermaid beyond the strict parser: drawn on the person's computer by a headless render at hand-in, or shown as its
  source with a note. Default: the product's parser only, source shown for what it cannot draw (no headless browser).
- Syntax highlighter: a small lazy one for the ten common languages. Default: yes, chosen in M5 by size.
- Verdicts carried to the next round for files whose bytes did not change. Default: yes.
