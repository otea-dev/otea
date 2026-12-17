# Design

The visual system of the Otea web UI, called **Editorial**. [`PRODUCT.md`](PRODUCT.md) says who it is for and how it should feel; this file says how it is built and why. The numbers live in the build contract (`SPEC.md` of the Otea next work) and, in code, in [`ui/src/styles/tokens.css`](ui/src/styles/tokens.css), [`ui/src/motion/`](ui/src/motion/), [`ui/src/lanes/`](ui/src/lanes/) and [`ui/src/kit/`](ui/src/kit/). Where this file and the code disagree, the code is right and this file is stale.

The bar is the owner's: *lindo, cuidado y detallista*. Simplifying must never make it poorer.

## The idea

Two vertical lanes run down every list: the **agents' lane** on the left (x 16.5), **your lane** on the right (x 40.5). Every item is a node on the lane of whoever has the turn. Where closed work starts, both lanes bend into one **trunk** (x 28.5) and run on together: done and discarded work rests on it, at the foot of the list. A parent's children hang from it on a thin **branch** with 7 px elbows. Whose turn it is can be read before any text, and the lanes carry light where something is alive.

## The look

**Ground.** A cool near-white (dark: a deep blue-grey), never pure white or black; every neutral carries a trace of hue 266. The main pane is a dotted ground: 22 px grid, a 0.9 px dot in `--dot`. Sheets (`--sheet`) sit on it a step lighter.

**Three faces**, all shipped in the bundle (Fontsource, no CDN; the app works offline):

| Face | Role | Where |
| --- | --- | --- |
| Newsreader (variable, opsz 6-72) | the voice | display titles (opsz 72), headlines (60), section heads (24), row titles (18), deks and notes in italic |
| Schibsted Grotesk (variable) | the interface | buttons, labels, the mark, meta lines |
| DM Mono | the machine | ids, ages, counts, states, commands |

**Colour means you.** `--you` (a saturated blue) belongs only to what is yours: your nodes, your lane, the one primary button, the light on your nodes. `--warn` is a stuck agent or a critical severity, never decoration. `--assistant` (a violet) is the project's assistant and nothing else: its living mark (below), its ring on its lane and its light. Agents are ink. Closed work is `--closed` grey. Text set in your colour uses `--you-ink`. Turn and state are never colour alone: the node's shape always says it too.

**Tokens** (`tokens.css`, light, `prefers-color-scheme: dark` unless the person chose light, and `data-theme="dark"`): `--ground --sheet --dot --well --hov --sel --ink --ink-2 --ink-3 --rule --rule-2 --lane --you --you-ink --you-wash --tint --on-you --warn --assistant --closed --fig --fig-line --shadow --scrim`, the agent-mark lightness and chroma `--mk-*`, the light's `--glow-*`, `--gl-a`, `--gl-ag`, `--lane-lit`, `--glow-lit`, and `--plus/--minus` for diffs. Not themed: the three families, `--ease` (hover and press only), the four curves `--o-settle --o-glide --o-drift --o-ink`, the steps `--t-hover 120 --t-fade 240 --t-small 360 --t-surface 440 --t-pane 600`, `--listw`, `--rail-w`, and the z-scale. `tokens-legacy.css` maps today's names onto these until nothing uses them.

**Type classes** (`base.css`): `.kicker` (caps 10.5, tracked), `.display` (serif 56), `.dek` (italic serif 18), `.id`, `.n` (mono counts that roll), `.margin-label`, `svg.ic` (16 px icons, stroke 1.35).

**Agent marks.** An agent is its lowercase initials on a small chip in one of five hues (150, 32, 318, 212, 75), picked by a stable hash of the name, the same everywhere; you are "tú" on your wash; nobody is a dash.

## The nodes

Seven looks (`lanes/looks.ts`), drawn exactly as the mock draws them, each on a 6 px knockout of the ground so the lane never runs through a node:

- **yours**: a filled blue disc.
- **working**: an ink ring with an orbit turning every 2.2 s (an agent holds a lease).
- **queued**: a quiet ring. **waiting**: the same, dashed (its children are open).
- **stuck**: a warn ring with a warn dot (the lease ran out, nobody released it).
- **done**: a grey disc with a check. **dropped**: a grey ring struck through.

## The lane light

The light lies **on top of** the lane, never under it (the SVG draws lines, then light, then branches, then effects). It is the Instrument's *litSegment*: a straight stretch of the lane carries current, brightest at the node, as a 4 px blurred stroke (blur 2.4, opacity `--glow-lit`) under a 1.5 px core.

- **Your nodes**: a 60 px blue stretch and a soft halo (r 13 blur 6 at .3, r 7.5 blur 2.5 at .5), breathing slowly (5.6 s), out of step node to node.
- **Working agents**: 30 px each way in `--lane-lit`, with a small halo.
- **Stuck agents**: 22 px each way in red, with a small halo.

Atasco lights only the stuck. The light rests (fades out, comes back where the rows land) while a list re-lays itself out. Under reduced motion it stays, still.

## Motion

Four curves, the same in CSS (`linear()` tokens) and JS (`motion/curves.ts`; a test keeps the strings equal): **settle** (critically damped, for things that land), **glide** (a little velocity, for things that slide in), **drift** (soft, for opacity), **ink** (the pen: an even stroke that lifts off softly, for lines). Nothing bounces.

Durations grow with distance on a square root (`Tt.travel`, `Tt.line`, `Tt.morph`); the handoff's travel is `clamp(480 + 28√d, 560, 1040)` ms.

The rules every gesture follows:

- **Lines lead**, surfaces follow 40-60 ms later, content resolves 70-90 ms after the surface, overlapped, never "then".
- **The first frame is the starting pose.** A gesture writes its first frame in the same task as the change, so nothing is ever painted at its destination first.
- **Every close is its open mirrored in space**: the same parts, durations and curves, the order reversed (`Choreo`, `mirrorDelays`).
- **Any gesture reverses from where it is** (a running part restarts from its computed value).
- **No global queue for gestures.** Only data writes are queued (`app/queue.ts`); opening, closing, switching views, folding and menus never wait.
- **Nothing blinks**: no layout change in one frame inside a gesture; a surface never shows empty; words that change swap in place (`Swap`), counts roll digit by digit (`Count`).
- **Reduced motion** (system, or the Movimiento preference): every recipe becomes a 160 ms crossfade in place; nothing travels, scales or blurs; lines appear drawn; perpetual motion rests.

**Lists draw in.** The first thing a person sees: the lanes draw top to bottom on ink, the light fades in behind, each row resolves as the pen reaches it. Leaving a view, its lanes undraw.

## The handoff

Every data change in a list is one gesture (`lanes/handoff.ts`): a row that changes lane or section is **carried**, the rows between **make room**, new rows **enter**, gone rows **leave**, a look that changes in place is **restyled**, and counts roll when the carried row is half-way. In Te toca closed work sinks into the trunk and work an agent hands you comes out of its lane.

A carried row always folds (**Plegar**): the row folds into a line of light at its node's height, the line is absorbed into the node, a small fibre-optic pulse (6 px bright core, tight glow, a 46 px trail in its live colour) travels along the lane changing colour (you blue, agents ink, stuck red, closed grey), and the destination row unfolds from a line that grows out of the node; the pulse blooms as it lands and the new look grows out of it. Fold 260 ms, travel as above, unfold 460 ms. The rooms start closing the slot the row left as the fold ends, and the unfold starts when the pulse lands (60 % of the travel, where settle has arrived), so the list never holds an empty slot waiting; the line of light is a thread (45 % at most), not a streak.
## Layout

A 60 px topbar (project pill and menu, the centred mark, the agents pill into Actividad) over the rail (244 px, folding to a 60 px strip) and the main pane. Views scroll inside the main pane. An open item sits **beside** the list: the list takes a third of the room (520-783 px, remembered per kind when dragged), the divider is 9 px, the sheet takes all the rest, and from a 1240 px sheet the detail becomes two columns. The phone (up to 720 px) is one column: the item is a page, the rail a sheet from below. On its side (a screen up to 500 px tall) the bottom bar stands on the left as a strip the height of the window and the page, its top bar too, stands to its right, so the thread and the first rows keep the whole height; the head of a page gives its day and its kicker away, and the title shrinks to a headline's size beside its dek. A focus ring is for the keys alone (`:root[data-input="pointer"]` draws none after a tap) and follows each control's own radius; a tooltip is set in sans.

**Notices** (toasts) have one place per layout and say only what is new. On the desk it is the middle of the topbar, where only the mark stands, and it is born from the mark: the letters «tea» tuck into the O (about 400 ms), the O slides to the centre and its ring opens into a capsule (about 780 ms) whose first border is the ring's; the words, the button and the cross come one after the other, so the whole entrance is a little over a second. Leaving is the same path back (the words fade, the capsule closes into the ring, the letters come out) and the mark ends exactly as it was, its dot and its turning read from the state at that moment. Where there is no mark to open (the phone, and the desk's narrow case) a small ring comes down from the bar and opens the same way, and the mark stays. The capsule is as wide as its words (one line when it fits), centred on the mark and never wider than the room both sides of it leave between the two pills (and the assistant's panel, when open), at most 640 px, and never reaches a pill; it is rounded like the bar's pills, and an error wears the warn colour on its border. Where that room is under 320 px (a narrow window, zoom, a long agents pill) it stands just under the bar, centred, as on the phone; two lines or the text opened whole grow the capsule in height, with motion. A move that takes the person to another page is told only once that page stands (on the phone: up to 100 ms for the route to change and, if it does, until the page that goes has gone, at most 1.2 s), so the ring is born once, in the place the capsule will stand; a place that changes after it is open (a page, the keyboard, a turn, the assistant's panel) is gone to with a short motion, never jumped to. A new message changes the capsule's width and height smoothly and the words change inside it, without closing; with less motion (the system's or the app's own) every part is a short crossfade, with no ring and no travel. The mark's held-away state is set and cleared by timers, never by an animation's end, so a cancelled or an interrupted animation never leaves the mark lost or a ring behind (`toast-stage.ts`), and the mark is a working link whenever it is seen. A notice nobody asked for (an agent's question, an offer, an update, what the queue sent) never takes the place of an undo or a failure that stands: it waits, and is dropped if it is no longer true or is older than half a minute; the person's own new move shows at once, and a failure it covers comes back after it. A failure about a page goes when the person leaves it, one about the connection when it returns. A person's own move says one short line after the item's id («TAR-2 aprobado · pasa a Hecho»), never the title, which a screen reader still hears. On the phone it stands under the top bar, at the top where no thumb rests, never at the foot (the dock, the composer and the tab bar are there); a page whose head holds a way back or the title (Triage, the item, the board's step chips) marks it `data-toast-clear` and comes down to make the room: the notice has that one place on every page, and the page moves, with motion, never the notice. **A new version of the desktop app** (`ui/src/update`) is one such notice: «Otea 0.12 está lista · Ver qué cambió», said once per version through the capsule (`news`, so it never takes an undo's or an error's place), and only when main says the update is ready (an app that cannot apply it says «ya salió» and offers the download). When it is over, closed or ignored, it becomes a row in the rail's foot over Preferencias: a 12 px-radius sheet with a `--you` arrow-in-a-circle icon, «Versión nueva» and the version in mono, which grows from nothing with the glide curve and, with the rail folded, is the icon alone in a 40 px disc; it is no count and sits in no badge. Configuración's version line, at the foot, offers «Ver qué cambió» and «Reiniciar y actualizar» in a bordered sheet, or the version and «Qué trajo esta versión» quietly. The window «Qué hay de nuevo» is a md dialog: the title in the serif, the version and day in mono, the version's title as an italic dek, each new thing a serif head with a sans sentence under a hairline, the fixes folded in a `details`, then the one primary move (the first focus) and «Más tarde»; it says how many agents are at work and that it is better to wait, and after an update the command for the terminal with a word «Copiar». Under reduced motion the row appears in a 160 ms fade.

A notice can always be closed (the cross, Escape when no dialog, menu or panel takes it first, a swipe on a finger); closing one that offers Deshacer gives the undo up and never does it. It is cut at two lines with «ver más» to open the rest in place (it scrolls inside, and its time stands still while it is open). It stands about 5 s from when it is open, 10 s with Deshacer or an action (doubled for a finger or for less motion), and a failure until it is closed or the same thing goes through. What the screen already shows is not said again by a notice: a screen reader is told through the live region only.

## The screens

- **Asistente**: the conversation with the project's assistant, the first view. The two lanes run down it, the assistant's on the left (a ring in `--assistant`, turning while it thinks, with its own light) and yours on the right (the blue disc, as everywhere). Your message unfolds from your node; a reply is a one-line serif conclusion and the rest (long text folds behind "ver más"); a request hangs a branch of chips from its reply, each an item with its node as it looks now, drawn with ink from the reply down; an agent's question with options is answered in place. Its title carries the assistant's living mark (48 px), the status line stays in words. **Historial** (was «Lo que salió») is a column from 1240 px and a tab before: a card per request (its items) and per consultation (its answer), filtered Todo, Pedidos, Consultas. The kind label ("pedido" or "consulta") is one tap away from being corrected. An item's page says "salió de Asistente" and opens the turn.
- **The assistant's living mark** (`ui/src/orb`, the owner's approved `asistente-vivo`): a ring turning in 3D, an orb that wanders and rides it, star dust, and every ~14 s the strands gather into Otea's logo. It stands at 22 px on the rail's Asistente row, 34 px in the desk's floating «Pídele algo» (there it has no light of its own: the button's shadow is neutral and the light on its edge is the state, a fine violet light that runs along it while the assistant thinks or acts, the person's blue while it asks them something; every view but Asistente; it opens the assistant in a right panel with the conversation and its box, Ctrl/⌘+J), 48 px on Asistente's title and 68 px raised in the middle of the phone's bottom bar (Te toca · the mark · Panel; it opens Asistente). One loop draws every instance; it pauses with the page hidden and rests as one still frame under reduced motion (the system's or the app's own). Its states are read from real data only: offline, message (the assistant asks you), acting (it just made or moved an item), thinking (it holds your last message), listening. In the panel a chip over the box says what you are looking at and is sent with the message as exact ids.
- **Te toca**: Atasco (a section here; its old address lands on it), Preguntas para ti, Revisiones, Tus propios pasos, En camino, Cerrados (the closed work on the trunk), and the agents column with each agent's two-hour trace. **Atasco**: only what went quiet.
- **Boards**: Pasos (columns by step), Lista (the lanes) and Tabla (sortable, resizable columns, ticks and the bulk tray), morphing into each other.
- **The item**: the bar, the headline and its standfirst, the route (the two lanes laid flat, with a round dip for every send-back), the moves (Aprobar, Devolver…, answering a question in place, Deshacer), Detalles, the body and evidence, the structure and Historial; after a send-back the page opens on what you asked (your note, italic) and what the agent answered, marked «nuevo en la ronda N», this round's files carry a small `nuevo` or `cambiado` and the earlier rounds' files fold behind one line («Rondas anteriores · N adjuntos»), and no note of the round under review is said twice (Rondas and Historial keep who and when, and say «dicho arriba»); a pen-drawn line joins the row to the headline.
- **Revisar de a uno** (was Triaje), **Actividad** (leases running down, the latest events), **Te toca en todos lados** (every project), **Configuración**, **Studio** and **Rendimiento** (the project's: under the gear at the rail's foot, beside Preferencias), **Preferencias** (yours: the page behind the rail's foot button, which keeps only theme, motion and language in its pop), **Emparejar**, **Encargo**, **Nuevo ítem**, and **Studio**, **Personalizar vista** and the module catalog in the same language.

## Words

The interface speaks English and Spanish (`ui/src/i18n`, one file per area). Spanish is the mock's, *de tú*: ítem (never "elemento"), tablero, paso, Pasos, Lista, Tabla, ronda, turno, Te toca, Atasco, Hecho, Descartado; Devolver is only what you send back; agents *entregan*. The glossary heads `ui/src/i18n/es.ts`.
