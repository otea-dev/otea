# Development

Requirements: Node.js 22.18 or later (Node 24 recommended, see `.nvmrc`).

```sh
npm install
npm run check   # lint, typecheck and tests
```

Tests never touch your real `~/.otea`: the test setup gives every test file a temporary `OTEA_HOME`, and code that falls back to the home folder throws inside tests, so a test must pass `OTEA_HOME` in the env it hands to Otea.

Working on the UI itself: keep `otea serve` running and start `npm run dev:ui` in the Otea checkout for hot reload (it proxies `/auth`, `/api` and each project's `/p/<id>/api` to port 4400).

## Token budget

What an agent reads back costs tokens on every call, so output size is tested like behavior. `src/cli/token-budget.test.ts` measures the CLI text, the CLI `--json` and the MCP result of `show`, `list`, `board` (the index and one board), `create`, `claim`, `handoff`, `attach` and `wait`, plus the MCP tool definitions, on a full bug-triage item, and fails when one grows past its budget. Tokens are estimated as characters / 4, not counted by a tokenizer. `--json` results are compact JSON, one line, no indentation; MCP results are the CLI text in the words of the tools (JSON only under `otea mcp --json`). A second test there runs one work cycle (next --claim, show, update, ask, reply, handoff, next) on the CLI and over MCP and holds each surface to a budget for the whole cycle, request and response. `OTEA_TOKEN_REPORT=sizes.json npx vitest run src/cli/token-budget.test.ts` writes the current sizes; raise a budget only on purpose.

## The Undo toast never covers what comes next

`npm run check:toast` taps every answer and move that raises «Respondiste… Deshacer» (an agent's question and the assistant's in Asistente, a question on a note, the item, Triage, the assistant's panel) at six sizes (desk 1366x768 and 1280x900, each also at 150% zoom, phone 390x844 and 360x640), then measures the toast's box against the last message of the thread, the open question cards, the composer and Enviar, and Triage's Aprobar and Devolver, once where the page stands and once scrolled to its foot. A control counts as covered only if a click would reach it under the toast, not just by rectangles. The toast has one place per layout (the middle of the top bar, centred on the mark, on the desk, under the top bar on the phone), so the check holds that place to the same list, and, at 1366x768 and 1280x900 at 100% and 150% zoom and at 1000 and 900 px, to never covering a pill of the top bar nor the assistant's panel, for a notice of one line, of three and opened whole: nothing of what the person needs next may lie under it, and on the phone the title of Triage and of the item, Hablar's two tabs and the step chips of the board the phone lands on stand clear of it. Two more cases check that the toast goes by itself after a click (about ten seconds, the time of a notice with Deshacer) and after a keyboard tap. It exits with 1 when any of those is covered, and writes a screenshot of every case and `toast-check.json` to the folder given with `--out`. `--break foot|composer|triage|sheet|title|pills` takes one of the layout's guarantees away to see its guard fail, and exits 3 when the guard it names did not light (a check that cannot fail checks nothing): `foot` and `composer` put the toast at the foot over Hablar's composer, `triage` over Triage's Aprobar and Devolver (run it at `--size 911x512`, where the card is tall enough), `sheet` over the item sheet's buttons, `title` takes away the room a phone page makes under its title, `pills` puts it over a pill of the top bar. Where the toast stands under the bar (a window too narrow for it between the mark and the pills: 1366 at 150% zoom, 900 px) it can lie over the item sheet's header buttons, which the check lists as `o` and does not hold (the one place the desk cannot keep clear). A selector that finds nothing after the tap fails the case, and an error raised as the product raises one must still stand after 22 s and go on Escape.

The page it taps is `scripts/toast-check`: the desk's real shell and CSS over fixture data and a fetch stub (no `otea serve`, no project), served by its own Vite on a free port that the script stops by its process id. It needs Playwright's Chromium (`npx playwright-core install chromium`). A full run takes about fifteen minutes; `--only` (case names, e.g. `hablar,triage`) and `--size` narrow it. Other controls it finds under the toast (a rail entry, a list row, the top bar's project name) are listed as `o`, for the eye: they do not fail the check.

## The pictures of the docs

Every picture of the README and the docs is made from the real desk by one command, so a release with visible changes renews them all:

```sh
npm run docs:images                  # the stills and the GIFs, light and dark (about fifteen minutes)
npm run docs:images -- --only shots  # only desk-*.png and phone-review-*.png
npm run docs:images -- --only gifs   # only the demo-*.gif
```

Run it for each release with visible changes, look at what `git diff --stat docs/images` says changed, and commit the pictures. It builds the UI first and needs Playwright's Chromium (`npx playwright-core install chromium`) and `ffmpeg` on the PATH; it runs at a lower priority, one scene at a time, and checks each file against the size and the weight the docs expect (`scripts/docs-images.mjs` lists them). The stills (`desk-talk`, `desk-your-turn`, `desk-review` at 1280 px wide and `phone-review` at 390x844 with twice the pixels, in `docs/images/`) come from `site/scripts/capture-docs-shots.mjs`, over one demo project, tienda-web: the assistant's page with its topics, Your turn with a stuck change, two questions, a review, a bug to triage and a change on the way, the change under review and the same change on a phone. The logos are drawings, not captures. The site's own scenes are another thing (`site/README.md`).

Every scene runs in a throwaway folder under the system temp dir (its own `OTEA_HOME` and a fictional English project, made on a computer that speaks English, never yours) on a server the scene starts over that home (`site/scripts/throwaway-desk.mjs`: the one `otea serve` starts, without its sign-in link, which Otea does not give to a process that runs under an agent) and stops by its process id when it is done. The agents' side is real `otea` commands, each as its own session; the person's side is a real browser page. The made-up agent of the stuck change stays quiet on purpose, so the Your turn still waits several minutes: an item is stuck only once its holder has gone silent. No picture carries anything personal: before each one the page's words, tooltips, labels and links are read for the person's name, e-mail, folders and computer (`scripts/demo/private.mjs`), and the run stops if one is there. The desk's note that there is a phone is put away in the scenes, so the pictures show the queue.

`npm run demo:gifs` makes only the GIFs: `docs/images/demo-*-light.gif` and `-dark.gif`, one pair for each scene (`agent-loop`, `phone-answer` and `matrix`).

### The GIFs

A GIF is a few settled states of the desk, not a screen recording: each state is a screenshot taken once the page is still, cropped to the part where the change happens (the item's page, the phone, the Matrix) and laid out about 700 px wide with a caption saying the advantage, then held about a second so it can be read. The states are joined by hard cuts, never cross-faded, so no frame holds two states at once. `--only loop,question,matrix` picks scenes, `--scheme light|dark` one theme and `--out <dir>` another output folder. Scenes live in `scripts/demo/flows.mjs`, the screenshots, the composer and the encoder in `scripts/demo/capture.mjs`; each GIF stays under 3 MB (the script stops if one does not).

## The Spanish docs

The public site is Spanish first. `docs/<page>.es.md` is the Spanish text of `docs/<page>.md`: the site builds its Spanish page from it, and a page with no twin (this one) is shown in English and marked «en inglés» wherever it is listed. A twin keeps the English page's headings per level, code blocks (comments aside), tables, images and links, and links to other docs as `boards.md#heading` (the site links the same language, so the anchor must be the twin's own heading). Its first line is a comment with the fingerprint of the English text it follows. `npm --prefix site run docs:es` lists the twins that fell behind, with the headings that changed; after updating one, `npm --prefix site run docs:es -- --stamp <page>` writes the fingerprint again (`--stamp-all` for every twin that is behind). A twin whose fingerprint is current claims to follow its English page, so CI fails it if it lost structure or has a link of its own to a missing anchor. A twin that is behind (the English changed after it) is never a reason to block a pull request: what it lacks, structure and anchors included, is part of being behind and only warns on a pull request that changed the English page; the release pull request fails it (`--strict`).
