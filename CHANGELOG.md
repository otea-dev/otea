# Changelog

## Unreleased

### ⚠ BREAKING CHANGES

* **assistant:** `otea prompt start` and the `start` kind of `GET /api/agent-prompt` are gone: the one first-run text is the assistant's (`otea prompt --role assistant`, which `otea prompt` prints too while the project has no board of its own and no assistant)

### Features

* **assistant:** one onboarding. With no board of its own (Requests does not count), the assistant's text first reads the project, interviews the person one question at a time and drafts the boards with them, then goes on as the assistant; it checks that itself with `otea board`. The desk's separate «start» prompt in the empty project page and its keys are gone
* **desk:** a project with no board of its own and no assistant opens on the assistant view, on the desk and the phone; an onboarded one opens on Your turn as before

### Changes

* **desk:** the view «Hablar» («Talk») is now «Asistente» («Assistant») in every label, notice and text the person or an agent reads; its internal ids and file names stay

## [0.44.1](https://github.com/otea-dev/otea/compare/v0.44.0...v0.44.1) (2027-01-01)


### Bug fixes

* **deps:** js-yaml, ws, tar and minimatch without their known faults ([c92462e](https://github.com/otea-dev/otea/commit/c92462e30d348c23240ea0a4932b622a75b1d367))

## [0.44.0](https://github.com/otea-dev/otea/compare/v0.43.0...v0.44.0) (2027-01-01)


### Features

* **accounts:** several accounts of Claude Code, and the one each project's assistant uses ([f7240cd](https://github.com/otea-dev/otea/commit/f7240cd1efb06c2c7a5d23a6d316497aa8e89560))

## [0.43.0](https://github.com/otea-dev/otea/compare/v0.42.0...v0.43.0) (2027-01-01)


### Features

* **assistant:** agents start in fewer steps, and a new session keeps to what was decided ([ff82786](https://github.com/otea-dev/otea/commit/ff82786a117c333e3b1d3610d1156db36c3eb5f5))

## [0.42.0](https://github.com/otea-dev/otea/compare/v0.41.0...v0.42.0) (2026-12-30)


### Features

* **assistant:** a fresh session after an hour without use ([91e5640](https://github.com/otea-dev/otea/commit/91e5640c3e8f58b885b8c6ab15314090aec2c8c0))

## [0.41.0](https://github.com/otea-dev/otea/compare/v0.40.0...v0.41.0) (2026-12-30)


### Features

* **assistant:** a new session starts with the person's rules and what was asked ([3e84aa6](https://github.com/otea-dev/otea/commit/3e84aa6808e1e8a87b80babbe47d96ef133174c2))

## [0.40.0](https://github.com/otea-dev/otea/compare/v0.39.0...v0.40.0) (2026-12-30)


### Features

* the person's rules, given to each task they touch ([919da91](https://github.com/otea-dev/otea/commit/919da914fa53ad5b2965ce18990e029baf7b3b1f))

## [0.39.0](https://github.com/otea-dev/otea/compare/v0.38.0...v0.39.0) (2026-12-29)


### Features

* **ui:** rounds in one line, drawings that fit, and the open item in the middle ([1bc7cb1](https://github.com/otea-dev/otea/commit/1bc7cb155912f41d38080ec5660d6194b76a546b))


### Bug fixes

* **ui:** one width for the open item, and a symmetric top bar ([308bb3f](https://github.com/otea-dev/otea/commit/308bb3f9e9098d2e5b376012d6ff643a6490348c))

## [0.38.0](https://github.com/otea-dev/otea/compare/v0.37.0...v0.38.0) (2026-12-29)


### Features

* **agents:** notes between agents, shorter instructions, and texts that use their width ([47fecb0](https://github.com/otea-dev/otea/commit/47fecb06ceef83e71ed660362abe467047d260d9))

## [0.37.0](https://github.com/otea-dev/otea/compare/v0.36.0...v0.37.0) (2026-12-29)


### Features

* **projects:** your turn, in all your projects ([c2ceeb5](https://github.com/otea-dev/otea/commit/c2ceeb5e489988ab52bd724e1dd571e2a38ca9d3))

## [0.36.0](https://github.com/otea-dev/otea/compare/v0.35.0...v0.36.0) (2026-12-28)


### Features

* **guide:** tell an invited person about sending a comment ([7b44ce0](https://github.com/otea-dev/otea/commit/7b44ce0b4a765f98631fd023f7c8534c034bc2ed))
* **reports:** «My reports» says the version a report is meant for and what the author answered ([7a7ef07](https://github.com/otea-dev/otea/commit/7a7ef0742bbb12215b1555748a6f5d4bacdf1253))
* **reports:** a question is a kind of its own, for what is not clear or needs a guide ([4b4c90c](https://github.com/otea-dev/otea/commit/4b4c90ca69e6a9c6ecf34fbfd5bb8d7934d4bc9b))
* **reports:** each comment says its system, and the labels have their colours ([072cfb4](https://github.com/otea-dev/otea/commit/072cfb4477963beb8606106b1d8eed2a7c3b8bf6))
* **reports:** every comment says whether it came from the desktop app, a browser or a phone ([c62262c](https://github.com/otea-dev/otea/commit/c62262c59918d7b396e5427e094c25b3f12f286b))
* **reports:** everything under the screen for sending a report ([dd04c15](https://github.com/otea-dev/otea/commit/dd04c1534d2413546fe2174b8504665da52c7bed))
* **reports:** keep Otea's own recent errors on the computer ([b18b7b8](https://github.com/otea-dev/otea/commit/b18b7b8bbb51634632f19ce11f088f2a396067c4))
* **reports:** mark the reports a release fixes as done ([39b7339](https://github.com/otea-dev/otea/commit/39b73393c12b83d382ae5e60344409c56182cac7))
* **reports:** Otea calls the deployed service, and a test never does ([1d6723e](https://github.com/otea-dev/otea/commit/1d6723eb52c0f1ebba9b1b0150dc66ece7217690))
* **reports:** show the way back: my reports, the version notice, the crash page ([123d405](https://github.com/otea-dev/otea/commit/123d40581d6712b693e851afffc90a2b8d76a3ef))
* **reports:** the screens for sending a comment ([b9822d2](https://github.com/otea-dev/otea/commit/b9822d2ccbe4bf224b6b4682d130441e28bef495))


### Bug fixes

* **notes:** a form taken off the page before it opened leaves no focus behind ([63c00f8](https://github.com/otea-dev/otea/commit/63c00f895e7afd3a29fa73bbe6e8f84fac71c622))
* **reports:** a long first line does not run into the author's answer on the phone ([b069649](https://github.com/otea-dev/otea/commit/b069649567dabe3aaf8141287f7a7cf727a14c9e))
* **reports:** keep each person's report theirs and send it once ([ed078b2](https://github.com/otea-dev/otea/commit/ed078b230e3244d40be90c98a7060935305f49a6))
* **reports:** the error log says only names, codes and files Otea knows, and sweeps only its own ([9625079](https://github.com/otea-dev/otea/commit/9625079147d8c5cba0999950ed96797d9bdce14b))

## [0.35.0](https://github.com/otea-dev/otea/compare/v0.34.1...v0.35.0) (2026-12-28)


### Features

* **cli:** otea run waits for a turn and runs a command ([5005f93](https://github.com/otea-dev/otea/commit/5005f938060a5fc4e9d8525bf30f8539eb171c14))
* **desk:** Your computer, in the menu, in Settings and on the phone ([8d25524](https://github.com/otea-dev/otea/commit/8d255242de823717bddc06afbdd04d9f9260c590))
* **guide:** tell that turns for heavy tasks exist and how to read the meter ([66fd0dd](https://github.com/otea-dev/otea/commit/66fd0ddf6193fe072a489be46ccbfbb19c3eb010))
* **turns:** a queue for the computer in turns.db ([233b594](https://github.com/otea-dev/otea/commit/233b5940861f34e15747c68412d0dafee03c607f))
* **turns:** agents know when to ask for a turn, and Otea's checks take theirs ([0653fb3](https://github.com/otea-dev/otea/commit/0653fb3c0684be61948f7b8d09586cb255524241))
* **turns:** read what processes and cards use, and whose it is ([f388c72](https://github.com/otea-dev/otea/commit/f388c72d6f12c0c3a9e905b8a4c893b9fdb96a55))
* **turns:** the desk and a paired phone read the computer and act on the turns ([f43e203](https://github.com/otea-dev/otea/commit/f43e2038a94c787d286979e393727ac9e144b623))
* **turns:** the desk's server samples the computer while turns are on ([5b45921](https://github.com/otea-dev/otea/commit/5b45921d76ae33ebc4e274e9744298eb0d3d8a07))
* **turns:** the queue counts what a turn takes and holds what it leaves ([61ee5f0](https://github.com/otea-dev/otea/commit/61ee5f06febdac5b1bc7b00d8d39a19412aa809b))
* **turns:** the rules of who may start a heavy task now ([23faddc](https://github.com/otea-dev/otea/commit/23faddc362dae58d0bdb47a32c181f97a4beebd4))


### Bug fixes

* **desk:** name the turns «Recursos del equipo», in the words the desk already uses ([e853363](https://github.com/otea-dev/otea/commit/e853363666f5f9a7116733021727ec3e4759d16c))
* **desk:** the lists of turns run the whole width of their section ([b690d18](https://github.com/otea-dev/otea/commit/b690d18ba538d3a97ed68b6bcd1917f9447a5abf))
* **desk:** what Your computer says stays true offline, out of date and after a failed read ([ee18437](https://github.com/otea-dev/otea/commit/ee18437962308e11eba1c456778e05a060b6ac50))
* **launchers:** say when ELECTRON_RUN_AS_NODE is the launcher's own ([c77d6f0](https://github.com/otea-dev/otea/commit/c77d6f0d76e11b2d4e7343c5a2b8248840357682))
* **turns:** a busy turns file neither skips the wait nor leaves a row behind ([e6ab7b7](https://github.com/otea-dev/otea/commit/e6ab7b7b3c4d13f6dbc3eed1f57040bcda8850c1))
* **turns:** a run paused after waiting names the time its checks had ([c6330e2](https://github.com/otea-dev/otea/commit/c6330e29ea6f5b2060494aab92dfdb2e19deca2e))
* **turns:** a size shrinks to what is there when no turn runs, and each wait says what holds it ([c5c5a2b](https://github.com/otea-dev/otea/commit/c5c5a2b615e5b680201595eb69c752dc7494f44e))
* **turns:** a slow reader still records, and no number of a mode that changed ([6205d7d](https://github.com/otea-dev/otea/commit/6205d7dee505e85162e31266c6b46142658ed9e0))
* **turns:** a turn in a local project says its project ([d872bb1](https://github.com/otea-dev/otea/commit/d872bb1aac91bd2b02ca82bf2cac3d0216eb7f11))
* **turns:** a turn of another project is not shown as outside a project ([42ba182](https://github.com/otea-dev/otea/commit/42ba18275765dc67179e391d99db7965b09b23d5))
* **turns:** a waiting command is told one core, not one cores ([0fb4c2c](https://github.com/otea-dev/otea/commit/0fb4c2c2dfb56c2a671a6716c5505855b5b0e4f4))
* **turns:** agents read the feature's new name ([21460d6](https://github.com/otea-dev/otea/commit/21460d6f8b66709282b3ef241681202ff40011bd))
* **turns:** count unmeasured turns as still to come, and keep no cores for one that waits for the card ([77b5ffb](https://github.com/otea-dev/otea/commit/77b5ffbdd879b1522b8e31fa3eed094f0f04007d))
* **turns:** end the command's tree with otea run, and leave signals to a command with no turn ([3d6f8d2](https://github.com/otea-dev/otea/commit/3d6f8d2db8859f1f80bfe0a352908d3f6ace4024))
* **turns:** no turn counted twice for ever, a slow reading stands, and a new mode says its own number ([4ad5e78](https://github.com/otea-dev/otea/commit/4ad5e7881665ceda8eef7c3d93d9167c476dd749))
* **turns:** one amount left for every waiting turn, and words that claim no more than Otea knows ([6691661](https://github.com/otea-dev/otea/commit/6691661e12619edba38a50ddb26a9f0a19508823))
* **turns:** otea run works where PowerShell takes the -- out ([f6950ce](https://github.com/otea-dev/otea/commit/f6950ceb26f1ff8ff61fee8a74cee9b88f9f22d3))
* **turns:** the meter only looks, says what it cannot count apart, and a wait behind another is said as that ([14e8a24](https://github.com/otea-dev/otea/commit/14e8a2496670c897b318750ea12033af341771af))
* **turns:** the programs of a turn that live only seconds count as the agents' on Windows ([e229c90](https://github.com/otea-dev/otea/commit/e229c9047d295d528eb7a2c65d8a5a70366761fa))
* **turns:** what an agent holds stays its own while it is in otea run ([2f44302](https://github.com/otea-dev/otea/commit/2f44302adfde12c3d93b4877339d861900b6a6f3))

## [0.34.1](https://github.com/otea-dev/otea/compare/v0.34.0...v0.34.1) (2026-12-28)


### Bug fixes

* at the maximum of agents, say the work waits for a free place ([50da23c](https://github.com/otea-dev/otea/commit/50da23c228c7cdb5f49d14bf85a3cde3e145aa4d))
* at the maximum, nobody is asked to start an agent, and one judgement counts it ([9ec5be3](https://github.com/otea-dev/otea/commit/9ec5be3343266be9e83e976a5b1ad6f89166acf3))
* Otea's own words in a permission request are in the project's language ([46a7130](https://github.com/otea-dev/otea/commit/46a7130d4069b195e5c99326c05cf86355b239d8))
* say Claude Code's read, write, edit and web tools in Otea's words; plainer «En» and «En el entorno» ([5aa751c](https://github.com/otea-dev/otea/commit/5aa751ccf48a335e77ce5c144ff54422dc4fe7b1))
* **server:** the clock look keeps the sorting line last ([b32d332](https://github.com/otea-dev/otea/commit/b32d3322a947b2efb2985b1d0b6f545a394f6326))
* **ui:** another project's row says stuck or your step, never «para revisar» ([ac8cf2e](https://github.com/otea-dev/otea/commit/ac8cf2eab1931be800c8ab2cf9b4e438bd748ab0))
* **ui:** one compact notice over Te toca, the others behind «y N más» ([aa22774](https://github.com/otea-dev/otea/commit/aa2277400605d351392be9eda3564bdaa1a4f10b))
* **ui:** the board editor's practice dialog says «Ejemplo» instead of codes ([abc8e1d](https://github.com/otea-dev/otea/commit/abc8e1da18c40a8d616cb72108cec68cc19a4026))
* **ui:** the board editor's preview says «Ejemplo» instead of a real-looking code ([2280272](https://github.com/otea-dev/otea/commit/2280272f24c7cdf6259dcd42aea90a912a90ac80))
* **ui:** what is true now stands first over Te toca, and only what is drawn is counted ([4dc977e](https://github.com/otea-dev/otea/commit/4dc977e84282fa2ecb3f939453b44b9214444d91))

## [0.34.0](https://github.com/otea-dev/otea/compare/v0.33.3...v0.34.0) (2026-12-27)


### Features

* answers you can see, copies agents left behind, one notice for boards with no agent ([0219dc9](https://github.com/otea-dev/otea/commit/0219dc91c2d9a81db317a5ffd05c000ae94123c4))


### Bug fixes

* **cli:** a claim's copy, the handoff's commit and the tidy follow one rule for whose branch it is ([c9299f6](https://github.com/otea-dev/otea/commit/c9299f60723924390f6c6526a67b170731a5c030))
* **cli:** a refused handoff never says to commit on the branch it refuses, and a branch on another remote has a way out ([9577154](https://github.com/otea-dev/otea/commit/95771542fc6d30528da731d9f1559b3c4a9397bc))


### Performance

* **cli:** shorter answers for agents in show, next, list and pending ([4102923](https://github.com/otea-dev/otea/commit/410292376d1b39571a8ab51647ed9e1c4fbeb315))

## [0.33.3](https://github.com/otea-dev/otea/compare/v0.33.2...v0.33.3) (2026-12-26)


### Bug fixes

* **agents:** the hand-in command has the note where the note is the message to the person ([9bd89b3](https://github.com/otea-dev/otea/commit/9bd89b34dd0cb9a10c0ff11fd2994672e220f6ea))
* **agents:** where the message to the person goes, on a hand-in to read ([74919d7](https://github.com/otea-dev/otea/commit/74919d7dea5998547cacb18661fb3466e33c9ffd))
* **tidy:** a branch a board protects, or any remote's default, stays when an item closes ([61b7ebf](https://github.com/otea-dev/otea/commit/61b7ebfc3f6eb2eb4d9c21a319d2ddc8fabc9533))
* **tidy:** closing an item never deletes a branch the repository lives on ([6ce53a4](https://github.com/otea-dev/otea/commit/6ce53a4ac993364b8d512f89fd185dd432a166ce))

## [0.33.2](https://github.com/otea-dev/otea/compare/v0.33.1...v0.33.2) (2026-12-26)


### Bug fixes

* **diagram:** a place the person gave stays, and a note keeps to its box ([1200183](https://github.com/otea-dev/otea/commit/12001838ba643145aaafcad9a074bb309a7e17d4))
* **diagram:** diagrams that read, with the final one apart from its changes ([e4076f3](https://github.com/otea-dev/otea/commit/e4076f3eaf819c4212f03fea403e4ec979c82b14))
* **diagram:** moving a box to another zone moves only what it lands on ([063b6e1](https://github.com/otea-dev/otea/commit/063b6e1209cfc81d494a39fe8bf258dfdfab26bb))
* **ui:** on the phone a refused move is in sight and the review scrolls free ([a8ec7b9](https://github.com/otea-dev/otea/commit/a8ec7b939d494f44f73048663d15c6a90f27e19b))
* **ui:** one text width, old questions put away and the phone opening the tapped file ([cc3035a](https://github.com/otea-dev/otea/commit/cc3035abc5339e4f081f67fe5785980b6814ab2b))
* **ui:** the desk says why a move is refused and names each round once ([5126f73](https://github.com/otea-dev/otea/commit/5126f738b867dd6fe451a9d8e87a8b3ba72f3b31))
* **ui:** the phone says where a file went and keeps its height on its side ([d702d83](https://github.com/otea-dev/otea/commit/d702d83eba495702fac7a0060612a320715f3c73))
* **ui:** the review, the phone and the search, after a walk through every page ([999f9e3](https://github.com/otea-dev/otea/commit/999f9e30fde8e7bfc587fab6df75dcb01b904707))

## [0.33.1](https://github.com/otea-dev/otea/compare/v0.33.0...v0.33.1) (2026-12-26)


### Features

* **item:** what the person attached stands apart, by the button that attaches it ([e54a816](https://github.com/otea-dev/otea/commit/e54a816a70853c021954114c3417e092229c41af))
* **review:** the person takes off their own file, and the review reads as they expect ([9fa428d](https://github.com/otea-dev/otea/commit/9fa428d5b009a43d8d197faa48a8427e9da9eb30))


### Bug fixes

* **desk:** «Your turn now» stands in line, and the review's shortcuts in the corner ([6b72bcc](https://github.com/otea-dev/otea/commit/6b72bcc47a5ecd447212c4e2b8f248e46b7ce803))
* **desktop:** one number on the taskbar icon ([2a7d55c](https://github.com/otea-dev/otea/commit/2a7d55ce45be1d54bfac81d23f79e16785397903))
* **guide:** explain Otea's offer to do the routine of each change ([cc5bee9](https://github.com/otea-dev/otea/commit/cc5bee9065fe42431fed9a6a1f6385b8ddd9ecbb))
* **item:** a long question and its answer are held to a few lines, with «show all» ([46205ab](https://github.com/otea-dev/otea/commit/46205ab9c874c21a3c5275b5e76d73b02d102ad8))
* **item:** one set of columns in «Your turn now», and the phone shows an item's parts ([48129f8](https://github.com/otea-dev/otea/commit/48129f8a0c3f8d3f32686994be16eda0c58fc540))
* **item:** the item's page has the same parts on the desk and the phone ([7d6bffd](https://github.com/otea-dev/otea/commit/7d6bffde9dc1678c6e3753d1e4a1245f54e831d3))
* **item:** what was asked shows what the person wants, not only how it is checked ([14b4459](https://github.com/otea-dev/otea/commit/14b44590e9797ff84e35234c90b8a8dd0cf270d4))
* **review:** a big picture shows no holes while it is zoomed or moved ([9faf20a](https://github.com/otea-dev/otea/commit/9faf20a021547ec2b2ef6b2b5b40604b24f4b9c8))
* **review:** a picture stays whole while it moves, and a file folds on the phone ([4fc586e](https://github.com/otea-dev/otea/commit/4fc586eabd184bc49275f09afdc81b38aae587ab))
* **review:** the box of shortcuts closes with any press outside it ([b280440](https://github.com/otea-dev/otea/commit/b2804404b8705d56a7fe5a25b1c95f224eb1a1e9))
* **toca:** the recap tells yesterday while today has nothing, and the phone's count stands clear ([2d1cabc](https://github.com/otea-dev/otea/commit/2d1cabc924b1e0e5a9fa5322acaea7f89d9adf58))
* what a first user saw wrong on the phone, the diff and the updater ([2036527](https://github.com/otea-dev/otea/commit/2036527d701d5223cb15abf901a6de70d97e4910))


### Documentation

* **agents:** a picture is not painted again while it moves ([f412550](https://github.com/otea-dev/otea/commit/f41255063f2e291d2c7d930d0c59932bdb101adb))

## [0.33.0](https://github.com/otea-dev/otea/compare/v0.32.1...v0.33.0) (2026-12-25)


### Features

* **assistant:** a lighter start and a context cap; connectors say what a turn cost ([315ef72](https://github.com/otea-dev/otea/commit/315ef7289db9b8190e58d0f925b24ba37c7106cc))
* **assistant:** keep the numbers of each turn and print them with otea assistant turns ([09ed432](https://github.com/otea-dev/otea/commit/09ed432c41b245cfa36eaa28c34e4d131ebddd44))
* **handover:** a worker is told what the person asked and what a previous holder left ([19d7903](https://github.com/otea-dev/otea/commit/19d7903171a08410ed5dbe7625a04c9158d4a3b6))


### Bug fixes

* **assistant:** a line that only goes to look at an item is not part of the answer ([4747af9](https://github.com/otea-dev/otea/commit/4747af98621d1712d43939d2cf539d29e86633ca))
* **assistant:** a session that begins heavy keeps room to talk before it is summarised ([16c3d19](https://github.com/otea-dev/otea/commit/16c3d190bb3bea9fa46da84e459e151e7f1737e7))
* **assistant:** remember how to start, set nothing over an unread limit, count only the turn's own ([22336af](https://github.com/otea-dev/otea/commit/22336afc6ad8bd6c485a27bd6c9627c8ba98540e))
* **assistant:** the answer opens on itself, and the line before a command opens so Otea takes it out ([c717ab8](https://github.com/otea-dev/otea/commit/c717ab8a758317316261bd05c90cc4e42b9db7c0))
* **handover:** say only what the record and the item's own copy show ([211df70](https://github.com/otea-dev/otea/commit/211df70c306874f387270604ec20ba42f0556e1c))
* **show:** what --full gives is said in fewer words ([433da01](https://github.com/otea-dev/otea/commit/433da01baeb17637f6762231238e53a476dc9d5b))
* **ui:** a 560 px phone keeps half of its height for the conversation ([42419eb](https://github.com/otea-dev/otea/commit/42419eb3c1f58c88379f8907b6221c22ad7b8be4))
* **ui:** each lane begins under its name, never through its letters ([8978aa9](https://github.com/otea-dev/otea/commit/8978aa9f64fbfbc2d3215fedd37cdf5905f11bb9))

## [0.32.1](https://github.com/otea-dev/otea/compare/v0.32.0...v0.32.1) (2026-12-25)


### Bug fixes

* **assistant:** a start is closed only by a start turn that ended ([746ad13](https://github.com/otea-dev/otea/commit/746ad13d7b4cfeaf574cb94df16a2d9f20bbcdc7))
* **assistant:** a start yields to what was said and changed since, and is given once ([a83161d](https://github.com/otea-dev/otea/commit/a83161d48bcba80bc4e360aabfb1561a1e20cc1e))
* **assistant:** asked how things stand, an item just started is not said to have no agent ([19fc5c3](https://github.com/otea-dev/otea/commit/19fc5c36ea7e99ade7cea661424183a96d71d271))
* **assistant:** how things stand says a start was asked for, never that one happened ([f90cbe4](https://github.com/otea-dev/otea/commit/f90cbe4ed0dca86421a357531df3d06fe3b6663c))
* **assistant:** the agent on its way is said first in how things stand ([8044248](https://github.com/otea-dev/otea/commit/804424804c395883b9c1686183abce01bc33ca4c))
* **assistant:** the direct answer goes first, and Otea hands the start it asks for ([14820b7](https://github.com/otea-dev/otea/commit/14820b70f49497d52515a5781587be1bba249a7a))
* **chat:** the first note is waited for before the phone's, and what waits starts folded ([02ad0b1](https://github.com/otea-dev/otea/commit/02ad0b19447bc290cfa2c29d42076cb15a9e1448))
* **ui:** «ver menos» comes into sight after «N más» opens the cards ([69af878](https://github.com/otea-dev/otea/commit/69af8786db861bcf679db1ac6b377ea2b18e159c))
* **ui:** a list in a question reads line by line in Te toca ([5092254](https://github.com/otea-dev/otea/commit/509225467f7fffb3b816f60d377d71751b134fd2))
* **ui:** item titles in two lines on a narrow card, and a message's menu on its first line ([cba81e4](https://github.com/otea-dev/otea/commit/cba81e4d4614ca9da3982a00700a1987be5d3124))
* **ui:** on a phone the assistant's state is whole beside «Liberar el puesto» ([42971d1](https://github.com/otea-dev/otea/commit/42971d100b6859f15e324a5d8cfa5ec97bba5fd7))
* **ui:** one note over the conversation, so it keeps its height ([857a4e0](https://github.com/otea-dev/otea/commit/857a4e01a9b2f1da83fe7e5535901f3e58583dbc))
* **ui:** the agents pill says its words whole where the bar has room ([de1e106](https://github.com/otea-dev/otea/commit/de1e1067b9c71cb382fb87858aea9ca0a4b0940a))

## [0.32.0](https://github.com/otea-dev/otea/compare/v0.31.0...v0.32.0) (2026-12-25)


### Features

* **assistant:** a new direct session runs nothing to begin ([8c428cb](https://github.com/otea-dev/otea/commit/8c428cb97b078fb1addfb0fa01b8d8930db6b3c9))
* **assistant:** the direct program says what it will do before it runs anything ([bf71276](https://github.com/otea-dev/otea/commit/bf71276b0a0909a4214974a706c861f5c0fe4d5f))
* **assistant:** the person's message never waits behind a turn Otea began ([32ed890](https://github.com/otea-dev/otea/commit/32ed8901bb88ad57450d34fff802776d09019913))
* **ui:** the chat draws few item cards and folds the rest ([844c503](https://github.com/otea-dev/otea/commit/844c503c1ff8c38061380e8153cd14a8bc458e28))


### Bug fixes

* a start time ends a watch only where it shows a reuse ([fa7fd8a](https://github.com/otea-dev/otea/commit/fa7fd8a22547026388b9d558f678c4ca8c5f7210))
* a wait ends when its parent's id passed to another process ([7e7ad29](https://github.com/otea-dev/otea/commit/7e7ad29ad81b7b81a62e3360989e08c0ea4ef4d9))
* **assistant:** «lo apunto» opens an intention, and a note says only that it waits ([4cb46aa](https://github.com/otea-dev/otea/commit/4cb46aa5815e388c3528c1d8c45b048b368998d3))
* **assistant:** a desk that lost Otea says nothing of the assistant ([1032bc1](https://github.com/otea-dev/otea/commit/1032bc12c3c2e6bb4817294d153a9aa8d1ee0924))
* **assistant:** a line said before a command is what it is doing, not the answer ([9cdb66c](https://github.com/otea-dev/otea/commit/9cdb66c89de475088ed7ed5779ca2993c46a9777))
* **assistant:** a request that fits no board is offered one, also in a session that never greeted ([afc99ca](https://github.com/otea-dev/otea/commit/afc99cab4498d47044aafeb948e6882c215d8747))
* **assistant:** a stopped answer is drawn with its open marks closed ([b981d81](https://github.com/otea-dev/otea/commit/b981d813ff491d873ac841eca527f2a3338049b2))
* **assistant:** a turn let go loses no news, offer or background agent ([f069b74](https://github.com/otea-dev/otea/commit/f069b742558104c4fcc63c64b22daf218e4f9b0c))
* **assistant:** hand a new direct session the boards, so a request asks for none ([666db08](https://github.com/otea-dev/otea/commit/666db08e6b8d494d97d3ffa5588350d2663b7ef5))
* **assistant:** keep the program's background agents when the person writes during Otea's turn ([98f3cc0](https://github.com/otea-dev/otea/commit/98f3cc0da2977bc8edb79023cea1e00a72ac9ce7))
* **assistant:** let plain Node load the host that declares its program ([eafe9ca](https://github.com/otea-dev/otea/commit/eafe9caa421e434ba48f2477f691fbc6409f386f))
* **assistant:** no internal name in the greeting, and news without a preamble ([b6f5636](https://github.com/otea-dev/otea/commit/b6f56361f75e71c071ed2be7b86a367b63de0e06))
* **assistant:** only an intention leaves the answer, and the state handed is the desk's ([b2913a5](https://github.com/otea-dev/otea/commit/b2913a5f0db116113d6c2671e77e38a20a3dd1d6))
* **assistant:** the direct answer is written whole at the end of the turn ([5910459](https://github.com/otea-dev/otea/commit/59104591bd97a2c9e4a6c2b8974b1da2b72b3fd3))
* **assistant:** the direct way answers before it starts an agent, and is handed how things stand ([c09c278](https://github.com/otea-dev/otea/commit/c09c278d0ff4c71a26877d99f32db6b5e6ed370f))
* **ui:** «ver menos» ends the open list, and a notice's card says where its item stands ([5ede409](https://github.com/otea-dev/otea/commit/5ede4091168f11148ef97b8e2792c3cf7313a9f8))
* **ui:** a read that fails or hangs is said, and given up for a newer one ([d6dab8d](https://github.com/otea-dev/otea/commit/d6dab8dfb78ff33f11d4f365bb7ef02ed7729314))
* **ui:** a send keeps its key, its row, its files and its box whatever happens ([2e252da](https://github.com/otea-dev/otea/commit/2e252da5d8f0c0466e8267286f69915bec174cdf))
* **ui:** an answer keeps its place when the next turn starts before it is read ([485bd72](https://github.com/otea-dev/otea/commit/485bd7266d4398d18767b7a0a181ab561dbca341))
* **ui:** messages on the page stay on it as the newest hundred move on ([1ada416](https://github.com/otea-dev/otea/commit/1ada4167ac1e2d292932c9a62deec598e9a5b856))
* **ui:** the assistant's words are written close behind what comes, and end with the turn ([a16a4b1](https://github.com/otea-dev/otea/commit/a16a4b16ba3e5b22abcab04dc0cefbbb92335ce5))
* **ui:** the messages past the newest hundred are read again too ([1a20ca7](https://github.com/otea-dev/otea/commit/1a20ca79fffa2240db5110f8e498a7014111ed3a))
* **ui:** what the person sends stands in the thread at once, above its answer ([537060a](https://github.com/otea-dev/otea/commit/537060a18a8fe8a410f499e3d4d105b15cdd4ef8))


### Performance

* keep the settings read off the desk's changes, and read each board once ([107790e](https://github.com/otea-dev/otea/commit/107790ea7805c6788e1c0117ac2df08a79a58996))
* **ui:** a part of the thread asks the app only for what it draws ([60445a2](https://github.com/otea-dev/otea/commit/60445a260f7e355de44d34979fac474d42617a20))
* **ui:** a row of the thread that did not change is not drawn again ([9746ab3](https://github.com/otea-dev/otea/commit/9746ab3014cc460e1993204b0399d9e86e690ccb))
* **ui:** an answer being written reads only its open end again ([3a93d75](https://github.com/otea-dev/otea/commit/3a93d756a433c2e269597d17674b8726ee5abfd2))
* **ui:** date formatters are made once, and the person's clock needs none ([26dfca8](https://github.com/otea-dev/otea/commit/26dfca8a0f798ec8078c35d9829bdae3ca32e529))
* **ui:** one read at a time for each thing, and an unchanged answer draws nothing ([f87fc43](https://github.com/otea-dev/otea/commit/f87fc43f5bac7a586a3c34d18f619fdc114232ec))
* **ui:** one read of the boards at a time, and a burst reads the bandeja and the prompt once ([5f112e1](https://github.com/otea-dev/otea/commit/5f112e1e2c9b7571e65d8b0e9029467d1ea66edd))
* **ui:** the recorded answer is read as the turn ends ([37f3c27](https://github.com/otea-dev/otea/commit/37f3c27d08fc7c5b00da0d89487123886800f052))
* **ui:** the thread and the assistant's mark share one read of the newest messages ([74650a9](https://github.com/otea-dev/otea/commit/74650a9d49a9ff35f8c7d22038fc58ee1c52595d))

## [0.31.0](https://github.com/otea-dev/otea/compare/v0.30.0...v0.31.0) (2026-12-24)


### Features

* **diagram:** the canvas can take an arrow's end elsewhere and make room ([e062e95](https://github.com/otea-dev/otea/commit/e062e9536849530acdcaa6c2ba261de89300f0e8))
* **site:** the new home and Diagramas ([66b00c9](https://github.com/otea-dev/otea/commit/66b00c956982f8d76608f202302b419dbfec7274))
* **ui:** a plain background, without the dots, in Preferences ([43b072b](https://github.com/otea-dev/otea/commit/43b072b7f8a1e6e0b3c24f8ad171b90b48efacce))


### Bug fixes

* **ui:** nothing shows under the item's decision bar ([408e6fd](https://github.com/otea-dev/otea/commit/408e6fd86a84eed542f25e4d34e6e06eda5e04e3))
* **ui:** the item page's bars paint their ground a little past their foot ([ec46f9c](https://github.com/otea-dev/otea/commit/ec46f9caa4f4f79c9e83e5539a0e0b1ab717976c))

## [0.30.0](https://github.com/otea-dev/otea/compare/v0.29.0...v0.30.0) (2026-12-24)


### Features

* **ui:** the files and words put in a box come back after a reload ([d9a0ee8](https://github.com/otea-dev/otea/commit/d9a0ee8a0f9b2e267be71eb5ded384d3d7dabe06))


### Bug fixes

* a send that is refused or unusual leaves nothing and says so ([7fe08ea](https://github.com/otea-dev/otea/commit/7fe08ea31787650790a8dccb79da691d631a6f73))
* **session:** an agent whose program ended reads gone, whatever gets its process id ([f66b381](https://github.com/otea-dev/otea/commit/f66b381cabdccd663dcfb73de0c6e6835b5bbeb3))
* **ui:** an item Otea landed says Otea closed it, not the person ([5c732c7](https://github.com/otea-dev/otea/commit/5c732c7cead6292407da3890b006f5d078f7f0e5))
* **ui:** nothing shows under the verdict bar of the phone's review ([6d55e56](https://github.com/otea-dev/otea/commit/6d55e56240bf67fa76d120d6df2489a88d5236a6))


### Performance

* attaching large files no longer holds them in memory ([1b4267e](https://github.com/otea-dev/otea/commit/1b4267ef21a43330063078c20c0ed1696ff97049))
* the answer of a task with many diagrams is sent packed ([1344821](https://github.com/otea-dev/otea/commit/13448214db219a171ec985168be342900024eac0))

## [0.29.0](https://github.com/otea-dev/otea/compare/v0.28.0...v0.29.0) (2026-12-24)


### Features

* **marks:** mark zones of a picture and write what is wrong in each ([3bb7970](https://github.com/otea-dev/otea/commit/3bb7970a1db9a51ca061be33902961fa838a8484))


### Bug fixes

* a process that taskkill does not end is ended by its handle ([618d73f](https://github.com/otea-dev/otea/commit/618d73fd7734665a45f49051553f804002e6a988))
* **handoff:** never leave a commit of the branch out of both diffs ([7be63e7](https://github.com/otea-dev/otea/commit/7be63e73cb7acff1c8c9fa1ac68ea063e8c7750f))
* **handoff:** one diff after a merged base and for any encoding, in the diff part ([eeab769](https://github.com/otea-dev/otea/commit/eeab769e78b7d00b69c2e909d0ced85a5c9401a2))
* **handoff:** Otea's diff of a hand-in is kept once ([f6f4ca9](https://github.com/otea-dev/otea/commit/f6f4ca95fdd8b128d4cf7d471e48fe9837a7b874))
* **marks:** a focused field of a closing dialog is no work of the person's ([7714cf8](https://github.com/otea-dev/otea/commit/7714cf82abee40df25bacc42c871d6989a0c7ffd))
* **review:** never open an earlier step's diff before a newer one ([9cfd2a6](https://github.com/otea-dev/otea/commit/9cfd2a63c17ebb18e2792354222cf59521ad886c))
* **review:** open the branch's diff, and say a size is missing only when it is ([0b22de2](https://github.com/otea-dev/otea/commit/0b22de2ffd19bd6692280f5a1f4fc46eb918d664))
* **review:** two equal files of a round show one «not seen» dot ([ccd4850](https://github.com/otea-dev/otea/commit/ccd4850442cbeaa0a8557c290a4d283ca4ceca52))
* **ui:** the permission menu's English text stays inside its row ([747653f](https://github.com/otea-dev/otea/commit/747653f0895898b43f511f5d1ad28ff4e55b2207))
* without taskkill, a process is ended by its handle or as the one noted ([689140f](https://github.com/otea-dev/otea/commit/689140f3917b8bfa95307cbcaa0b6e6f5401a57b))

## [0.28.0](https://github.com/otea-dev/otea/compare/v0.27.0...v0.28.0) (2026-12-23)


### Features

* **assistant:** Otea can hold the assistant's own session, with by hand as the other way ([e34bc70](https://github.com/otea-dev/otea/commit/e34bc701198267933ca117715d6e7be0c0b7f581))
* **harness:** speak with Claude Code, Codex and any ACP agent through their own programs ([59b3b68](https://github.com/otea-dev/otea/commit/59b3b688146e6886be2a73a5d5ec384439ddedfa))
* **ui:** the assistant answers as it writes, with its model, permissions and quota ([0e82c45](https://github.com/otea-dev/otea/commit/0e82c459417e07165fdbbb666e1728b45d16e887))


### Bug fixes

* **harness:** how long an agent may take to start is a limit of its own ([efa1b16](https://github.com/otea-dev/otea/commit/efa1b1652c3b0deb53c6191344a29fd719fef83d))
* **harness:** the check of an agent works in a folder told by its own name ([971f2b7](https://github.com/otea-dev/otea/commit/971f2b7eb1aceec1d8caefdd1a820b2ae16f25c3))
* **session:** a session check rests only on what Otea read ([ba199aa](https://github.com/otea-dev/otea/commit/ba199aadc275f57d11415ae50a5fab42b20e124b))
* **session:** after a session ended, what is shown to be left running does not act under its name ([184f6fc](https://github.com/otea-dev/otea/commit/184f6fce1050b5cabeaa97b4e510aaf1aa9146ba))
* **ui:** a component that left the page does nothing more ([8aabb02](https://github.com/otea-dev/otea/commit/8aabb028f2db20802e5358072ad44fde24bef858))
* **ui:** the diagrams take katex's patched version ([a324b8f](https://github.com/otea-dev/otea/commit/a324b8f21d319b7a79ae6594ebd7235958dc2ec7))

## [0.27.0](https://github.com/otea-dev/otea/compare/v0.26.0...v0.27.0) (2026-12-23)


### Features

* **diagram:** a second round changes what was asked, not the whole drawing ([39404c5](https://github.com/otea-dev/otea/commit/39404c51720b681e5883eb3a868984a3fe42b184))
* **review:** shape an arrow of the live diagram by hand ([b5a9f9a](https://github.com/otea-dev/otea/commit/b5a9f9ac1d690178bd7f383f8eaea1cb22f29b50))
* **ui:** review a board draft from the bar, «New item» at the right, a quieter dictation strip ([24cb18b](https://github.com/otea-dev/otea/commit/24cb18b5abcf6b5f2ee49ae8d07872401ccda3e5))


### Bug fixes

* **cli:** otea connect asks a harness only for what the project needs ([1f54b70](https://github.com/otea-dev/otea/commit/1f54b705d3e7921f699a68a4d17aa1b989ed582d))
* **cli:** the purge past damaged files, and what a refusal says ([94c7db3](https://github.com/otea-dev/otea/commit/94c7db36616802d388d43a4d8c6ff0817d0e4cb6))
* **desktop:** carry semver 7.8.6, past the range-parsing advisory ([be5bedc](https://github.com/otea-dev/otea/commit/be5bedc52df73923bc4fdb48962debcdd5a2f943))
* **desktop:** ending a process group leaves none of it behind ([b0e60b2](https://github.com/otea-dev/otea/commit/b0e60b252a7913fcad886bf4e6e1ed34217e9a45))
* **desktop:** finish an update whose uninstaller runs from the install folder ([d09677a](https://github.com/otea-dev/otea/commit/d09677aea0897197ccf92394f93c588f5dea46a1))
* ending a project command's process group leaves none of it behind ([beaa4d2](https://github.com/otea-dev/otea/commit/beaa4d267871ea0a45c5e68c11650f224da77faa))
* **test:** helpers and scripts refuse the person's own Otea folder ([3d7a7b1](https://github.com/otea-dev/otea/commit/3d7a7b1d6dcfbe08f30d6369d92a28fefceff8e1))
* **ui:** the side panel keeps your lanes and holds its notices, centred ([b80df4d](https://github.com/otea-dev/otea/commit/b80df4d9eeba5238e7889328fa65381b49e522d6))

## [0.26.0](https://github.com/otea-dev/otea/compare/v0.25.0...v0.26.0) (2026-12-23)


### Features

* **desktop:** updating the app says what happens and looks like Otea ([0cbb590](https://github.com/otea-dev/otea/commit/0cbb5908384803ae90f7df31fdb0d7137559b033))
* **diagram:** the person chooses how a diagram looks ([4c281a3](https://github.com/otea-dev/otea/commit/4c281a337c927e5ef34fa7340c696996de265ac1))
* **dictation:** speak into Otea, on the desk and the phone ([b477d8b](https://github.com/otea-dev/otea/commit/b477d8bff1cfbd33ae30e5f27da1850b481504f2))
* each browser signs in with a session of its own, which ends and can be closed ([96e1485](https://github.com/otea-dev/otea/commit/96e1485881aa43e544be17ad113dce514e2ae75c))
* **guide:** ask who updates whether to keep the guides ([98602dc](https://github.com/otea-dev/otea/commit/98602dcde3aa8ac16a01b853019aa2775edf34e2))
* **review:** a diagram handed in is looked at on a live canvas ([606a251](https://github.com/otea-dev/otea/commit/606a251dbbb2c26bf7c0745b4c42e4cb2b07abc9))
* **review:** a new review of a hand-in, on the desk and on the phone ([dc7a409](https://github.com/otea-dev/otea/commit/dc7a40976c0783851d530b42d2d2139b1d9711d5))
* **review:** captures of two rounds are taken alike, and only what differs is marked ([3a62980](https://github.com/otea-dev/otea/commit/3a62980f38612c89f4d9f5f5d71f5f48f8e91f04))


### Bug fixes

* a process start read on Linux stays when the clock is set ([18e6f2c](https://github.com/otea-dev/otea/commit/18e6f2c4a36d22f5717441d7bac9610cb7aca4a1))
* a quiet holder is promised the answer only when Otea will not free it ([03fe28e](https://github.com/otea-dev/otea/commit/03fe28e6d8e06349a0c1bda0cf22988eeb527134))
* a quiet holder keeps the answer, and a row never names an asker it is not kept for ([adedfc2](https://github.com/otea-dev/otea/commit/adedfc2bb30ce218dc5a0e2ffe40f606603aca50))
* **cli:** a reaped process is gone, and stop says when it ended nothing ([659140b](https://github.com/otea-dev/otea/commit/659140b6aa97ac973f3af8dfd56420d5846d99b6))
* **cli:** read again before the first end, read a start on Linux from /proc, say what to do ([fc182c0](https://github.com/otea-dev/otea/commit/fc182c062882fa199be8322735ed7f47e64ac60c))
* **cli:** stopping a server forces only the process it read ([87994b9](https://github.com/otea-dev/otea/commit/87994b9213fe55403b5a6e0617d537ab3fdd4914))
* **cli:** what is the person's alone needs the whole way to their terminal shown ([a3feb52](https://github.com/otea-dev/otea/commit/a3feb52b3b029e2d629bd408b66b09277901d37f))
* every reader of a Linux start is tested, the listing falls back to ps, and the app takes a running recorded pid for the server there ([b811b0b](https://github.com/otea-dev/otea/commit/b811b0b929ee1e1e9904b8d9c3122197036f4792))
* **evidence:** the files agents read are copies ([ec6b0c5](https://github.com/otea-dev/otea/commit/ec6b0c57a551428deb45c1274a4553f7d8fa5983))
* **review:** a GIF no longer blanks the page, and a view that throws stays in its own place ([cb5c873](https://github.com/otea-dev/otea/commit/cb5c8739496ee648c05be6ee25bbdb6c0848c51b))
* **review:** nothing is counted or said as seen that was not shown ([3c6c054](https://github.com/otea-dev/otea/commit/3c6c0548892e36d0e16ef03ea4c2eee3130559ed))
* **review:** what you see is what you approve, and notes can be dictated ([5fb453c](https://github.com/otea-dev/otea/commit/5fb453c39f69e6c3448d3d76165dc2c712c999e9))
* the desk names the reader of an answer only when Otea knows it ([c18f787](https://github.com/otea-dev/otea/commit/c18f7871b35fbc690e7ae59abdca302bfb5040d7))

## [0.25.0](https://github.com/otea-dev/otea/compare/v0.24.0...v0.25.0) (2026-12-22)


### Features

* **ui:** the item page moves only for what really arrives ([4556791](https://github.com/otea-dev/otea/commit/4556791d202506cdb4e4d0f800556491c9cb5ede))


### Bug fixes

* a harness that is process 1 still holds its name, and ending another server copes with an unsure start time ([7b8f2d5](https://github.com/otea-dev/otea/commit/7b8f2d5d46a5cabf1df993ce971f95dc15237e3d))
* **cli:** never take a system process for an agent's session, and the small cases of stopping and deleting ([2380927](https://github.com/otea-dev/otea/commit/238092773d87944a7e617378a232a8461b2260b1))
* **desktop:** keep the replaced server's port and ask safely before ending one ([ad9d640](https://github.com/otea-dev/otea/commit/ad9d640ff3dee1edffcd428682ed8e3c5a7f4ece))
* **desktop:** no restart out of sight, a stalled download is given up, a quit installs only what is offered ([4e977cc](https://github.com/otea-dev/otea/commit/4e977cc575c14a108e9cffaa76cddfd7d26b2220))
* **desktop:** one restart leaves the person on the latest version ([7b53b39](https://github.com/otea-dev/otea/commit/7b53b3946419f8c8cbdb50954ca2a42268e49487))
* **desktop:** the page is asked again after a wait, and unread agents mean ask ([b781a5b](https://github.com/otea-dev/otea/commit/b781a5badb3835e4d42f53dc1e32760342ebddd2))
* **server:** the browser desk looks again before it names a version ([8259cb7](https://github.com/otea-dev/otea/commit/8259cb79164935d70846e76ba2b101a59836327e))
* the person's commands ask who runs them, and CI's three causes ([446af09](https://github.com/otea-dev/otea/commit/446af09b1366447d82e59e280939c3ad16d05dba))
* **ui:** closing calls a restart off, and the browser names no stale version ([3103ad4](https://github.com/otea-dev/otea/commit/3103ad4d799e5132086de316d8cda4f42726b98d))
* **ui:** looking for updates is possible with one ready ([8d54b34](https://github.com/otea-dev/otea/commit/8d54b349b19357c8de9009cb768acb51ce10fa12))
* **ui:** the fixes of an older version read as the newest's do ([da2d7c2](https://github.com/otea-dev/otea/commit/da2d7c2bb4d54c2aef1fee4863f059883fb08482))
* **ui:** the item page's moments after review, and the answer said once ([d9a3378](https://github.com/otea-dev/otea/commit/d9a33785ee9b5e8958e95972eca8e18492d0bdef))
* **ui:** the line about who will see an answer names whom it is for ([d9464ed](https://github.com/otea-dev/otea/commit/d9464ed2a9c63e4b816886e614ec5abf5c6076ff))
* **ui:** the update window names the latest version and every one skipped ([86e6b96](https://github.com/otea-dev/otea/commit/86e6b96143c9c9908d8083b78d5dc2ff7dbfb1bf))
* **update:** a field that came filled is not something being typed ([711f56b](https://github.com/otea-dev/otea/commit/711f56b1d8ed137c5668d30096edcea475deabea))

## [0.24.0](https://github.com/otea-dev/otea/compare/v0.23.0...v0.24.0) (2026-12-22)


### Features

* bring files back from the trash, tell the gigabyte once per project, and pin the protections with tests ([5275d4e](https://github.com/otea-dev/otea/commit/5275d4ea5f512c9b6ea7328a4073d0d6f23d7708))
* free the heavy files of closed items to save disk space ([3e73808](https://github.com/otea-dev/otea/commit/3e73808ac8f88b867d516f716364e2203ebaa712))
* **item-page:** the decision always in sight, and what was delivered first ([732d1c3](https://github.com/otea-dev/otea/commit/732d1c3fea209c5baf130cabe98887525c5fb859))
* the desk shows what waits in the trash and brings it back ([0d7fbba](https://github.com/otea-dev/otea/commit/0d7fbbae79e92c2898b566d410c952facd9aafa8))
* **ui:** a line under the phone's tab carries to the next one ([0ad5f21](https://github.com/otea-dev/otea/commit/0ad5f2172b6a88b11f0f90cf7d953b4a95dae758))
* **ui:** a new row in your lane comes down it ([b7b9832](https://github.com/otea-dev/otea/commit/b7b9832a7f7f6590e10e08ca76e49b85b96aeb61))
* **ui:** a phone sheet comes up with its edge arched ([0d22ecf](https://github.com/otea-dev/otea/commit/0d22ecfc49951ee041458b39b25182d12620065c))
* **ui:** a published board's route is inked from end to end ([69cfa5f](https://github.com/otea-dev/otea/commit/69cfa5f6bb74dcfa5949eac695893b9482a8f738))
* **ui:** changing project, the cord crosses the screen and uncovers the new one ([d9afa00](https://github.com/otea-dev/otea/commit/d9afa009cf92c853b624715600ea5befa6f8d6a9))
* **ui:** one recipe to resolve a block, and one sweep for a group that arrives at once ([57b1f17](https://github.com/otea-dev/otea/commit/57b1f1749406e099b6237edb1487399168424240))
* **ui:** the answer to come is drawn as a hollow while the assistant holds the message ([4747df1](https://github.com/otea-dev/otea/commit/4747df18dcb3caa5951c55a9daa7fa6f449c71c2))
* **ui:** the assistant's panel and Activity are uncovered by their own edge ([1255eec](https://github.com/otea-dev/otea/commit/1255eec94e855869c226d54efa7cce8c286f338f))
* **ui:** the lanes are dashed without the PC and inked again when it answers ([90786be](https://github.com/otea-dev/otea/commit/90786be146de5069e7e552cf896312fd0d6460f5))
* **ui:** the steps answer the moment the assistant connects ([5e6f7f9](https://github.com/otea-dev/otea/commit/5e6f7f9012633e9f5375b445dd5bdc75619c7f24))
* **ui:** the theme's circle has a lit line for its edge ([0bec629](https://github.com/otea-dev/otea/commit/0bec6298c070a6833f65ca63c93e80160e73e395))


### Bug fixes

* a held copy or restore, previews made again, and days of use left instead of a date ([2e6327f](https://github.com/otea-dev/otea/commit/2e6327fbd2748d81194688f775657aab165469d4))
* **agents:** a part's hint stays when the same step may change what it depends on ([8db903e](https://github.com/otea-dev/otea/commit/8db903e449e73b76704267388b051351f974092b))
* **agents:** a task reads less through Otea, and one call fewer ([991abee](https://github.com/otea-dev/otea/commit/991abee22b9a5bf204d476a04dc25d5c3415c4bb))
* days are counted as lived, everything is judged again before a file moves, and freed files wait seven days in the trash ([01ea4de](https://github.com/otea-dev/otea/commit/01ea4de96708207a1d7fae380a63d40475436e80))
* **ui:** a connection step reads done only when something proves it ([ee99364](https://github.com/otea-dev/otea/commit/ee99364e1fab618c2f903a318261102ed9bfd036))
* **ui:** a panel opened again while it closes is never held unseen ([b42274d](https://github.com/otea-dev/otea/commit/b42274d8255e9f318887d7cc5ec562069c9854a3))
* **ui:** a panel resized while open closes whole ([f1231a7](https://github.com/otea-dev/otea/commit/f1231a7c7fc174c5012940c9cb459431547ef836))
* **ui:** a sheet grown from its button arches too, no deeper than the approved one ([3b80c27](https://github.com/otea-dev/otea/commit/3b80c27e04150ce5df1b3ada4c4ebab85a618a39))
* **ui:** changing project holds the page no longer than the browser needs for 200 ms of cord ([bf1bb35](https://github.com/otea-dev/otea/commit/bf1bb3578a5eed276535167142d989c969b101b2))
* **ui:** the steps stay in sight at the first connection, and say nothing of an assistant away once it is there ([97f510d](https://github.com/otea-dev/otea/commit/97f510d35b03cb45b090197acd00f9aa8e9b12c9))
* **ui:** with the computer out of reach the conversation says nothing of the assistant from a copy ([03d6dbe](https://github.com/otea-dev/otea/commit/03d6dbe56be1e42a285d2dacb38d79a6dd31083f))

## [0.23.0](https://github.com/otea-dev/otea/compare/v0.22.0...v0.23.0) (2026-12-22)


### Features

* **checks:** hand in a Width Lens folder with otea handoff --responsive, and propose the Responsive check for a web project ([358adbe](https://github.com/otea-dev/otea/commit/358adbea97f888f6f028eefac90d1dd0241860b5))
* **checks:** keep a Width Lens report with the item and read it for the page ([98cb4fd](https://github.com/otea-dev/otea/commit/98cb4fd11f00957da511c5a7615df0e261cfbb8f))
* **checks:** otea next tells an agent how to run the Responsive check the person accepted ([c37531f](https://github.com/otea-dev/otea/commit/c37531f43a93c8addf89f06617a9cd7ce6933ea6))
* **checks:** Pruebas shows the Responsive check as one Otea does not run, with only-report, and keeps manual checks manual when edited ([39977dd](https://github.com/otea-dev/otea/commit/39977ddf40c164448193bd0c69da8f85c2887b59))
* **checks:** read a Width Lens report by its format, and the Responsive check the person can accept ([9e0c074](https://github.com/otea-dev/otea/commit/9e0c074a75321ea4a1d0c9218f08aca92346d5e2))
* **checks:** the boards for a web change point at the Responsive check where they ask for screenshots ([2f9b775](https://github.com/otea-dev/otea/commit/2f9b775b241a7551b9e1cc3108c1277c865f2c31))
* **checks:** the Responsive card has its own place on the item page, and a capture script that runs the real Width Lens ([f184303](https://github.com/otea-dev/otea/commit/f184303d50c5e48c68c89e478459edfbdd5352f1))
* **checks:** the Responsive card on the item page and the phone, with the boxes drawn on the capture in the reader ([4716313](https://github.com/otea-dev/otea/commit/4716313dffb353acf202bf2a5e8474a4424847c2))


### Bug fixes

* **checks:** read each capture once within its cap, judge the accepted kinds, and say the card's files only for the round that has them ([5a3d166](https://github.com/otea-dev/otea/commit/5a3d166484b082a98ac5183705a6ead3cba7c135))
* **checks:** the Responsive check and its report claim only what Otea can tell ([8c44568](https://github.com/otea-dev/otea/commit/8c44568faa92fd30df2177e6798ad2ea8b954259))
* **checks:** the Responsive options in a few words, and the tools' budget raised by what they cost ([fbc9962](https://github.com/otea-dev/otea/commit/fbc9962bf0a46fbcc30ea795e24aad04d1aac810))

## [0.22.0](https://github.com/otea-dev/otea/compare/v0.21.0...v0.22.0) (2026-12-21)


### Features

* **notes:** a note is on one typed place, said as file · place · text everywhere ([e4365d1](https://github.com/otea-dev/otea/commit/e4365d1a2477ea932d8b4e58ccc7eed13c2ef81a))
* **orb:** the floating assistant button gives way to the page by itself ([8cdcc53](https://github.com/otea-dev/otea/commit/8cdcc5354c48db0f7ea7cf54e28df4885aa29a31))
* **review:** facts and previews of a file at attach, a diff parsed and paged by file ([786a676](https://github.com/otea-dev/otea/commit/786a67633da3fc77d6f4b471dfad7af4219f996a))
* **review:** hand-in, review marks and an atomic send-back over the API; otea show says the review count ([c0cabda](https://github.com/otea-dev/otea/commit/c0cabdaea439fb202238118acb700e69907e5320))
* **review:** one pairing of a round with the round before, for the desk, the phone and the server ([001c72c](https://github.com/otea-dev/otea/commit/001c72cd2683a1482652269dac251c738d0003f4))
* **review:** read the facts of a file from its own bytes, and a diff by file with its generated ones ([5d7bf6f](https://github.com/otea-dev/otea/commit/5d7bf6f4f82be5c9e7dc7288d9b21d285c05f2c8))
* **review:** the hand-in of a round and the marks the person keeps on its files ([8927459](https://github.com/otea-dev/otea/commit/8927459e761ed78f79912ba3fb6cf63e5a7ed807))


### Bug fixes

* **cli:** a listing that did not answer is read again and refuses person-only acts; a say not checked adds only words ([1e15c52](https://github.com/otea-dev/otea/commit/1e15c52f4b2dd92e3bb6d90b71b7c0eb95202fa6))
* **cli:** a process listing that did not answer is never read as the session ([827456b](https://github.com/otea-dev/otea/commit/827456bfa0ab62de83cbd29e67d89d0aaa23fbad))
* **cli:** the programs that list the processes are the system's own, never found on the caller's PATH ([e1e0893](https://github.com/otea-dev/otea/commit/e1e0893566f37bb28a7d240c2be7559b7c9825d0))
* **cli:** the system's programs are named in process-start, which the app already bundles ([3cdfdae](https://github.com/otea-dev/otea/commit/3cdfdae60277d7b80abf11b417640cfd16ce99ac))
* **phone:** the bar's count shows whole, and the connection steps and Te toca's list never overlap ([e597877](https://github.com/otea-dev/otea/commit/e5978771991805d02bffcd773a64f58cd9e3a12f))
* **phone:** the count on the pill is 11 px, the type scale's floor ([000ce63](https://github.com/otea-dev/otea/commit/000ce635afceed71f9a29178b863c225b181723e))
* **phone:** the installed app's launch screen is the dark ground, and the docs say what the bars can be ([2373f2c](https://github.com/otea-dev/otea/commit/2373f2c2eb2fe69efb39656ef7b178375e7ebc2b))
* **review:** a glob matched by hand, a diff header read by hand, no partial count told whole, tools checked by their real place ([83903ec](https://github.com/otea-dev/otea/commit/83903ec812f2af1bb14fd0f40c62b2ee3bd30caf))
* **review:** blind parts, the lone rule, a stale send-back, the review line, marks and migration tests ([5115932](https://github.com/otea-dev/otea/commit/51159322cb2422619ed147d05edee5957f40c550))
* **review:** facts read in bounds, after the write, and tools only from where the person put them ([de0dd1d](https://github.com/otea-dev/otea/commit/de0dd1de48659c56dca33c0992cc60a39107d760))
* **review:** no repository is told by git's exit code, not its words; explicit tool paths stay final in tests ([3c4c2ee](https://github.com/otea-dev/otea/commit/3c4c2ee7ec1cea86e1859ba750f39631b4a96932))

## [0.21.0](https://github.com/otea-dev/otea/compare/v0.20.0...v0.21.0) (2026-12-21)


### Features

* **assistant:** the wake carries what it asks for next, and show reads where an item stands ([90f314b](https://github.com/otea-dev/otea/commit/90f314b4163ef3a5cb3c134051d8e2d75f007756))
* **assistant:** the wake holds what answers the message, says so, and the text says to answer from it ([0cc4ca3](https://github.com/otea-dev/otea/commit/0cc4ca3ac27b469bc87dac607575775f640e5dd0))
* **guide:** the editor's boxes in the guide's check, its page and docs; the route lit alone ([cf34341](https://github.com/otea-dev/otea/commit/cf3434134d73c1a8b50304f7e96063660e56eba5))
* **guide:** the editor's first visit, four boxes that follow one another: the route, what a step asks, what the agent reads, Probar and Publicar ([3bf1a95](https://github.com/otea-dev/otea/commit/3bf1a95ebf5f0673f7e836bf567d22330a0fede8))
* **handoff:** the commit Otea makes never takes a key or a token, whatever the file is called ([4c4d35c](https://github.com/otea-dev/otea/commit/4c4d35cca3cac11dedc2c637c9dbb5e45131d4da))
* **next:** with the setting on, the claim of an agent that started the new way gives Otea's copy, and what the agent reads from claim to hand-in says what is so ([210c3f4](https://github.com/otea-dev/otea/commit/210c3f420f810daf06a3e51b8ac37819ebb88ce6))
* Otea can do a project's paperwork: the setting, its offer and the agent's copy ([0901ca3](https://github.com/otea-dev/otea/commit/0901ca375f4e40d877b2a8bc8f80fe2860b6919b))
* Otea lands what the person approved ([d641e43](https://github.com/otea-dev/otea/commit/d641e4316037e9c272f917e339bcde3f78e09be9))
* Otea runs the checks the person accepted when an agent hands in ([021f88a](https://github.com/otea-dev/otea/commit/021f88a7fa262a07202b8caae7aa4d44d11e1e71))
* **paperwork:** a project made now says what Otea does before anything runs and once on the desk, in words that say what it is ([e1b211b](https://github.com/otea-dev/otea/commit/e1b211be3cbf8d6d95a8058d6f7e2a5184159c90))
* **paperwork:** a remote added after Otea first saw the repository is said where landing by Otea is turned on, with the tap that settles it ([ddbb41a](https://github.com/otea-dev/otea/commit/ddbb41af2b80fe47df7e8b2a41ab8d4f7dbc26d6))
* **ui:** Try again on an approved item Otea could not land, on the desk and the phone, with what happened after it, and no word of an agent where none is next ([cb3596f](https://github.com/otea-dev/otea/commit/cb3596f97c665eeba77cd92b4b0eac33ba875193))


### Bug fixes

* **assistant:** a message is read, heard and noted only once its words are written out ([76308c2](https://github.com/otea-dev/otea/commit/76308c28a652f942082a047b8267c4d3da406b31))
* **assistant:** the short view of an item says what blocks it, its parts and the person's notes ([3580d56](https://github.com/otea-dev/otea/commit/3580d56488869241c0ca25ec3653f785edbbfed0))
* **assistant:** the state view says the step and the fields by their names, as the page does ([36ebfd0](https://github.com/otea-dev/otea/commit/36ebfd00ec7aee2e13bab7b7d8aef1daf37ebbd6))
* **assistant:** the wait says where it runs, every say links the items it names, a request gets a lighter wake ([3f0d123](https://github.com/otea-dev/otea/commit/3f0d12323e3235d17eed7f5857893d7c2f3d1136))
* **boards:** tell agents to capture a fully loaded page, before and after the same way ([239654a](https://github.com/otea-dev/otea/commit/239654a8ffe131d9cfb1905cab9c42214df2161b))
* **checks,handoff:** the copy's entry in git is found through links and case, and a missing git identity is asked of git, never read from its words ([dd47832](https://github.com/otea-dev/otea/commit/dd4783217388b9f3846596f37ee31dcaa0e94330))
* **checks:** a check copy is taken away through no link, then git's entry of it alone ([b5a3ca3](https://github.com/otea-dev/otea/commit/b5a3ca38419239965063480b36c76d7382d3aeb8))
* **checks:** a hand-in with only the options of the one command and no --commit is judged for the checks too, over the command line and MCP ([15e1447](https://github.com/otea-dev/otea/commit/15e1447f2d0da43d4d6d8950755c90c22b87fdba))
* **checks:** a move into the review goes through the checks like a handoff, and a failed judgement of whether they are needed refuses with its reason ([28334d3](https://github.com/otea-dev/otea/commit/28334d3fe3cb4544c9b9a02a9f077a9b7cb89a34))
* **checks:** checks that cannot be matched to the repository refuse the handoff in plain words, and the review says the same ([c9c9242](https://github.com/otea-dev/otea/commit/c9c9242b1f6b2a31fe8e79a4fb85ded14ef0cb22))
* **checks:** every handoff of a branch is checked, each check is recorded as it ends, nothing outlives its process, and what is shown is text ([728a92b](https://github.com/otea-dev/otea/commit/728a92b478751b4b4bb2bad42af4b20fa50ae787))
* **checks:** nothing tells an agent to hand in in the background: the paused checks say the foreground command with a longer budget ([c0b9177](https://github.com/otea-dev/otea/commit/c0b9177e1d93ff9346eebf461ca2fbb63c8751ed))
* **checks:** the branch a handoff names itself counts when judging whether the checks apply ([f30c19b](https://github.com/otea-dev/otea/commit/f30c19b4d4e258b55270f7e4063c7f79f5a6a2b0))
* **checks:** the lock of an item's run is the landing's one, known by pid and start time with a beat, and nothing in a landing waits for it without end ([182ce7c](https://github.com/otea-dev/otea/commit/182ce7cd1d82c1638c83f43aab9a54ee7a514f00))
* **cli:** only the session guard takes the early process-table reading, and it is never read twice ([cdc26e3](https://github.com/otea-dev/otea/commit/cdc26e301f406a446393296cd6cff74d710b4ba5))
* **copy:** nothing of Otea's is in a copy's tree, what it lacks is said in one line, a stale install is not taken, closing never blocks the server ([97e6a49](https://github.com/otea-dev/otea/commit/97e6a49ee0643c0ba2fc63b9ad760242cc02e92c))
* **git:** no askpass program of any kind runs, and a repository that requires signed commits stops the merge Otea cannot sign in silence ([25b5fc3](https://github.com/otea-dev/otea/commit/25b5fc3f183ceef2717889463d3aea1bfca8869d))
* **git:** nothing Otea runs by itself opens a prompt (ssh in batch mode, the credential manager not interactive), and tidying never prunes worktrees that are not its own ([0018c8c](https://github.com/otea-dev/otea/commit/0018c8cac7e988db244c3850f55e79c1f25c4c23))
* **git:** the strict environment is Otea's own (the landing, the claim's fetch, the server's looks); an agent's git command keeps the one it had ([6218161](https://github.com/otea-dev/otea/commit/62181619db699a44f7727e554c1f398d0598b174))
* **guide:** a press on a button or link is never eaten by the guide's box; Triage's send-back box says what it does ([1ca1c48](https://github.com/otea-dev/otea/commit/1ca1c4808e2a724ac7b33a30a92f90862c33fd52))
* **handoff:** a plain handoff from a worktree that is not the item's copy is checked on its commit in a copy of Otea's, touching neither folder ([9d8649b](https://github.com/otea-dev/otea/commit/9d8649b82d3ecfd54520a4bfc25e13c17d70e96c))
* **handoff:** the commit and the push end their whole tree at the limit, the base is the first one the repo has, and the tests follow main ([7e0d99d](https://github.com/otea-dev/otea/commit/7e0d99d6cdb08607ac4cefb1e13c33511f9de91d))
* **land:** a computer whose git has no identity is landed on, and a handoff that cannot sign its commit says so plainly ([9fbec1a](https://github.com/otea-dev/otea/commit/9fbec1a017ce110a75e96eb7b5a0f71f7dd0edff))
* **land:** a holder looks that the repository lock is still its own before each push ([5ef762f](https://github.com/otea-dev/otea/commit/5ef762f8dc38a2cb11d6c499261f25c1a3316631))
* **land:** a landing is judged again right before each push, the gate goes before the branch's push too, and a push the remote took after a send-back is told on the item and in Your turn ([5a48a4e](https://github.com/otea-dev/otea/commit/5a48a4e9804003f4758c3fb32eec07730abcf528))
* **land:** a push the remote surely refused leaves nothing that says Otea was pushing it, and a merge no check could run on is told to the person in plain words ([f5fec7c](https://github.com/otea-dev/otea/commit/f5fec7c64897f97efede98b0376983ec132c830e))
* **land:** an agent's otea land is a look and never resets the waits for the remote ([bb49083](https://github.com/otea-dev/otea/commit/bb490836345cf579b4c2fdb057214511b910cb58))
* **landing:** a Rama changed after the handoff is said as that, and the two stops that leave the land step to an agent say what the item is left in ([f1ada62](https://github.com/otea-dev/otea/commit/f1ada62cee2b5e149a3931d1d20ca7bd4644d355))
* **landing:** words that say only what is true, git that did not answer is not a branch that is gone, checks wait for the chain of merges, a busy second landing leaves the running row ([f1c2103](https://github.com/otea-dev/otea/commit/f1c2103c7de15717e3db4de6c2865aed7b5765eb))
* **land:** landed is said only after reading the base, what lands is what was checked, and a kill at any step is read again ([e4dc52c](https://github.com/otea-dev/otea/commit/e4dc52c30f07bf39f0ce61cf6c6a29ac713dfcc8))
* **land:** one landing per repository by pid and start time, taken over by rename, with an end to the wait ([73240b4](https://github.com/otea-dev/otea/commit/73240b446c9b53cb07a77ae21284cc408d1b67d5))
* **land:** the branch that goes up before main is the approved commit or a chain of merges of the base into it, nothing else ([cececb1](https://github.com/otea-dev/otea/commit/cececb1ee05bc92d860d93a7046be831a5c9ea79))
* **land:** the hold Otea takes to land is no agent's: a hold that ran out is a landing yet to do, never an agent gone quiet ([821abb5](https://github.com/otea-dev/otea/commit/821abb5bd74e2aefac7d1430b8eeb95d420473a6))
* **land:** the landing's liveness and the repository lock read a process's start by the one judgement of start times ([560e2b6](https://github.com/otea-dev/otea/commit/560e2b66fd55e3c36c83c0738aa3109fd86fab99))
* **land:** the landing's test seams are put in by the tests' own entry, never read from the environment by the product ([f699856](https://github.com/otea-dev/otea/commit/f699856912f5e863833a04d2769b733e6ccc7863))
* **land:** the repository lock reads the contention of Windows as contention, and its tests no longer depend on timing ([87b8507](https://github.com/otea-dev/otea/commit/87b8507b7dcf484785be1a89c4f93c15b47e0465))
* **land:** what is already in the base closes as somebody else's push only where it is what was approved, else it goes to the person, and the branch's push is judged first ([d9b3605](https://github.com/otea-dev/otea/commit/d9b36058f7648bad88123da0640df3cae7f8a78e))
* **land:** what waits for the person counts for them on every surface, what waits for the remote is Otea's, and the server lands on its own clock ([568b7d4](https://github.com/otea-dev/otea/commit/568b7d426d971f28accf6d16769e7067e7d784f3))
* **land:** why Otea stops is a key with its facts, said in each surface's language; a remote that does not answer is asked after longer each time ([a7954f3](https://github.com/otea-dev/otea/commit/a7954f3cef361ee705871688c46bebb43b7fa368))
* **measure:** a wake that quotes the message is not one that carries it ([488b23c](https://github.com/otea-dev/otea/commit/488b23c71bcec4ef1f2926174242536327139e46))
* **measure:** Linux reads the packages from the container's own disk ([3fbd54d](https://github.com/otea-dev/otea/commit/3fbd54d38dad86eaa4e4c9e2279ffeccffc078eb))
* **migrations:** the otea rename opens every database: the append-only profiles are carried by new rows, a taken name gets a free one ([e7e7137](https://github.com/otea-dev/otea/commit/e7e71370da2b1cfd5f3224ddb30489903b209551))
* **paperwork:** choosing the agent is an answer, so the offer never comes back by itself ([d26dcb0](https://github.com/otea-dev/otea/commit/d26dcb02b60e2d627402795eff996fcbe305c863))
* **repos:** confirming a remote added later as the same project is refused to an agent ([a12a88e](https://github.com/otea-dev/otea/commit/a12a88e1071cb98798b9e894c871e63e4594466b))
* **repos:** removing a repo and registering one are the person's, an agent only reads or renames ([a62ec8f](https://github.com/otea-dev/otea/commit/a62ec8fe052c5aa2be6b69336064d8955a298da5))
* **review:** Devolver sends the item back from the reader, and its box says what the press does ([35ceb5e](https://github.com/otea-dev/otea/commit/35ceb5e6427f9c4e2456b4d135ceda54640b6130))
* **review:** the review says when Otea ran no check and why, what it does not see, and the dependencies changed; a first run that fails is told to the person; no agent is asked for beside an approval Otea lands ([7426e9c](https://github.com/otea-dev/otea/commit/7426e9cfa832ff7d8c6b20fb77ef02b28a295fb5))
* **studio:** the board's summary in paragraphs, a title and hint over the steps, the item bar fixed in place, air in what the agent reads ([adcc2e7](https://github.com/otea-dev/otea/commit/adcc2e702dccd800227775008c9ea5a98e7a1914))
* **tidy:** the sweep at the server's start runs only where the setting is on or a copy marked by Otea is there ([d48cba6](https://github.com/otea-dev/otea/commit/d48cba6f181f823f4d4dff733f1a246c443e4ab2))
* **toast-check:** the send-back probe matches a title as plain text ([51eeb4f](https://github.com/otea-dev/otea/commit/51eeb4fd66b6e304137697259bd6e0dd9bdb5934))
* **ui:** an approved item that waits for the person says why, and the sentences about Otea adding it say what happens in plain words ([55a1c04](https://github.com/otea-dev/otea/commit/55a1c0472cd424f0f39e5f4f4f86e77363215125))
* **ui:** closing an approved item that was never added to the project says so in its button ([ecdb8ca](https://github.com/otea-dev/otea/commit/ecdb8ca9cd6049a6a4eee4a7d881a848f729a1d6))
* **ui:** plainer offer and remote note, phone Approve says nothing of listening when Otea adds it, reasons carry no retry tail ([eddf191](https://github.com/otea-dev/otea/commit/eddf191d6879de9cdb8bfc4b2da7eadd6f139962))
* **ui:** the count of items waiting for an agent leaves out what Otea holds or retries and what waits for the person ([df6c9d7](https://github.com/otea-dev/otea/commit/df6c9d764a41807a22a6a832178b79d87e2ee200))
* **ui:** the first note of a new project is a card in the page's flow, covering nothing, and the guide waits for it ([c195499](https://github.com/otea-dev/otea/commit/c195499f7547223859cf8ead9d401609175f45e6))
* **ui:** the offer says what it would do whole, the second setting keeps its distance, and a landing Otea gave up is no longer said to be Otea's ([f52f803](https://github.com/otea-dev/otea/commit/f52f803c0d36b9974deb1eacb0e17b09e95be2cd))
* **ui:** the phone has Try again too, and the branch line of an item waiting for the person says so, never that Otea adds it next ([d6f822d](https://github.com/otea-dev/otea/commit/d6f822d2225e55fbf19547372e10b2ada17bc14b))
* **ui:** the reasons say what happened and what to do in plain words, the exact facts behind Technical details; the setting moves to This project; each tap stands under its own words; whats-new says Te toca ([7b992fb](https://github.com/otea-dev/otea/commit/7b992fbf8d125d67187979099132ac0a02be0a9e))
* **wait:** the assistant's wait ends when its project is deleted, and its look keeps the poll's pace ([b1a4c4f](https://github.com/otea-dev/otea/commit/b1a4c4f49a57275f115284afaa849b7547f3a52b))
* **wait:** the watcher is a hint, the poll bounds every look, and the tests hold on every platform ([12137a1](https://github.com/otea-dev/otea/commit/12137a15bde6eff3ecad961c6bcb728a94d5356c))
* **words:** the help of checks propose, the init line and the comment of the landing say what is true ([1013b26](https://github.com/otea-dev/otea/commit/1013b26eaa544d75161e89fe7c25810c174eac44))


### Performance

* **cli:** the assistant's own commands read the process table while they load ([b1fa455](https://github.com/otea-dev/otea/commit/b1fa4558e12786224cc2be995a3d37063fd227e8))
* **wait:** a commit by another process is found when the database's files change, not at the next poll ([5f865e8](https://github.com/otea-dev/otea/commit/5f865e84f13358ac3ea0b45149b1140b40211fb5))

## [0.20.0](https://github.com/otea-dev/otea/compare/v0.19.2...v0.20.0) (2026-12-20)


### Features

* **assistant:** the connection stands alone, in three steps, and the buttons say «Conectar asistente» ([d441f3b](https://github.com/otea-dev/otea/commit/d441f3bbc2ce444cdf817a798515fbd926a93956))
* **server:** send the built scripts and styles compressed ([7d679bb](https://github.com/otea-dev/otea/commit/7d679bb180c9021bfb7fd600d0c1d4dd7ec067db))
* **update:** a button to look for a new version, and a quiet line when one is ready ([c094081](https://github.com/otea-dev/otea/commit/c0940815c9dcb65a44278b997011d33c5c73fd6c))


### Bug fixes

* **assistant:** the third step waits until a connection, the buttons say "Conectar" only of what is known ([954d65b](https://github.com/otea-dev/otea/commit/954d65b3db137ff6a8ded18ba4a804e5fa7ac74b))
* **gates:** an Undo is no handoff, so what the person approved is still the tip they looked at after approve, Undo and approve again ([b95a605](https://github.com/otea-dev/otea/commit/b95a605b7deb876af0c5d117671cfff2eb5d2f27))
* **guide:** the mark in the box stands in its line, with less motion too ([786dbb7](https://github.com/otea-dev/otea/commit/786dbb7e04a452c0f2b113ede7b2cf845dc5dd0a))
* **i18n:** «e inicia», not «y inicia» ([7a8dc58](https://github.com/otea-dev/otea/commit/7a8dc58e9aeac042a186b16d11c0f458af0c12ef))
* **i18n:** the Spanish of the guide and the pages has no words of one country ([dc5991e](https://github.com/otea-dev/otea/commit/dc5991efbf680a3154f19c130b40437620d807d4))
* **phone:** the installed app reaches the server's version by itself, and says so when it has not ([be23616](https://github.com/otea-dev/otea/commit/be23616b9b6bd6e681d2638f555ff88dab173982))
* **phone:** the installed app's navigation bar follows the phone, and the status bar the theme chosen in Otea ([bce1d2a](https://github.com/otea-dev/otea/commit/bce1d2afa343fefc894737140c58d8bb81b70d98))
* **phone:** versions are kept and dropped by when they began, old pages keep their files, Update now never says what is not so ([cbad013](https://github.com/otea-dev/otea/commit/cbad0130767559fc8153d108154c02e445bb09e1))
* **ui:** a model's name in Rendimiento is never cut; the headings give way instead ([7b1ff0f](https://github.com/otea-dev/otea/commit/7b1ff0fc97286af88ae52ae7de50b9b8a8099127))
* **ui:** a phone without its PC no longer says the assistant works on what it kept ([78289e2](https://github.com/otea-dev/otea/commit/78289e280c7eba56eb07625a104c4b9a95e6d6fc))
* **ui:** one column, one right edge on Configuración, Preferencias, the Guide and Studio's home ([a5d795c](https://github.com/otea-dev/otea/commit/a5d795c2d6685bbcc3458b58cbb6edd22ac64849))
* **ui:** Rendimiento and the other pages end at one right edge; the meter is one cell ([651dfd9](https://github.com/otea-dev/otea/commit/651dfd9851f0192df82ce7c82c63f538e4fcdbd3))
* **ui:** Rendimiento says the models do about the same when their figures round alike ([b33100f](https://github.com/otea-dev/otea/commit/b33100f8c40e526dd92812e6210ea3e0e8b30cd6))
* **ui:** Rendimiento's headings stay on one line from a 1100 px window up ([f9277b8](https://github.com/otea-dev/otea/commit/f9277b83c08007129254ba967cde418eca3430ec))
* **ui:** the desk's floating button stands its mark on the round end's centre ([08277b2](https://github.com/otea-dev/otea/commit/08277b29b69bbc00803acb6b4fa5ca3555530b59))
* **ui:** the folded rail shows its rounded shapes and counts whole; Rendimiento's bar is 100 px; the agent's note ends at the sheet's rules ([aca0c74](https://github.com/otea-dev/otea/commit/aca0c74760d1d73e7c93f03af60a4e5bdbe78f76))
* **ui:** the phone's head has air, equal top pills, a lone-turning chevron and a centred mark ([2d179c3](https://github.com/otea-dev/otea/commit/2d179c36749fc5c63dedb8705ad5b09c0fec66d4))
* **ui:** the rail's icons share the strip's axis ([395b683](https://github.com/otea-dev/otea/commit/395b68312842cf0090d06767179322f8b8b872b7))
* **ui:** what waits for you lies between the lanes, ending where your messages end ([0d300b5](https://github.com/otea-dev/otea/commit/0d300b54d2f7dff151717cb20019480538f40c8d))

## [0.19.2](https://github.com/otea-dev/otea/compare/v0.19.1...v0.19.2) (2026-12-20)


### Bug fixes

* **assistant:** the words a person adds to an option are always taken, and a refusal is said in their language ([c2ede61](https://github.com/otea-dev/otea/commit/c2ede611c9ef354351211d5d03de76856c2af174))

## [0.19.1](https://github.com/otea-dev/otea/compare/v0.19.0...v0.19.1) (2026-12-20)


### Bug fixes

* **agents:** an agent hands in and asks where it reads the answer, and only the wait goes to the background ([2350318](https://github.com/otea-dev/otea/commit/23503189c54778f27cee7675941f23d701465957))
* **agents:** the Spanish worker text keeps its size ([c081487](https://github.com/otea-dev/otea/commit/c0814877d3f82cde5b4124d604b1a0aa0afabfb0))

## [0.19.0](https://github.com/otea-dev/otea/compare/v0.18.0...v0.19.0) (2026-12-20)


### Features

* **assistant:** the assistant no longer explains Your turn and approving: the screen's guide does ([5b8c7f8](https://github.com/otea-dev/otea/commit/5b8c7f8997a5793d993395da5f7668229dc5f741))
* **guide:** «Mostrarme dónde» is shown whatever the guide says and counts as seen ([4f24946](https://github.com/otea-dev/otea/commit/4f2494623a951c21a54144c692b1499cfc254bf7))
* **guide:** the agents come after the conversation only with Seguir, else at the first board; the assistant no longer repeats what a board is ([a710e09](https://github.com/otea-dev/otea/commit/a710e0918a0eb8b1a77c309cdfca0b7ad72226ee))
* **guide:** the eight other moments, the review's findings on the first, and the way the desktop app tells the window closed to the tray ([36cf3ce](https://github.com/otea-dev/otea/commit/36cf3ce96cbd2a01d1da757c1d6972b29de7eb91))
* **guide:** the engine tells one moment at a time, once, when its thing is in play and in sight ([52262d4](https://github.com/otea-dev/otea/commit/52262d46415d117d075b0d617194fd21690544be))
* **guide:** the guide's page, its entry in Preferencias and the key ? ([cb1699f](https://github.com/otea-dev/otea/commit/cb1699fd9f07cdea2b96d10efb42b0da6be5c323))
* **guide:** the page without an assistant takes the simpler words, and the phone card yields to the first task ([434899a](https://github.com/otea-dev/otea/commit/434899a15a4a9d3a41edfd0bcb9477bf3b9a129f))
* **guide:** what the person has seen of the on-screen guide is kept for this computer ([8fb118a](https://github.com/otea-dev/otea/commit/8fb118aefbc71ba4cb20b5de5630920a130791ea))


### Bug fixes

* **assistant:** the phone's sentence in the first answer stays only where no desk has looked, since the screen says it ([77e3d43](https://github.com/otea-dev/otea/commit/77e3d43621ad272b9d356ce095a53e89b691b4ef))
* **desktop:** the tray is spoken of only where the system surely has one, and closing it is a unit of its own ([34fdb42](https://github.com/otea-dev/otea/commit/34fdb42b297943e5ae054cf30181ba012ae02eff))
* **guide:** a claim only holds a moment; it is seen when the box was really up, and the history is read once for each project ([34f15ba](https://github.com/otea-dev/otea/commit/34f15ba0faa26e1609d1c6ed5bc74f5af779fb25))
* **guide:** the page's way back is a plain link, and the lane is a named section ([a48f2c4](https://github.com/otea-dev/otea/commit/a48f2c44a224057601fa6accbfa1eaf8816d43f8))
* **guide:** the tray's drawing goes with its box; days waiting, send-backs, lanes, gone agents and the draft are read as they are ([228e585](https://github.com/otea-dev/otea/commit/228e585ea7080f72b8546bcc5116437ef82391c5))
* **hablar:** one list of what the person scrolled with, read by the foot-watch and the dots bar ([a4ac1d9](https://github.com/otea-dev/otea/commit/a4ac1d9f5f0754ae5225af9da8e152f2b9dc9ae4))
* **phone:** a sheet whose page is gone finishes no close ([6456ead](https://github.com/otea-dev/otea/commit/6456eada56a39b961beaea3df4801c0cb588aad6))
* **ui:** closing a card while reading higher up no longer throws the conversation to its foot ([8a6742c](https://github.com/otea-dev/otea/commit/8a6742c5282dbdb644ce577c014f9868edb60d15))

## [0.18.0](https://github.com/otea-dev/otea/compare/v0.17.0...v0.18.0) (2026-12-20)


### Features

* **agents:** a short worker text, one start, and next says the one command ([f681955](https://github.com/otea-dev/otea/commit/f681955346523b9e523d8586b3b5a1896f380d3f))
* **handoff:** hand in with one command, no checks by Otea yet ([f83b2b6](https://github.com/otea-dev/otea/commit/f83b2b6eb8ba1293a38658a88c5281ee900c190a))
* **wait:** otea wait &lt;id&gt; waits for one item and for nothing else ([0605fba](https://github.com/otea-dev/otea/commit/0605fba091920b3fe3f3f31c5c6dc121b6874834))


### Bug fixes

* **agents:** in the background the wait carries no --timeout ([2a5acdd](https://github.com/otea-dev/otea/commit/2a5acdd44752e820c4d596b573b5be56fbdfe415))
* **agents:** the text asks for a foreground --timeout and for the caption of an output ([6fa0aa9](https://github.com/otea-dev/otea/commit/6fa0aa9bf52b0cc447640a01e27c991d372c3987))
* **cli:** a server that failed to start is ended through its handle, never by an id that may be another's ([8a8cb99](https://github.com/otea-dev/otea/commit/8a8cb996592d0a51ba3fc38d0ee8164e871ec83c))
* **cli:** on Linux a node program is known by its command, where the system calls it MainThread ([ad8106e](https://github.com/otea-dev/otea/commit/ad8106ee44ca707a9d74ebc600828450ab1c1698))
* **cli:** the help line of handoff, the tests of the old words and the budgets of the new ([ad960e4](https://github.com/otea-dev/otea/commit/ad960e44019e16772176e3bd300676bdee8d43c0))
* **cli:** the notes of a harness that could not be read are taken away once they say nothing ([841abdc](https://github.com/otea-dev/otea/commit/841abdc9b972b5a36349e0a0d1cb0f9401cdc21a))
* **handoff:** --commit acts only in .otea/worktrees/&lt;id&gt; of the main checkout, with no link on the way, on a branch no other open item names ([a544499](https://github.com/otea-dev/otea/commit/a54449901f24223d9efe3f5a7afe17a2f8e6e4c4))
* **handoff:** --commit takes an optional message like merged's --commit takes a value; the person's words in a wake stay as typed over MCP ([f35855b](https://github.com/otea-dev/otea/commit/f35855baa1e1aa07350364f7eb7378d9c93211ae))
* **handoff:** run again after the person answered, nothing is handed in a second time and their answer is given ([d20739d](https://github.com/otea-dev/otea/commit/d20739d13cb36bfd2fe1ba11743074828f91858e))
* **handoff:** secrets by name in one shared list, paths taken literally, a changed submodule left out and told ([06a9ec7](https://github.com/otea-dev/otea/commit/06a9ec7c71efcbe60676c2f316d6ac59f15bfae8))
* **handoff:** the one command acts only on the item's copy, refuses first and is safe to run again ([584e47d](https://github.com/otea-dev/otea/commit/584e47db8e28db0d63c5208899d803ffe78f4d8f))
* **handoff:** what only the record refuses comes before the commit, a refusal after says what was done, one diff stands after a killed run ([135250b](https://github.com/otea-dev/otea/commit/135250bed52c9b00aa8a05099ef1c8fd6e2a4e26))
* **help:** the true limit of a wait in the help of handoff and ask, within the token budget ([19377bd](https://github.com/otea-dev/otea/commit/19377bdc74189b55bd679ffa445c509694af0529))
* **next:** the one command is told only to an agent that started the new way ([014aaa6](https://github.com/otea-dev/otea/commit/014aaa6c92cde6cb62135c9bf90ce7ca43cdb6c6))
* **next:** the one-command line says an attach may name its part ([4ad9376](https://github.com/otea-dev/otea/commit/4ad9376fbb7cb02426cd78dff4ef7f500cc016ca))
* **wait:** a wait of hours ends with a true message and the command to wait again when the project is deleted, migrated by a newer Otea or unreadable, and lets go of a project that was deleted ([30655ea](https://github.com/otea-dev/otea/commit/30655ea9466f454e0062a25ac99c3a48a1fc7dc6))
* **wait:** a wake says what happened, a refused claim is said, and a verified session may wait for hours ([af25cdc](https://github.com/otea-dev/otea/commit/af25cdc97e5dae1cfb4d226971d5793e98c00fee))
* **wait:** an agent has one wait at a time: the newer ends the older and says so, and the row is the newer's ([639a1c8](https://github.com/otea-dev/otea/commit/639a1c81d091b8dfe9418304337facf52756b14d))
* **wait:** only a wait that beats ends an older one, and a clock set back does not put off the looks ([a69b5da](https://github.com/otea-dev/otea/commit/a69b5da06f269e0871f48ae456313a98cb23729c))
* **wait:** the 12 hours go only to an agent that started the new way, and the help says the true limit ([b782245](https://github.com/otea-dev/otea/commit/b782245a17cfd2169049ec405bc3bd65c747ae23))
* **wait:** the assistant's waits keep their own rule: the one wait at a time is for the other agents ([fc0dbfd](https://github.com/otea-dev/otea/commit/fc0dbfd6f2a7921bf9f194e01a18477b6212428e))
* **wait:** the session's watch knows another process by the one judgement of start times ([b991845](https://github.com/otea-dev/otea/commit/b991845c83e9df307bf3886bfa65b890679ad21e))


### Performance

* **wait:** a wait of hours judges its item only when something it reads moved, looks once a minute while it waits for the person, and asks the system for its session's start once in five ([1c9ee04](https://github.com/otea-dev/otea/commit/1c9ee048774313ac300051589970f78a8b97e903))

## [0.17.0](https://github.com/otea-dev/otea/compare/v0.16.0...v0.17.0) (2026-12-20)


### Features

* **assistant:** ask once whether the person reads code before recommending a code board; the phone sentence names the phone button ([58e3ae2](https://github.com/otea-dev/otea/commit/58e3ae2961de48d4d0be7111b2bd01743f32ec13))
* **assistant:** the greeting also says what a board is, that it can change, and that sending back opens a round ([a032bae](https://github.com/otea-dev/otea/commit/a032baebbc1e9fd3e38bd84c5b1bbcc6921c164d))
* **assistant:** the greeting and the onboarding say what Otea is for, in a text that does not grow ([1637629](https://github.com/otea-dev/otea/commit/16376296eb22c39831c1bb866660a8b066c2c592))
* **cli:** otea board says when a draft waits, and the refusal of a first request says to tell the person ([eb4614a](https://github.com/otea-dev/otea/commit/eb4614af872f2a608b26cd2f964d1e9e4648a409))
* **docs:** npm run docs:images makes every picture of the docs, and a look at the desk in each size, theme and language ([522f6e5](https://github.com/otea-dev/otea/commit/522f6e5c2936583730ed9c4727c1f2c99c194130))
* **docs:** the stills of the docs are made from the real desk with one script, and the pictures check for anything personal ([9363cb8](https://github.com/otea-dev/otea/commit/9363cb822e0041a6b41f492ff2fd6f2478c780e3))
* **phone:** the desk says there is a phone when it serves, from one reading ([099ecf4](https://github.com/otea-dev/otea/commit/099ecf4a18ad97fc7f291e031244682900ed805f))
* **ui:** the conversation keeps half of a short phone page ([d3f0165](https://github.com/otea-dev/otea/commit/d3f0165b7926980d9d34f14480ea97aa765b0b66))
* **ui:** the conversation's lanes together or apart, with a button that drags yours across ([0a883ee](https://github.com/otea-dev/otea/commit/0a883eeba2014142f32f69219c5e7d6d70af28c0))
* **ui:** the desk's scroll bar of the ground's dots, in the conversation ([a218465](https://github.com/otea-dev/otea/commit/a2184653c685a5bf0fd3be74b4024469aac04925))
* **ui:** the dots bar on the activity drawer ([416630e](https://github.com/otea-dev/otea/commit/416630e3f2575a082041e4bf42eb789936d7d6f6))
* **ui:** the dots bar on the list of topics ([949ff1f](https://github.com/otea-dev/otea/commit/949ff1fd2b3c9ce90410ece1678967a14ea9e94c))
* **ui:** the dots bar on the main pages (Your turn, boards, Preferences, Studio, Triage) ([78a7087](https://github.com/otea-dev/otea/commit/78a70870df17ef1b03b7c37ca7bfef18b43dd571))
* **ui:** the dots bar on the page of an item ([76ea9b7](https://github.com/otea-dev/otea/commit/76ea9b74ad48f322ef146cce4128b720b34f6629))
* **ui:** the dots bar on the preview beside Studio's editor ([f3204da](https://github.com/otea-dev/otea/commit/f3204da3c4f34a4e338c28a4dc25f15ac6fdd324))
* **ui:** the phone's box has one «+», and attach, topics, jot and the suggestions are its menu ([f625663](https://github.com/otea-dev/otea/commit/f6256636d18584e5200d5a9a6ffb2ade22ff4860))
* **ui:** what waits in other projects is a count in the project's button, not a line in the bar ([fef07f1](https://github.com/otea-dev/otea/commit/fef07f12c6ae18b7ed7ae1bc9ac997a1ade41f07))


### Bug fixes

* a session whose process could not be read is not taken for one that ended ([c20b643](https://github.com/otea-dev/otea/commit/c20b64330048331b480edf79411922886abc6797))
* a start the system did not give twice is not asked for again for a minute ([70d9f5b](https://github.com/otea-dev/otea/commit/70d9f5b43f82233e36c16a17d7c0b45c0da58a7e))
* **assistant:** the text says --returned in the first question, once a session in the terminal, and a space in rule 4 ([13d81b2](https://github.com/otea-dev/otea/commit/13d81b2767d1f4e6d428bf35901f7ba4afb7dc8b))
* **assistant:** the wait says to make the first request when the first board is published ([e5fe60b](https://github.com/otea-dev/otea/commit/e5fe60b603f012761b7ab9c16f44ccd13943f42a))
* **cli:** a start time that did not come never reads as another process or as none ([e86d2b4](https://github.com/otea-dev/otea/commit/e86d2b49f24470cf311dd51c7bd4d93b89175880))
* **cli:** otea board says Your turn of a draft only where the rule that counts it puts the draft's request ([68a7860](https://github.com/otea-dev/otea/commit/68a786091eee2051ba53a753ecd695889e023e30))
* **phone:** nothing after the create may fail it, notices are promised only as possible, the desks read the transport ([e7be24b](https://github.com/otea-dev/otea/commit/e7be24b3e4fbe18c36c4dc451482466bfb1869ba))
* **ui:** a box that carries the dots keeps the width it had; only the thread takes its bar's room into its padding ([1b039d9](https://github.com/otea-dev/otea/commit/1b039d97e1cd7f8d951ca53bc7b7ac178323ffd2))
* **ui:** a jump to a turn or a question lands under the block over the thread, not behind it ([1353c72](https://github.com/otea-dev/otea/commit/1353c722d686323dd4c6fb86789c50ced1155778))
* **ui:** a page that springs back from its end or its start does not bring the top back ([72a7d27](https://github.com/otea-dev/otea/commit/72a7d27cc79a11b5f66deeac069a1a9cfef91592))
* **ui:** a run ends when the thread is gone, lights only the true last message, copies what is typed and ends on a change inside ([37dafe6](https://github.com/otea-dev/otea/commit/37dafe6a02a096696bda6b3c84065efedc37cd7f))
* **ui:** a storage that reads and does not write keeps the choice in memory ([a077702](https://github.com/otea-dev/otea/commit/a077702cd38f18eacbf82241d48df7f42f8115b3))
* **ui:** a view written to text draws no scroll bar ([a04eea9](https://github.com/otea-dev/otea/commit/a04eea9d8836d16b94c7afcece1d3cd2f1fff849))
* **ui:** the bar's peek dies with it, its box keeps the native bar off until it has left, and it rests when nothing moves ([c0dcd71](https://github.com/otea-dev/otea/commit/c0dcd71e3ba1ccd27aa5c7a27622c1978818f6a2))
* **ui:** the phone note is read from the store again before it is written, needs an agent for its first moment, and is put away by its pairing ([eb19ded](https://github.com/otea-dev/otea/commit/eb19dedeb41a93c45c3cf7087cd4cb23574c5338))
* **ui:** the phone note lies in the thread's column, on the strip's edge, and gives its buttons a line when the list is narrow ([1ffda92](https://github.com/otea-dev/otea/commit/1ffda921bb76516a2acaec363d8b95265b6a0418))
* **ui:** the phone note stands over the queue of Your turn, where the person looks first ([262c886](https://github.com/otea-dev/otea/commit/262c88643e124fccc51fc44031ba1cebf3a41ed1))
* **ui:** the rail's foot keeps its word whole beside the phone's door, and the docs say notices need turning on in the phone ([5883477](https://github.com/otea-dev/otea/commit/5883477884182216ae9fddf53243fa549788bd6b))
* **ui:** the room sheet leaves a reply's tail alone, keeps the keyboard's line in sight and goes by the screen, not the height ([15ded73](https://github.com/otea-dev/otea/commit/15ded733c7bcdf1089d26dda7b34b8fb682b43c8))
* **ui:** with the rail folded the gear, the phone's door and Preferencias stand in the strip, not in the clipped rail ([eb57ad4](https://github.com/otea-dev/otea/commit/eb57ad457cdad2c34859dc5ad63ab77aef7dc729))

## [0.16.0](https://github.com/otea-dev/otea/compare/v0.15.2...v0.16.0) (2026-12-20)


### Features

* **desktop:** add Otea to the applications menu from an AppImage, with its undo ([dbbac88](https://github.com/otea-dev/otea/commit/dbbac88eae70668526bf7170340f147b79935432))
* **desktop:** zoom the window with the keys, the wheel and Preferencias ([e9feeb3](https://github.com/otea-dev/otea/commit/e9feeb33f5588f1ae003d6aca4450286b3567a77))
* **phone:** say on Linux that a firewall may hold the phone back, with the real port ([0b96fce](https://github.com/otea-dev/otea/commit/0b96fcef4df795557527f3c4fafe4592e00d10bf))


### Bug fixes

* **desktop:** the menu entry follows only a rename or a file that is gone, is offered with the window in sight, and says what is true ([886d813](https://github.com/otea-dev/otea/commit/886d813bf31a2730b1c29124094164a1d64a7616))
* **notify:** what is new reaches the person within about 20 s ([2a10ad3](https://github.com/otea-dev/otea/commit/2a10ad389f56d5ab460c63df30432657c9d1d547))
* **phone:** the firewall look opens no console window ([2b673fe](https://github.com/otea-dev/otea/commit/2b673fe899cc50319296683540583137059df390))
* **phone:** the server asks the firewall without blocking and keeps it five minutes ([4c4d89c](https://github.com/otea-dev/otea/commit/4c4d89c76e640a1d1b42856b1e813f21472f540f))

## [0.15.2](https://github.com/otea-dev/otea/compare/v0.15.1...v0.15.2) (2026-12-19)


### Features

* the board says how long a holder known only by its session gave no sign ([15f1855](https://github.com/otea-dev/otea/commit/15f18559ccbc870ed39f41353a5ded01dcc0f27f))
* the worker asks and waits, follows the project's rules; the assistant looks at a returned worker's item ([26be2b3](https://github.com/otea-dev/otea/commit/26be2b3c7486c46a18c60e409eb20164c3e8bf0a))


### Bug fixes

* a holder the assistant asked for keeps its item in silence, told of the question or not ([61292b4](https://github.com/otea-dev/otea/commit/61292b486cef623a8613f596c14c96dc91f809fe))
* a wait that ended is no wait running when the person answers ([a025267](https://github.com/otea-dev/otea/commit/a025267c87994c1ed00c1e4e35f8ec34bcda9700))
* a wait that returns a note of the person records no delivery of an answer ([d6b24cb](https://github.com/otea-dev/otea/commit/d6b24cbd1ef69232b54948dad3310bfe044e76c4))
* an answer for a live holder keeps its item, and what Otea says of it is what it knows ([cad224b](https://github.com/otea-dev/otea/commit/cad224b7213a5159ba357740b44c692c52809a21))
* an answer nobody read goes back to the queue and the assistant is told ([dee6b8e](https://github.com/otea-dev/otea/commit/dee6b8ee9ca24000f6747fee0aab7bc79dcb8054))
* an answer waits for an agent that may be alive, and an item is freed once ([48e0597](https://github.com/otea-dev/otea/commit/48e0597502e434f6e0ddfd35913a38d420cddce7))
* **ui:** the desk judges no unread answer with a window of its own ([b40f064](https://github.com/otea-dev/otea/commit/b40f064774ba940c69ce9a6a57febe8fb60862ec))


### Documentation

* the date of 0.15.2 ([0efa7e4](https://github.com/otea-dev/otea/commit/0efa7e4008752c6e7b106457662ba13fe480252e))

## [0.15.1](https://github.com/otea-dev/otea/compare/v0.15.0...v0.15.1) (2026-12-19)


### Bug fixes

* closing an item never empties a folder its worktree was linked to ([70dd813](https://github.com/otea-dev/otea/commit/70dd8139ae02f8177020db18cbc60cbf6696ee6e))

## [0.15.0](https://github.com/otea-dev/otea/compare/v0.14.0...v0.15.0) (2026-12-18)


### Features

* **assistant:** a new project starts by agreeing how to work ([0a5df66](https://github.com/otea-dev/otea/commit/0a5df6650067aea3d4d2d59eb4de184b182c0cb4))


### Bug fixes

* **assistant:** only the first publish of the first board wakes it, and a note or a part is told its own way ([00581d2](https://github.com/otea-dev/otea/commit/00581d26e5dcd66e36914be1e6aaf91115fb1057))
* **assistant:** the board that waits is told once ([7d6b986](https://github.com/otea-dev/otea/commit/7d6b9864b79bf11617e6af509ac8d4f88acf5e7e))
* **assistant:** the first boards of a project wake it when a set is published at once ([c4395d5](https://github.com/otea-dev/otea/commit/c4395d52f2910b4b1c696e8c097b60e254f51592))
* **assistant:** the guide says it within its token budget, and the refusal says the rest ([a067b6c](https://github.com/otea-dev/otea/commit/a067b6c6f5ccc023127f612945bd6f629db57118))

## [0.14.0](https://github.com/otea-dev/otea/compare/v0.13.0...v0.14.0) (2026-12-18)


### Features

* **boards:** approve a drafted board from the phone ([5702e70](https://github.com/otea-dev/otea/commit/5702e707232dc9a952a688affc8bc1599c9bd094))


### Bug fixes

* **cli:** a harness id that runs as another process is no session that holds the role ([92d19c6](https://github.com/otea-dev/otea/commit/92d19c6c0452a2c671276174a31e37a2b8594314))
* **cli:** an ended session's id that runs as another process holds no name ([17b42b9](https://github.com/otea-dev/otea/commit/17b42b935c79799c5edd33e95a1afd85aff8afab))
* when a process started is read whatever the person's language ([8c87a93](https://github.com/otea-dev/otea/commit/8c87a935e4fb624a6a1aeb7816998fd6c68639c2))

## [0.13.0](https://github.com/otea-dev/otea/compare/v0.12.0...v0.13.0) (2026-12-18)


### Features

* **topics:** one quiet line says the older conversation is being sorted ([f3298bb](https://github.com/otea-dev/otea/commit/f3298bb10887f5a21188b107003100320d72651a))


### Bug fixes

* **ui:** a topic barely taller than its pane stays at the top when gone up to ([edd7004](https://github.com/otea-dev/otea/commit/edd700461a6406dfa1f81b9c691e3fcbb69b6420))
* **ui:** the arrival at a linked turn keeps its own margin ([241b1b0](https://github.com/otea-dev/otea/commit/241b1b0c667131e5274e72fd5311b4953442e205))
* **ui:** the months over the topics never lie over each other ([1f316c1](https://github.com/otea-dev/otea/commit/1f316c1f6702feb4b0ad0f39015ff16e0cc5187b))

## [0.12.0](https://github.com/otea-dev/otea/compare/v0.11.0...v0.12.0) (2026-12-17)


### Features

* **desktop:** a new version is told in the desk, with what it brings in plain words ([04c0c18](https://github.com/otea-dev/otea/commit/04c0c18b1428a7ebfc7bf72a3da4e60440e2fd10))
* **desktop:** the terminal's otea follows the app, and the browser tells npm users of a new version ([269cd7f](https://github.com/otea-dev/otea/commit/269cd7f07aac813bb641522b4a2ad616f1c13bc8))
* **projects:** add a project by choosing its folder, and delete one, kept at least 30 days or at once ([c7853d8](https://github.com/otea-dev/otea/commit/c7853d83cb7e45329f90b16fcb6d4c15c69e5a19))
* **topics:** the conversation that existed before topics is sorted once by the assistant ([d69ab60](https://github.com/otea-dev/otea/commit/d69ab60ba0ab86428a1401723f175a8cb0bffe26))
* **ui:** the conversation with the assistant by topics ([08aed7d](https://github.com/otea-dev/otea/commit/08aed7de70cb041f283a334d56fe42f85944e0c3))


### Bug fixes

* **projects:** a folder typed to add a project is looked at in the npm package too, and the terminal's otea is never the working folder's ([06f7bc0](https://github.com/otea-dev/otea/commit/06f7bc04804209fd9c97c1227e7a39d785165971))
* **projects:** what is said of a deleted project is true in every state, and its days never run fast ([f18ce89](https://github.com/otea-dev/otea/commit/f18ce89d1d64974eeff4317c11401e0eebddce79))
* **server:** no browser keeps an answer of the API, so a project brought back is not read as deleted ([09613d0](https://github.com/otea-dev/otea/commit/09613d0ca247e79067b4dd6efdbeabf46614eea9))
* **ui:** a reply keeps its first lines and its question in sight, and «ver más» only hides what is worth a tap ([cb2b645](https://github.com/otea-dev/otea/commit/cb2b645c72b48346efb8df87469080b4749e16ae))
* **ui:** a short topic stands whole, a name left as it was renames nothing, and the page has no scroll bar of its own ([3255bcb](https://github.com/otea-dev/otea/commit/3255bcb1b6d57812004b336ec0c47f7b43242507))
* **ui:** an answer written in your own words stands on the phone's keyboard ([14c3654](https://github.com/otea-dev/otea/commit/14c36543177c36945c8957378d9d04dd84a70394))

## [0.11.0](https://github.com/otea-dev/otea/compare/v0.10.0...v0.11.0) (2026-12-16)


### Features

* **agents:** an agent says its step is long and the item reads as worked on ([661721f](https://github.com/otea-dev/otea/commit/661721fce5e645b5689392c784c165774e37ba77))
* **ui:** a review after a send-back reads asked and answered together, marks what is new and folds earlier rounds ([0a14c99](https://github.com/otea-dev/otea/commit/0a14c9998114f6d991f1eaa0ad920286e75ab9ed))
* **ui:** the notice and the session word in Te toca and the board rows ([2aada77](https://github.com/otea-dev/otea/commit/2aada7760b8cf3d9031001b9ceb3cbe9a49f18b5))
* **ui:** the notice is born from the mark's O and goes back into it ([3ec5a7f](https://github.com/otea-dev/otea/commit/3ec5a7feedd3dd6257f918e955b2794bce39261b))
* **ui:** the thread says what the assistant made while it still works ([2331e2e](https://github.com/otea-dev/otea/commit/2331e2e376c93149cc34db6ad1ba51a48774ead6))
* **ui:** toasts can be closed, stay short and stand in one place ([5f6ec4e](https://github.com/otea-dev/otea/commit/5f6ec4ee3f67292a417d7c7a258ba01f6d94d304))


### Bug fixes

* **agents:** a notice outlives the beat while its session runs; one judgement for stuck, menu and pill ([9da16d2](https://github.com/otea-dev/otea/commit/9da16d2558e7a8f1a1edf08d308e32937add060a))
* **ui:** «now» is the item's newest round, not the newest file of a fold ([4676de6](https://github.com/otea-dev/otea/commit/4676de6c941c63590be536cd8eb1e22bcb88a096))
* **ui:** a notice is born once, after the page a move leaves; the cross centres on Deshacer ([8027464](https://github.com/otea-dev/otea/commit/80274649f4f320ab13dc563e03c0572bc8385c51))
* **ui:** a part the step asks for and an earlier round met is said where it stands ([0a44331](https://github.com/otea-dev/otea/commit/0a4433186876132f820fb7bcdaba745a61d28413))
* **ui:** keep what nobody read, hold what is the toast's, say less ([8e32d8f](https://github.com/otea-dev/otea/commit/8e32d8f0ec60b601d46338bf746a7f0fa62bab14))
* **ui:** progress counts only what follows the held message, reads the session's last sign and one clock ([cec653b](https://github.com/otea-dev/otea/commit/cec653b78d4de8a2eed3e7417e617906bcbb5418))
* **ui:** the assistant's button has a clean edge, and its light says a state ([26abde6](https://github.com/otea-dev/otea/commit/26abde646d80023e29c2c19a01f77b2137f409cc))
* **ui:** the header does not say the assistant works over its own silent notice ([6529dd8](https://github.com/otea-dev/otea/commit/6529dd80197c8bc9b632dde21e35ab1b7fb3b484))
* **ui:** the mark's words and the header read one rule for working ([15ac00f](https://github.com/otea-dev/otea/commit/15ac00fc7dbccf717d8b91cbf86a2ec5af89cc74))
* **ui:** the notice of a discard is one word; a note box keeps its words ([64519ad](https://github.com/otea-dev/otea/commit/64519adef2afcd1edbf04e7cba132c5856a254ba))
* **ui:** the open part counts only this round's files, a met part says it, a folded file opens, a note is said once ([7babeac](https://github.com/otea-dev/otea/commit/7babeac80c8f870e10b0d8260392609e96b68060))
* **ui:** the phone's notice has one place on every page, and the page makes the room ([f457ae6](https://github.com/otea-dev/otea/commit/f457ae66f999d8e7db7898380b8aaec32d49c225))
* **ui:** the phone's ring comes down from the bar, never up to its place ([9c9db75](https://github.com/otea-dev/otea/commit/9c9db75d9fcc8c4d40381516e2c68c995e4ea1f7))

## [0.10.0](https://github.com/otea-dev/otea/compare/v0.9.2...v0.10.0) (2026-12-15)


### Features

* **ui:** the assistant's empty box says how to dictate on Windows and on a Mac ([d972052](https://github.com/otea-dev/otea/commit/d9720520574c2c672d4a666562dae5844d78115d))


### Bug fixes

* **cli:** a git that does not answer is no «no such ref»; a handoff or push check refuses on it ([28c8691](https://github.com/otea-dev/otea/commit/28c8691841ae10904d7b5da98ca76f3f180e4598))
* **cli:** only the handoff and the push check ask git to be sure ([6c2887f](https://github.com/otea-dev/otea/commit/6c2887f9fbf05748b1fd0122b86ae17b2e85bed0))
* **ui:** the assistant's box stands on the phone's keyboard, and only the thread moves ([e7034a4](https://github.com/otea-dev/otea/commit/e7034a45a18e20af43a66e02fbc0106bd27b4d7e))

## [0.9.2](https://github.com/otea-dev/otea/compare/v0.9.1...v0.9.2) (2026-12-15)


### Bug fixes

* ask for a git worktree only on boards that work on branches ([17d90fe](https://github.com/otea-dev/otea/commit/17d90fe5dda0e08b981fb4b0dab4755f03fa349f))

## [0.9.1](https://github.com/otea-dev/otea/compare/v0.9.0...v0.9.1) (2026-12-14)


### Bug fixes

* **cli:** a harness whose id runs again is neither the session nor a new one taking the name ([7075c8c](https://github.com/otea-dev/otea/commit/7075c8cbdda3a17e40be7dfeb71e987fcac7c0a1))
* **cli:** the guard does not walk up through a parent id another process holds by now ([5cc5769](https://github.com/otea-dev/otea/commit/5cc5769e62fa6b4c92289c5624eeb1888b3679c4))

## [0.9.0](https://github.com/otea-dev/otea/compare/v0.8.0...v0.9.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* side topics are removed. The commands otea topic *, the MCP tools topic_*, create --from and the /api/topics routes no longer exist, and the first time this version opens a project it drops that project's topic tables (what a topic said stays in the conversation as consultations).

### Features

* **assistant:** a card that returns an item from a step of the person's own to an agent ([c978cdc](https://github.com/otea-dev/otea/commit/c978cdcdb34474a0454ebb6ca1f8968c93a2670f))
* **assistant:** one onboarding, the assistant's, and a first open on the Assistant view ([38ed241](https://github.com/otea-dev/otea/commit/38ed241a8fe1a06508782a2d3853ea93fb99c6f2))
* **boards:** move an open board draft and its request to the project's language, and let an agent replace its own draft ([7b85977](https://github.com/otea-dev/otea/commit/7b8597722b00904b9ebb82ec5f1784d8f0635444))
* **cli:** hand off a step that declares a branch with no code change, saying why ([1be0c3e](https://github.com/otea-dev/otea/commit/1be0c3e51f518d26267d4597f2d0b7ca1fe85838))
* **cli:** name the running install when a newer Otea made the database, and add otea version ([e9b1266](https://github.com/otea-dev/otea/commit/e9b1266be88b27bb5e0a9ed9ffcc4bc1cb8502f6))
* **cli:** otea search finds what was said or decided before ([2d9ce16](https://github.com/otea-dev/otea/commit/2d9ce16d06f4ac437b3a3b96e35075eae298bae0))
* **desk:** the rail, Historial and the assistant's panel can be resized ([6526111](https://github.com/otea-dev/otea/commit/65261119ac53cd30c945dc3d72f92e613402a999))
* **templates:** Decisiones asks the person to decide with the options the agent wrote ([2661ab4](https://github.com/otea-dev/otea/commit/2661ab4168ecdbf292f1c2e08cd8380386595443))


### Bug fixes

* **assistant:** a re-wait keeps the first pickup moment, and the answers block says what it is ([c4ad877](https://github.com/otea-dev/otea/commit/c4ad877595ac943226c785be20e855e8dcb75cb2))
* **assistant:** a say tells a message is unanswered once, not on every news line ([197087f](https://github.com/otea-dev/otea/commit/197087f3548123f6ac9a43b2606942bbeef62229))
* **assistant:** a signal learned from list, next, events or show counts as read ([e2fdd47](https://github.com/otea-dev/otea/commit/e2fdd47909558b39830f21c2760621c3dd86e931))
* **assistant:** a stale return card tells the person the item already moved ([42f61de](https://github.com/otea-dev/otea/commit/42f61de1f2f264b637142897b782333384af6017))
* **assistant:** an approval nobody hears reaches the assistant in seconds, and the item says where to open an agent ([d9bdc26](https://github.com/otea-dev/otea/commit/d9bdc260e6394ce6146a6dcc950a4582b8b5b3a4))
* **assistant:** one reading of no boards, a first open that respects #/, and a first run that says one thing ([d272a9b](https://github.com/otea-dev/otea/commit/d272a9b65e9fb3314a6a851a8483857c1a6d819b))
* **assistant:** only --reply-to answers, and a say says which message still waits ([e1d8a38](https://github.com/otea-dev/otea/commit/e1d8a38aa07dc39a3d958803a16a0beb86b6c191))
* **assistant:** settle only what was read, and say «launch a worker» only for what a worker could take ([debbb43](https://github.com/otea-dev/otea/commit/debbb437d938e2e87aac7cdf2e5af65c6ad58216))
* **assistant:** telling the person about an item settles its open signals, and landing settles its escalations ([82b1668](https://github.com/otea-dev/otea/commit/82b1668875c85149177f88fcb73dd050af0f8a09))
* **assistant:** the worker an approval woke counts as coming after its wait returned ([3af2473](https://github.com/otea-dev/otea/commit/3af247389d33c083efd738b44868ab3d6f31ec05))
* **assistant:** what its wait returned is acked after the act succeeded, not before it ran ([9f02194](https://github.com/otea-dev/otea/commit/9f021941e5602de69e49942d7a4adb1edbfdfa1e))
* **cli:** check --no-changes instead of trusting it, close the item at the land step, and harden --replace ([7ca723d](https://github.com/otea-dev/otea/commit/7ca723d834cc6778a94905aad26f37d3b41acb91))
* **cli:** check the checkout that has the item's branch, not the folder the call runs in ([e6e719a](https://github.com/otea-dev/otea/commit/e6e719a1da9fa1eb484424362e32ee117071713b))
* **cli:** child processes don't flash console windows on Windows ([4743e73](https://github.com/otea-dev/otea/commit/4743e73d43cd3484cec94c78721b900e8da3d1e5))
* **cli:** otea search keeps the conversation to the assistant and reads other projects without writing ([83dcbe5](https://github.com/otea-dev/otea/commit/83dcbe5507316dab20ff9011faa70d8dd6b3cb93))
* **desk:** a question's «recomendada» follows its option's label ([5019f83](https://github.com/otea-dev/otea/commit/5019f8315fa26e4bd571217e16a0cb9f9072810c))
* **desk:** attach files from the right of the composer, beside Enviar ([84a89ba](https://github.com/otea-dev/otea/commit/84a89ba1274f17a087c6fe508478867397d31906))
* **desk:** draw attach as a paperclip ([f207b03](https://github.com/otea-dev/otea/commit/f207b0321564b22d70814d4848cc9ff818f14830))
* **desk:** draw the inbox tray as a whole object ([8e082fc](https://github.com/otea-dev/otea/commit/8e082fc1fd7c27311fad56a365c44c3f41aa22a1))
* **desk:** fenced code wraps at the message's width and has a Copiar in sight ([58944ea](https://github.com/otea-dev/otea/commit/58944ea7f070db6da3c8f4fc5498146e703b0888))
* **desk:** give Te toca its own icon and centre the inbox tray on its box ([41888ba](https://github.com/otea-dev/otea/commit/41888bac3b5433595da884391e4967705fe3257f))
* **desk:** give the assistant's side panel room ([ef02805](https://github.com/otea-dev/otea/commit/ef0280571a57dac512d62dfc09225de8df83e0d4))
* **desk:** inset the Reader's caption and the notes under the file ([ce008da](https://github.com/otea-dev/otea/commit/ce008dac34dc4f767e4462addc99150f6ee09a0d))
* **desk:** keep a list row's meta and band inside the content column ([a0edb14](https://github.com/otea-dev/otea/commit/a0edb1476e8088367b686deeaac8392ff966dccb))
* **desk:** keep the item's top bar in sight while its pane scrolls ([1aca947](https://github.com/otea-dev/otea/commit/1aca94782bc5559d8ec33f27fee9d2ab1ea2972a))
* **desk:** keep the Reader's notes inset in the rule that sizes them ([7246125](https://github.com/otea-dev/otea/commit/7246125f5fbebe84ab1f2b11ee5c5dade921d071))
* **desk:** one right edge for the strip, the cards and the composer, even gaps, a fade under the lane names ([582d8ec](https://github.com/otea-dev/otea/commit/582d8ec9166ccd4c1a9116c6d301515aed4b84f7))
* **desk:** settings is the last entry of its menus ([682d724](https://github.com/otea-dev/otea/commit/682d72406be2eaa6941e9106bcc234399116930e))
* **desk:** the assistant's button stands clear of the scrollbars, and an item's History no longer scrolls inside the page ([e7152fb](https://github.com/otea-dev/otea/commit/e7152fb36094a9d7917a7555d41d94fc837f2cba))
* **desk:** the assistant's page keeps one centred column, and its lanes end where the composer starts ([d1236de](https://github.com/otea-dev/otea/commit/d1236de32636ce77bd0dff57aa4ce8ad2d8d8fea))
* **desk:** the composer spans from the lanes' left edge, and the assistant's column grows with the pane ([460ee65](https://github.com/otea-dev/otea/commit/460ee653a2b2657e3b220be766c05f0b37435187))
* **desktop:** a packed test copy on its own user data takes an AppUserModelID of its own ([4e1ba4e](https://github.com/otea-dev/otea/commit/4e1ba4ebb06bb1b8bccdeaf1ea376483f9d1a0d8))
* **evidence:** read a diff PowerShell 5 saved as UTF-16, and a merge's combined diff ([c8622a5](https://github.com/otea-dev/otea/commit/c8622a5a85250fc2121c6a86ffc1e48e8a6db2d8))
* **evidence:** refuse a .diff or .patch the page could not draw ([643fb19](https://github.com/otea-dev/otea/commit/643fb19d34edfb526ee30c4e54d089411681a2dd))
* **phone:** keep the project pill clear of the magnifier and the agents pill's descenders whole ([08bacf0](https://github.com/otea-dev/otea/commit/08bacf01f354750c3af58a188832ae1a033034f0))
* **phone:** the agents pill says its whole true phrase on two lines ([f20adef](https://github.com/otea-dev/otea/commit/f20adefd46f598d75c7892819dff70d97fefe23d))
* **phone:** the lanes end at the composer on the phone too ([7acae8f](https://github.com/otea-dev/otea/commit/7acae8f931431cdc4e9757bc2658133a11a12472))
* **prompts:** scope a worker's wait to its board, keep it waiting, settle the language before drafting ([3b1a2af](https://github.com/otea-dev/otea/commit/3b1a2af80d487b2e1fee197fc6d879492fa51f1d))
* **server:** accept absent query values in the filters, as hono 5 types them ([609fb6b](https://github.com/otea-dev/otea/commit/609fb6b4ca578b81dd733ddfbf3f7f53b9c002f2))
* **server:** answer an unpaired /index.html with the page, so the installed app never keeps a redirect ([e1e8f1d](https://github.com/otea-dev/otea/commit/e1e8f1db5bff22abbc93b28fb7f66cae9d5ee937))
* **store:** a question a topic recorded is never owed to the assistant ([b9e1ff1](https://github.com/otea-dev/otea/commit/b9e1ff1ba389f27e5082253caf5174405b2120bc))
* **studio:** give every dashed arc a head that points where it lands and a dot where it starts ([61c046c](https://github.com/otea-dev/otea/commit/61c046cb003a9eb02269b7f486d591776c2486fa))
* **studio:** land every dashed arc on the same straight run, whatever its height ([f1070f0](https://github.com/otea-dev/otea/commit/f1070f0dd8d7bb61d5bec28b3e1a4e932f3a1cee))
* **templates:** Decisiones keeps the decision on the page, never asks twice, and Registrar is satisfiable ([c2e5e01](https://github.com/otea-dev/otea/commit/c2e5e01d40c1d29a581cd879cc17b1676c79c445))
* **templates:** the decision the page shows is the person's answer, never a field an agent types ([7dcf12e](https://github.com/otea-dev/otea/commit/7dcf12ed8962494a1b8e9288e137fe2c8c5205c7))
* **ui:** an agent's activity line never folds back when states are close together ([a2e4783](https://github.com/otea-dev/otea/commit/a2e4783fae1a8f605aebfe766b8b2f332e1dae15))
* **ui:** let a field of web addresses hold several, each one a link ([83fbe5a](https://github.com/otea-dev/otea/commit/83fbe5a899807a3e96a086444432c556cf840e37))
* **ui:** the decision's attribution reads differently in English and Spanish ([f2d28be](https://github.com/otea-dev/otea/commit/f2d28be99f22bc33d5901e854243a8d2b86ab35c))
* **ui:** the pairing screen with no code sends a phone that is already paired to the app ([4a785ad](https://github.com/otea-dev/otea/commit/4a785adca54af26c3574718d7b04e05636308cac))
* **ui:** the pairing step says the phone IS paired and that notifications are optional ([ce64412](https://github.com/otea-dev/otea/commit/ce644121907a4b1292b06d5472d8b9ee556bf373))
* **ui:** the worker answers a page load with the app's page as a plain response, so a phone paired over Tailscale opens it ([55e82d0](https://github.com/otea-dev/otea/commit/55e82d04ff75a6ec11402a416befe29898c8f389))


### Refactoring

* remove side topics ([ea66e04](https://github.com/otea-dev/otea/commit/ea66e048a74f48f0c762cf21349a7dbc7f5df634))

## [0.8.0](https://github.com/otea-dev/otea/compare/v0.7.1...v0.8.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **notes:** the first time 0.8 opens a project it converts its data, and 0.7 cannot open it afterwards. Otea makes no backup: close Otea and copy the folder ~/.otea first (C:\Users\<you>\.otea on Windows; the folder OTEA_HOME names, if you set it), and the .otea folder inside any repository where you ran otea init --local.

### Features

* **ask:** short answers, options to tap, and taking back a tap with Deshacer ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **assistant:** Hablar, a place to talk to the assistant, which answers from what waits, sends work back, sets items aside and reshapes them ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **desk:** what waits for the person is one rule, so Te toca, the tab, the title, the tray and otea pending give the same number ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **escalate:** otea escalate and otea pending; what an agent nobody launched says is listed apart and counted nowhere ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **notes:** the Bandeja is Notes for agents too: otea notes, the notes_* tools and --from-note ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **notify:** the desk's browser tab can notify on the computer that runs Otea, and the installed app's icon carries the count ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **review:** advice from the assistant and the delivering agent beside Aprobar, and which commits of other branches an approval also puts into main ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **security:** an agent's name is bound to its session ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **waiting:** mark an item as waiting on someone else ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))


### Bug fixes

* **gates:** in 0.7 an agent could land a commit nobody approved by writing its id in an item's field; where the handoff recorded the approved commit, a push is now held to it (the commit, or a squash, rebase or clean merge with the same result), and one that bypasses the pre-push hook is still not checked ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))
* **land:** an approved change in a repo with no remote lands and reaches Done ([1204f3c](https://github.com/otea-dev/otea/commit/1204f3c81a7fc460f42688e38f82877e43a0f384))

## [0.7.1](https://github.com/otea-dev/otea/compare/v0.7.0...v0.7.1) (2026-12-07)


### Bug fixes

* **desktop:** resolve minimatch past its advisory; glob stays at 7, as glob 14 breaks the macOS universal build ([f23c3a6](https://github.com/otea-dev/otea/commit/f23c3a67891cd08cd5bf3fcdf5a12a8e013ed7e0), [3bc2c9a](https://github.com/otea-dev/otea/commit/3bc2c9a2495af2ee33eef19080ab5892f5f2fa5a))
* **desktop:** resolve tar to 8.x, closing the nine tar advisories ([8a45150](https://github.com/otea-dev/otea/commit/8a451501d31437bb754655ca26f20689a53db0ec))

## [0.7.0](https://github.com/otea-dev/otea/compare/v0.6.1...v0.7.0) (2026-11-25)


### Features

* **ask:** questions come with options to tap, free text and a way to leave the decision to the agent ([2d372fe](https://github.com/otea-dev/otea/commit/2d372fef6987c9a4ac0a95a29aad0a31330671b1))
* **cli:** the person at a terminal runs create and answer without --as ([5b19219](https://github.com/otea-dev/otea/commit/5b19219adbadd7fcefd958138b7037b4583f5de6))
* **land:** wait for an overlapping approved item that goes first, even when it cannot be taken now ([90286fa](https://github.com/otea-dev/otea/commit/90286fa91d586bbf3814624e6154f08209279e8c))
* **notify:** put the agent's question in the ask notice ([38a874f](https://github.com/otea-dev/otea/commit/38a874ff463cb1e0711a6917f548dd4376cf6ddc))
* **notify:** tell when work waits for an agent and nobody is listening ([9a0741a](https://github.com/otea-dev/otea/commit/9a0741a5180acc6f355de80b8c91113ece1ebc4e))
* **overlap:** say at handoff, in show and in the review which open items change the same files ([8f973ec](https://github.com/otea-dev/otea/commit/8f973ec9e297e6ce6ae7711269e6846fc26c49c4))
* **prompt:** print the coordinator and worker texts, and an interview with four outcomes ([b81d758](https://github.com/otea-dev/otea/commit/b81d7585c123501e9f216c0fbe41c19012d43153))
* **review:** show only the merge when a round just merges main into approved work ([c0f1c1d](https://github.com/otea-dev/otea/commit/c0f1c1d2d877c73593f84dd00d678637e92a5843))


### Bug fixes

* **boards:** the Content board asks for its channel at the Write step ([8b88120](https://github.com/otea-dev/otea/commit/8b88120fabf37210430c74c336f585bdc67199e1))
* **cli:** keep answering desk-only and mark an unnamed terminal create ([c910e45](https://github.com/otea-dev/otea/commit/c910e45c919befc17f6e05fadf1d09e460cf6a7b))
* **notify:** grace period for unheard, hide-question-text pref, tolerant prefs schema ([26608c9](https://github.com/otea-dev/otea/commit/26608c99f9f343d24b682b9d454de00fe5ec27ef))
* **prompt:** give the coordinator a wait that parses, validate the board, tidy the role texts ([f1cc7f2](https://github.com/otea-dev/otea/commit/f1cc7f2be70a5aca169f8d8c705948f9e2cddc20))
* **review:** trust the remote's base, show the whole merge, park means parked, read recorded overlaps ([2783480](https://github.com/otea-dev/otea/commit/2783480a16a8e0170f63f285f55407c1aa4b6c8f))

## [0.6.1](https://github.com/otea-dev/otea/compare/v0.6.0...v0.6.1) (2026-11-24)


### Bug fixes

* **boards:** keep internal ids and editorial notes out of the Content board's text, and say where it goes live ([da92173](https://github.com/otea-dev/otea/commit/da92173aabaacbf6ee7719a5d5120bc6d400697f))
* **desk:** a waived file's row says you waived it, with the reason on hover ([cab420b](https://github.com/otea-dev/otea/commit/cab420b1bf55a7148e5225a45d807a172bd60056))
* **desktop:** give the native app a Windows path to the CLI from Git Bash ([fa209cf](https://github.com/otea-dev/otea/commit/fa209cfa007def35192f92d7f1c95203d6517435))
* **desktop:** keep the CLI path when cygpath fails; drop the pending-decision placeholder test ([cbcaa2d](https://github.com/otea-dev/otea/commit/cbcaa2dda9d394d2c645ba11e1adfee08e7daa6f))
* **handoff:** let the person waive a required file for one item ([679afcd](https://github.com/otea-dev/otea/commit/679afcdf9d691ad7e4e26f00300f41e95d9ae827))
* **handoff:** say a waived file in the desk row and in next, and waive only pictures and recordings ([a00c83c](https://github.com/otea-dev/otea/commit/a00c83cd71bbe7b215f398532de35dfe7650a055))
* **handoff:** waive for the round only, say it in show and the feed, add the desk button ([a2e27fd](https://github.com/otea-dev/otea/commit/a2e27fdf9627350780fef1e180ce1f0bf177dd55))
* **land:** hold a landing to git's own merge of the approved commit, drop the line check ([5615220](https://github.com/otea-dev/otea/commit/56152209b2356d15d00f213008ff751f6e1e49ac))
* **land:** land by merging main into the branch, and tell a rebased landing's real cause ([2d5cd4b](https://github.com/otea-dev/otea/commit/2d5cd4b826d1cc552cc0faee7318ee2637315bfd))
* **next:** a block linked after a claim leaves the holder working, and names how to unlink ([c383074](https://github.com/otea-dev/otea/commit/c383074285ca91dffbb4c8937d7a52359fc5a5aa))
* **next:** a sent-back item on a main board no longer waits for the items waiting for it ([99fffd9](https://github.com/otea-dev/otea/commit/99fffd98fc6f069d19f24834e173adf55ebc2b24))
* **next:** a sent-back item still waits for commits in review or landing on main ([b341aae](https://github.com/otea-dev/otea/commit/b341aae60c6ec537097378aebfd561d261aeb157))
* **next:** an item something open blocks is not offered or claimed, and says what it waits for ([7df8718](https://github.com/otea-dev/otea/commit/7df871876dbb942013d410ee3688d8053c219e68))
* **next:** name the item's branch to continue on when a round is sent back ([97d0b02](https://github.com/otea-dev/otea/commit/97d0b028aa8ac63b34f7961487589551eacd7951))
* **next:** say how many items are set aside for later and how to bring one back ([ff1cbd8](https://github.com/otea-dev/otea/commit/ff1cbd8c52d864b6e0ac1368621bc048a9b8e012))
* **next:** tell only the doer to continue on a sent-back branch, never the protected base ([3c0a6aa](https://github.com/otea-dev/otea/commit/3c0a6aa729bbef27003d2909c9fef4db9d603010))
* **show:** ask the item's repo checkout, stay cheap, and test what must not warn ([2447b8a](https://github.com/otea-dev/otea/commit/2447b8a70926aa9e59f898b435121d5a304b0245))
* **show:** say when the local base holds commits no approved item holds ([b5ff900](https://github.com/otea-dev/otea/commit/b5ff900f5009732f59dd717ce18d4cae38cffc57))

## [0.6.0](https://github.com/otea-dev/otea/compare/v0.5.0...v0.6.0) (2026-11-23)


### Features

* **start:** a numbered first-board choice at a terminal, and a hint that names each command ([4c14553](https://github.com/otea-dev/otea/commit/4c14553fbe454c2ed74fb89b5c979f94b7aee494))


### Bug fixes

* **desk:** say a board's levels, sizes, yes/no and Done in its language, and drop the dead reading-language path ([8c75ec9](https://github.com/otea-dev/otea/commit/8c75ec9d1ab2e8f2138a940efc184de0616c2021))
* **desk:** show a board's own words in the language it was made in, the agent's, on every screen ([681289f](https://github.com/otea-dev/otea/commit/681289f684f9152b4ab47545a78429a1aca0d531))
* **review:** name at most twenty commits of main, as a remote branch does, and keep the answer ([90eb238](https://github.com/otea-dev/otea/commit/90eb2389772b893968232b00ac4d4bf0175b365d))
* **review:** warn when main moved past the handoff, and when a round repeats the last one ([e024a1c](https://github.com/otea-dev/otea/commit/e024a1c1c7b16c956bf1c28efc4b54c26cd06147))
* **start:** Ctrl+C reaches the real prompt, ask only on two terminals, --yes takes the default, --no-board ([bcd1fbc](https://github.com/otea-dev/otea/commit/bcd1fbc422aa044f2cf0afb0c02db7c17bdec7cb))

## [0.5.0](https://github.com/otea-dev/otea/compare/v0.4.0...v0.5.0) (2026-11-23)


### Features

* **cli:** say in the event timeline where each of the person's moves came from ([b754c41](https://github.com/otea-dev/otea/commit/b754c41ce6e8d76f863506e99adc834e995b05ee))
* **history:** record whether a human move came from the desk, the phone or a direct API call ([4dc6864](https://github.com/otea-dev/otea/commit/4dc68644b8d87c423a704a03c2217b8eff7d14ae))
* **history:** say in the item history where each of the person's moves came from ([dc8e836](https://github.com/otea-dev/otea/commit/dc8e836f35716b06d6d19632d1f8e1e09eacf88f))
* **review:** warn when the attached diff names other files than the work handed off changes ([a6b88d2](https://github.com/otea-dev/otea/commit/a6b88d29a28b2a9af86b40d032f898510fdbe82b))
* **settings:** show which Otea runs, with a copyable report for bugs ([42fbe7e](https://github.com/otea-dev/otea/commit/42fbe7eb078940a18f3363b1a856d3c0923b6ee9))
* **ui:** show the diff and landed file lists in review, on the desk and the phone ([03c89e5](https://github.com/otea-dev/otea/commit/03c89e5b5369fa654b3699ae0f850673a14cb2d8))


### Bug fixes

* **board:** make any move into a land step the person's alone, a send-back included ([1c4433b](https://github.com/otea-dev/otea/commit/1c4433b5dfcd5eb87eb7ff7e008e0778ed27b173))
* **boards:** read a level in next in the board's language, and take a choice by its key ([3136175](https://github.com/otea-dev/otea/commit/31361754b207827e1ef880d4970d0c6dbd6efb40))
* **boards:** read a yes-or-no value in the board's language ([07f6c68](https://github.com/otea-dev/otea/commit/07f6c68a31767913c2d87bb1876330a4a9b991ee))
* **cli:** review round on the round-7 CLI fixes ([37834e5](https://github.com/otea-dev/otea/commit/37834e5fcfc39a0846670a95b5518e634f727536))
* **cli:** round-7 CLI findings (wait, connect, open, relay, main queue, owner) ([08d0011](https://github.com/otea-dev/otea/commit/08d001154e2c14cc4648ed85fa439a2d3f686111))
* **handoff:** ignore prunable worktrees and worktrees whose folder is gone over MCP ([99d09d8](https://github.com/otea-dev/otea/commit/99d09d8681af238ddc68de15357ca9a22bac50f0))
* **handoff:** judge only the commits that change files, whatever the diff config says ([01600d3](https://github.com/otea-dev/otea/commit/01600d38b07ce4930bef2c2beb3adea52e25bd90))
* **handoff:** refuse a landed commit that changes no files ([37607ab](https://github.com/otea-dev/otea/commit/37607abc96402881104a5b01e582a4a470d0e4a6))
* **handoff:** refuse over MCP a branch no checkout of the repository has checked out ([56a87b4](https://github.com/otea-dev/otea/commit/56a87b40d100da5cce57d1a04ac79cb01eaad1f0))
* **items:** keep a later step's field as it is while the item waits in review ([cbc2c61](https://github.com/otea-dev/otea/commit/cbc2c61d4027693cd7f22295eab8deea925c4ee8))
* **items:** let anytime fields and unchanged values through the review lock, and use langOf in next ([1254547](https://github.com/otea-dev/otea/commit/12545471f0fe2674748ea70e738920f8e8b40559))
* **language:** harden the project language and make the desk's agent prompt follow it ([5d51a45](https://github.com/otea-dev/otea/commit/5d51a455722011d83edfd72418dca9c5612e19b5))
* **language:** keep the language of otea start, prompt and boards with the project, not the desk ([2870b5f](https://github.com/otea-dev/otea/commit/2870b5fa1467557009fb92125b0f87681ca56f08))
* **offline:** never answer /api/version from the service worker's cache ([6639711](https://github.com/otea-dev/otea/commit/6639711f64e6e65f45fff1c6c0bb5f71b9a1e65c))
* **review:** warn when the work changes no file, and read paths as git writes them ([e3761fb](https://github.com/otea-dev/otea/commit/e3761fba4c8e679ffddaddd975fa52448312285e))
* **serve:** never tell anyone to stop a server that is not the background one ([5603319](https://github.com/otea-dev/otea/commit/5603319f69885a980bef4d6b0bfad7172cd01499))
* **serve:** say when the background server is not the installed Otea ([9f028c6](https://github.com/otea-dev/otea/commit/9f028c6eae72fccce4affb23876b5ceb58c33151))

## [0.4.0](https://github.com/otea-dev/otea/compare/v0.3.0...v0.4.0) (2026-11-23)


### Features

* **cli:** otea start, the first minutes in one command ([1c54ba0](https://github.com/otea-dev/otea/commit/1c54ba0267219cd0f5e38f624ec704a2a8df702c))
* **cli:** start says how to get a board, init knows a desk runs, --lang on start and init ([5c45420](https://github.com/otea-dev/otea/commit/5c45420ce774a1facdb64c3810057b0746e0a95b))
* **handoff:** the handoff line says when a new file has the bytes of the round before ([a0552ae](https://github.com/otea-dev/otea/commit/a0552ae5ca66c88f2425f747f94a883d660da78a))
* **prompts:** lay the first-contact prompt out as steps with a line for each thing to do ([0969930](https://github.com/otea-dev/otea/commit/09699302062747164d33c080aca0968504fb0161))
* **repos:** next and claim say a remote was added after init, with the command ([21cff02](https://github.com/otea-dev/otea/commit/21cff0262a28382950ed05dd0ed98d17044c957e))
* **server:** agents per project in the overview, Rendimiento across projects ([9d1dc20](https://github.com/otea-dev/otea/commit/9d1dc20d80573e0032d17bd5e5b24c6c691c14ef))
* **start:** say which template to pick when no board was made ([a1b1c70](https://github.com/otea-dev/otea/commit/a1b1c70a8cbd469f32825c2c7689d404d3d4ce75))
* **ui:** a calm next step after the first finished item ([3d8a0f6](https://github.com/otea-dev/otea/commit/3d8a0f6e032dad8788adc32d18555dfc1a3c4db0))
* **ui:** Configuracion in plain sections, jargon behind Avanzado ([0d700c4](https://github.com/otea-dev/otea/commit/0d700c4cd5de2428e0a840dc30d2540498702210))
* **ui:** per-project state in the switcher, agents and Rendimiento across projects ([b37310b](https://github.com/otea-dev/otea/commit/b37310b5ee776d155e4f61a988cbd76c716ea332))
* **ui:** plain words in Connect an agent, technical detail behind a disclosure ([c3da430](https://github.com/otea-dev/otea/commit/c3da4306828d77661f4d1382be1126edec8beb9b))
* **ui:** search the items on the phone; keep the install banner off the next-step card ([6b1a45e](https://github.com/otea-dev/otea/commit/6b1a45e9de73d575fdebf3560a898fbde773562d))
* **ui:** the create button reads as an action ([6a2a64a](https://github.com/otea-dev/otea/commit/6a2a64ad9610249a966f5715a00340b2dda28ce1))


### Bug fixes

* a connected agent whose lease lapsed reads connected, the lease keeps its own word ([6e9706f](https://github.com/otea-dev/otea/commit/6e9706f05d939fdb6f0fa15b808400136d835856))
* **boards:** evidence groups new each round, plural counts, short-group approval, reader framing ([d1e640a](https://github.com/otea-dev/otea/commit/d1e640a1df80ecd5c5e22f73aa85d7781290481c))
* **boards:** review of the evidence-groups PR (confirm resets, reader flow, group invariants) ([15bdd5d](https://github.com/otea-dev/otea/commit/15bdd5da70e74c71b4b9a03103fb309bfa03cc28))
* **cli:** boards made from the command line follow the person's language ([5b1440c](https://github.com/otea-dev/otea/commit/5b1440c36520dfae127a5c77bc1ae413f1040b42))
* **cli:** daemon port memory, single-use sign-in links, wait units, MCP schemas, connect --cli ([4bdaba5](https://github.com/otea-dev/otea/commit/4bdaba569c73803edcb6c58284ee859b62b23e18))
* **cli:** fail toward git in the .git walk, ship every bundled license, try the packed package in CI ([2827d43](https://github.com/otea-dev/otea/commit/2827d43ab46c8cca5d27123cd4abe95222da3e66))
* **cli:** init takes no --lang, as its contract says ([11a0854](https://github.com/otea-dev/otea/commit/11a08541de16ce5958dcc27dda4aaaba8f485feb))
* **cli:** review of the single-use link, hook refresh, MCP params and port memory ([e73037c](https://github.com/otea-dev/otea/commit/e73037c30f14e4fa19c7802c7fdb79574d06da15))
* **connect:** say each thing once and the PATH difference as a note ([5105fd9](https://github.com/otea-dev/otea/commit/5105fd9e9e69e251537ca7a6ac54c012f1af2888))
* **desk:** keep «sin señal» for a silent agent, show silent and away together, say it on the sheet ([d7d366e](https://github.com/otea-dev/otea/commit/d7d366e25cf86c7967da42050f54a775497f9898))
* **desk:** one word for an agent whose lease ran out, a plain line for a connected one ([5e5fc85](https://github.com/otea-dev/otea/commit/5e5fc85022f05d4afc592ee32d1ee089c28a753f))
* **gates:** a write on an item waits its turn to land like the claim ([39c7195](https://github.com/otea-dev/otea/commit/39c7195ec2fc23ec2838a3c6f4a6273957f80b1d))
* **gates:** close the last holes of the landed-commit check and of main ([1e9c58d](https://github.com/otea-dev/otea/commit/1e9c58d3df64a52672b55dca85c420f165516283))
* **gates:** Code on main takes one agent at a time, adapts to no remote, checks the commit ([b57a589](https://github.com/otea-dev/otea/commit/b57a5890439e0337e1f088cb151203909daffa47))
* **gates:** count only landed items as owners, and tell the item's own commit by what the base held at its claim ([4190c4a](https://github.com/otea-dev/otea/commit/4190c4a3f3d852b7355aa932d7ab12878538013a))
* **gates:** only the item's first claim tells what the base held, and git runs before the claim's transaction ([738fcb3](https://github.com/otea-dev/otea/commit/738fcb33fea9f0121c8e12e138c7c22684e5ae93))
* **gates:** read git's messages in English when checking the landed commit ([0611442](https://github.com/otea-dev/otea/commit/0611442555972510bccd409c24c20896f4e1db29))
* **gates:** review of the gates (way Done, approved work, fetch, one change on main, write over a running holder) ([4c3f795](https://github.com/otea-dev/otea/commit/4c3f79520d3f9bdae9df7560e9a658ed19e58c60))
* **gates:** the landed commit must be the item's own ([577c794](https://github.com/otea-dev/otea/commit/577c794de342dba6f3e8eff99eb2b1b211f8615f))
* **mcp:** keep other tools' flags and JSON drafts whole, name repeated options as arrays ([f42a986](https://github.com/otea-dev/otea/commit/f42a9869302eaee24690cfb10faec2ba713d3dd4))
* **mcp:** rewrite a flag only outside other tools' command lines, leave --field-file, point file - to definition ([391e040](https://github.com/otea-dev/otea/commit/391e0401e3d000d091d3c94a082e05547c9c59bc))
* one agent vocabulary on every surface, calm between rounds ([f59a1d7](https://github.com/otea-dev/otea/commit/f59a1d71e8bc73f2dc5672ea6c1a5840a5851c09))
* **phone:** review of round-5 phone fixes (draft lifecycle, handed fields, install flicker) ([26fe8e9](https://github.com/otea-dev/otea/commit/26fe8e932f3fa5d5c0a279241a015e3b4f4b83fa))
* **phone:** unreadable photo and install feedback, log search fit, closed item rounds, Studio why ([966f377](https://github.com/otea-dev/otea/commit/966f377f65d9fb5d820d487b05881e24d6b61870))
* **project:** answer the path git answers when the folder is reached through a link ([2aa1662](https://github.com/otea-dev/otea/commit/2aa166240928cb6515af082af199df659948f760))
* **relay:** approvals that land or close are the person's, and relayed words show as relayed everywhere ([5ac46f2](https://github.com/otea-dev/otea/commit/5ac46f2fc1d3f0748408c995aa8e392671a7d2e0))
* **relay:** show a relayed decision as relayed, never the person's own, and let a board turn relay off ([9f86db7](https://github.com/otea-dev/otea/commit/9f86db7165b58effa3dd60ec930934f63358d40f))
* review of first contact (note vs prompt, prompt language, start edge cases, card age) ([cbae4a0](https://github.com/otea-dev/otea/commit/cbae4a0d60dc58f5a9b14d692003ddbb8bcbaffc))
* review of settings and projects (approvals after publish, typed status, safer cross-project reads, throttled picker, folder path, table width) ([c89e6cb](https://github.com/otea-dev/otea/commit/c89e6cb7bbc4ea9e9ac8b785fcc872eb38df9ad0))
* review of the first-contact PR (language rule, card race, start report, tests) ([717ebed](https://github.com/otea-dev/otea/commit/717ebedad241c113250d50ffa991e23d79736dd4))
* review of the remote-added notice, connect and README ([b7c6d5d](https://github.com/otea-dev/otea/commit/b7c6d5d6c26cf8a09122db4b898f7ef04f449549))
* **review:** say when a round attached the same file as the round before ([f877fcb](https://github.com/otea-dev/otea/commit/f877fcb178502eb22b183e55e9cd8cb7c438e774))
* **signin:** keep the sign-in going when removing a redeemed link's file is refused ([d6548f6](https://github.com/otea-dev/otea/commit/d6548f60bd8686291cc11421d5f3fc7ae03ea6f5))
* **signin:** use a sign-in link up by creating a mark file that only one process can create ([b57946b](https://github.com/otea-dev/otea/commit/b57946b9e1ad9b71a0e69d738a6f4ee393ea9565))
* **triage:** approving with a group short asks once, by press and by swipe ([5f9217f](https://github.com/otea-dev/otea/commit/5f9217f771752de181e488375116dff7951b8309))
* **ui:** classify a refused read before noting it ([c8f94ef](https://github.com/otea-dev/otea/commit/c8f94efd6a69a9656e20a6a9eec5bc7d6ee4ff65))
* **ui:** count only approvals of an agent's work in the day's recap ([42ecb44](https://github.com/otea-dev/otea/commit/42ecb44cc41e7415c8a58c232c5965d7a5297e61))
* **ui:** keep the stuck row's mark short beside «reserva vencida» ([3727567](https://github.com/otea-dev/otea/commit/3727567dcd464a27494231a32b0ab20e80c012ed))
* **ui:** review round on the phone search and the signed-out page ([a168d04](https://github.com/otea-dev/otea/commit/a168d04ad672d543ee8e03bc4d516cb919091232))
* **ui:** say the session ran out instead of showing an empty desk ([aef2d5d](https://github.com/otea-dev/otea/commit/aef2d5d8114f96bfe9fd6a831aeff1456ab0efee))
* **ui:** the next-step card counts only real work and rests below the queue ([ba1d6b0](https://github.com/otea-dev/otea/commit/ba1d6b0b7714c3ef8eeb632e1595831050d7696a))


### Performance

* **cli:** bundle the CLI with esbuild and answer --version before the commands load ([d066d91](https://github.com/otea-dev/otea/commit/d066d91ba9452bf4bb15c883103d75b522252eaf))
* **cli:** read the checkout kind and the branch from .git instead of spawning git ([f29ddc0](https://github.com/otea-dev/otea/commit/f29ddc02bcd26e850af0fe0bfdf7a291e1ee41bc))
* **project:** find the git common dir by walking up to .git instead of spawning git ([31073af](https://github.com/otea-dev/otea/commit/31073af8711a6b0c45dff11d45651a888be4cdf6))

## [0.3.0](https://github.com/otea-dev/otea/compare/v0.2.0...v0.3.0) (2026-11-22)


### Features

* **agents:** brief next and show, structured MCP results, normal wait timeout ([cf8c9fa](https://github.com/otea-dev/otea/commit/cf8c9faa182be749cd4cc3dc14c615f2bb765468))
* **boards:** ask for at least N of a group of evidence, hide empty optional evidence in review, refuse empty files, and list accepted extensions ([6faaf48](https://github.com/otea-dev/otea/commit/6faaf48ac59b71cff0aa368f260f4ef90b8ba0d4))
* **boards:** keep a template's words on the board in every language, and read them in the language on screen ([ab0ee1d](https://github.com/otea-dev/otea/commit/ab0ee1d4acf32eb7f50b810bbbdb27e682d83f97))
* **cli:** add otea uninstall, which takes Otea's footprint off every repo and the machine ([de99e42](https://github.com/otea-dev/otea/commit/de99e427b1e32d5a56628ced5a9f043e75881ced))
* **cli:** tell once a day when npm has a newer @otea/cli ([c8c3c81](https://github.com/otea-dev/otea/commit/c8c3c81eececf6b9d3d312182db383b384821b6a))
* **ui:** show a group's row in the hand checklists and Studio's preview, and keep the review's gaps in the evidence column ([53b23bd](https://github.com/otea-dev/otea/commit/53b23bd8a44bec99f7bd71311d1dc725f4693f2a))


### Bug fixes

* **agents:** brief is opt-in, no structuredContent, next orders by approvals ([65f624a](https://github.com/otea-dev/otea/commit/65f624a94474cdf7a274194127336a8b7fbf6c96))
* **boards:** count groups when publishing, never skip past an unmet group, count a file once, let a group member be new each round, and pin the file part's placement and headers ([333c903](https://github.com/otea-dev/otea/commit/333c9033cabb8eef6868630d3a725249653668a7))
* **boards:** keep the snapshot through a language switch under an open editor, an agent's merge, and a re-read ([0402301](https://github.com/otea-dev/otea/commit/040230166028da5e6fe8c9af6d51c003ddd9c8d1))
* **boards:** require readIn on every draft save, and send it from the pair undo-discard ([2bfbf91](https://github.com/otea-dev/otea/commit/2bfbf91fc265c0ec8dafaedad48a871c58af1901))
* **cli:** keep a repo the same repo when a remote is added after init ([4802099](https://github.com/otea-dev/otea/commit/48020990f0b556d02941e2dfdc6d9bf8d0c991a2))
* **cli:** make uninstall delete only what is exactly Otea's, and never write to the home it removes ([8ff2b5a](https://github.com/otea-dev/otea/commit/8ff2b5a68f3a42deb8f5b00e5ea5e0fe17c46c8c))
* **cli:** match a repo by root commit only while it has no origin, delete only a hook that is exactly Otea's, and harden the purge guard ([1c2e121](https://github.com/otea-dev/otea/commit/1c2e1213ade52150b29ec8bf74ad94c6d4d18000))
* **cli:** refuse to purge a home whose registry cannot be read, and tell an agent to ask first ([6d7c971](https://github.com/otea-dev/otea/commit/6d7c971ce712da691ac508eb7b67ab12d23128e1))
* **mcp:** list uninstall among the CLI-only commands ([95ffddc](https://github.com/otea-dev/otea/commit/95ffddccad1b50132be01ef2a640d2dcd9b50bbf))
* **presence:** one agent status for the desk, the CLI and MCP ([8fce2db](https://github.com/otea-dev/otea/commit/8fce2dbd34c48a0e794c776bd4ea70d3ea337939))
* **presence:** one status for every consumer, rename told by the agent ([fc97914](https://github.com/otea-dev/otea/commit/fc97914c9b19d009512338918618f1a8f934caf5))
* **presence:** only whoami tells a rename; heartbeat every 90 seconds ([06cb884](https://github.com/otea-dev/otea/commit/06cb8844015502fdbb6c262a6cbdc8cbc7c5c2cb))
* **templates:** --description fills the first long text the form asks, and To add one offers no attachment as a field ([4581c49](https://github.com/otea-dev/otea/commit/4581c491375c26104a65073f0d9f545fd074b6ba))
* **ui:** break a long title in the phone's fold summary, and pin the tab bar height in the phone CSS test ([a60c3ca](https://github.com/otea-dev/otea/commit/a60c3cad782d7cf818944e74d0da87357636896d))
* **ui:** keep line breaks without doubling hard breaks, align the form's textarea, and harden the update notice ([d47ccba](https://github.com/otea-dev/otea/commit/d47ccba9b58968d06e5375ca94edc74446e7721d))
* **ui:** keep the agent status the server sends when reading presence ([4b33fbc](https://github.com/otea-dev/otea/commit/4b33fbceacc02373afe7a2f738cd169f47083c38))
* **ui:** polish the web desk's layout on desktop and phone, and tell the user an update restart is under way ([2a73243](https://github.com/otea-dev/otea/commit/2a73243364e37064f7c54de565fb8d1ebb5a5fb0))
* **ui:** say a silent agent's item in its menu row ([0981059](https://github.com/otea-dev/otea/commit/098105966b9e9c1ec8c5b29462ad698e2eaf34f8))

## [0.2.0](https://github.com/otea-dev/otea/compare/v0.1.1...v0.2.0) (2026-11-22)


### Features

* **cli:** run otea serve as a detached daemon with serve start, stop and status ([25e6077](https://github.com/otea-dev/otea/commit/25e6077a2ad1dcdfa579ec078fac19c4b9e18db3))
* **server:** answer the API only to a signed-in browser or a paired device ([4d0f3f6](https://github.com/otea-dev/otea/commit/4d0f3f683c47f5bf1e55902c701ea84a8979ab35))


### Bug fixes

* **cli:** keep the daemon's log private, never orphan a live server, serialise starts ([853cc1e](https://github.com/otea-dev/otea/commit/853cc1e73e7641753c6b4ae52bd4a182087ffee3))
* **cli:** start the server through ShellExecute on Windows so it never holds the caller's pipe ([03bfff0](https://github.com/otea-dev/otea/commit/03bfff039d00d0c277722bd98f4adf2f8d7ce563))
* **cli:** tighten what serve stop may kill, and two small races ([b8c5fb6](https://github.com/otea-dev/otea/commit/b8c5fb64b26aec41cd52a87ef651d6d410b19904))

## [0.1.1](https://github.com/otea-dev/otea/compare/v0.1.0...v0.1.1) (2026-11-22)


### Bug fixes

* **connect:** print the absolute path of the running Otea, never an otea found on PATH ([e5d0e40](https://github.com/otea-dev/otea/commit/e5d0e40d555746842435e53bb5c612590f64c235))
* **connect:** trust the otea on PATH only when it is this install ([7429e8d](https://github.com/otea-dev/otea/commit/7429e8dfb5713aaf0d2cf4aec37a94c859bc3eb9))
* **desktop:** give the development app its own Windows app id ([f559566](https://github.com/otea-dev/otea/commit/f55956677fbb9722d1bcb311be3d5e975e406c96))
* **hook:** fail open only when a file the hook names is gone, and quote paths safely ([cbcbbc0](https://github.com/otea-dev/otea/commit/cbcbbc04e3c70046ffe025849a45eb0276141b20))
* **hook:** let a push through, with one stderr line, when the Otea the pre-push hook runs is gone ([e7eeb1a](https://github.com/otea-dev/otea/commit/e7eeb1a6ff6fe50157f044c781092c237899f647))
* **launcher:** escape backslashes in a quoted shell word ([d723d59](https://github.com/otea-dev/otea/commit/d723d594b145d5f159e6faab084b7e7bef54d5cf))
* **notes:** an agent answers the person's notes before taking an item back a step, so a note left in the land step is not lost ([f85ed22](https://github.com/otea-dev/otea/commit/f85ed222d5ce361c030556a8358d5b333a4b849e))
* **questions:** a move the person took back no longer closes a waiting question ([44c6a24](https://github.com/otea-dev/otea/commit/44c6a24be6ba60e1c6572edd912e741ffdb86673))
* **store:** close a database whose setup fails, for the project, registry and machine stores ([2021496](https://github.com/otea-dev/otea/commit/2021496f95764ca1222316df19e241b07c00be3e))
* **ui:** centre Rendimiento and Configuración like the other desk views ([d2935ad](https://github.com/otea-dev/otea/commit/d2935ad27e5a55b080b7db4f9420a1945eb0a0b6))
* **ui:** lay out the Temas view like the other desk views ([539ab30](https://github.com/otea-dev/otea/commit/539ab306947ae0b03cf308617607a349da82edd5))

## 0.1.0 (2026-11-22)


### Features

* **agents:** give agents Otea's guide once, with no copy in AGENTS.md ([788ad7a](https://github.com/otea-dev/otea/commit/788ad7a9980e2af93161a711d7d08c1a2f06bf9c))
* **desktop:** bring the window to the front when an agent asks only if the person chose it ([1dafe6f](https://github.com/otea-dev/otea/commit/1dafe6f57db004d9d768e780b0456c35befe01a3))
* **init:** give a project one language for the words it makes, with otea init --lang ([3ba2461](https://github.com/otea-dev/otea/commit/3ba2461c079849c720b6b1021ab4e089bb7bc146))
* **language:** what Otea makes takes the language the person uses, kept by the server ([baa2052](https://github.com/otea-dev/otea/commit/baa205202f2d7608815beec5e43c8f41c6b671cc))
* **mcp:** answer tool calls with the CLI's text, not the item as JSON ([df7a30b](https://github.com/otea-dev/otea/commit/df7a30bd144b8240d396e77fba4bfa1aeab34145))
* **ui:** move the notification and window preferences to a Preferences page ([aef3f5f](https://github.com/otea-dev/otea/commit/aef3f5f206db985481223c8967b9cfb2ccdc19c3))
* **ui:** put the app name first in the window title, Otea · project (1) ([deee045](https://github.com/otea-dev/otea/commit/deee0451ecefd8889e74e467e6e4e8829f4f9fd9))


### Bug fixes

* **desktop:** install the Windows app in Programs\Otea, not Programs\otea-desktop ([c67b56c](https://github.com/otea-dev/otea/commit/c67b56c187dfe7102b1dc7928c9714783bb19f84))
* **desktop:** keep the window on the project server and validate every IPC caller and argument ([2da2a94](https://github.com/otea-dev/otea/commit/2da2a94e044ae9e74204eced2657164ca040999e))
* **security:** clear the code-scanning alerts in tests and patch minimatch in desktop ([e9f57d0](https://github.com/otea-dev/otea/commit/e9f57d098b44cccdf578665025f45e289b42acf8))
* **security:** escape backslashes in the token-budget test's argument quoting ([a29cfc6](https://github.com/otea-dev/otea/commit/a29cfc6867c6bb2dc240711647bedd8fa8f60a6c))
* **test:** keep the test setup from loading the store, so UI tests run on Node 22 ([7f8df0c](https://github.com/otea-dev/otea/commit/7f8df0ccabff06a7765cf92b44393aca8c0efbb9))
* **ui:** close the slot a handed-off row leaves as it folds, and soften the line of light ([5e2c93f](https://github.com/otea-dev/otea/commit/5e2c93f0756e9d66464d8ad78469c88515c83ce7))
* **ui:** darken the light route lines to 3:1 on the page and the sheet ([71e8669](https://github.com/otea-dev/otea/commit/71e8669e5b50ffedb72dfb3fb8c7bf89a243c8dd))
* **ui:** do not open with "nobody is listening" while agents are at work ([08e027e](https://github.com/otea-dev/otea/commit/08e027e45878e7422c4b2ad1da933c6e5d3a491f))
* **ui:** keep Create in sight at the foot of the new-item sheet ([5103977](https://github.com/otea-dev/otea/commit/5103977393cb10ecbfccfeb8dd8f16d29aae6035))
* **ui:** keep the Matrix axis words clear of the docked tray ([93e4254](https://github.com/otea-dev/otea/commit/93e4254589fe4f430c963fcee829f9ebcbbee9ee))
* **ui:** leave where the project lives off the empty-project screen ([a18a6ef](https://github.com/otea-dev/otea/commit/a18a6ef15c6e7523abf04bd23d3985c26f06395f))
* **ui:** the closing bulk tray no longer says "These 0 share no move" ([b14f9b8](https://github.com/otea-dev/otea/commit/b14f9b8287edc53f279cafabf2326b1bc58d1f00))
