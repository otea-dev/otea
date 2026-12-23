# Contributing to Otea

Thanks for your interest in Otea.

## Before you open a pull request

- Run `npm run check` (lint, type check, tests, the UI build and the build of the published package). CI runs the same on Linux and Windows for every pull request (a change to texts alone runs on Linux only), split in parts that run side by side; Node 22 is checked on `main`, on the release pull request and by hand, not on other pull requests; macOS runners are scarce, so macOS is run by hand (see [Development](docs/development.md#macos-is-run-by-hand)). A job that no runner ever took is run again on its own, at most twice (`.github/workflows/rerun-unacquired.yml`).
- Use [conventional commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`...), one reviewable unit of work per commit. Pull requests merge by rebase, so every commit lands on `main` as you wrote it, and release-please reads its subject. The `commits` check (`.github/workflows/commits.yml`) reads each commit of your pull request, not only its title, and accepts the types `feat`, `fix`, `perf`, `revert`, `docs`, `chore`, `ci`, `build`, `test`, `refactor` and `style`, plus the `Revert "..."` and merge commits GitHub makes. To see what it will say before you push: `node .github/scripts/check-commits.mjs origin/main HEAD`.
- The pull request description follows [the template](.github/pull_request_template.md): what and why, how you checked it, the risk, and a short checklist.
- The maintainer may request a GitHub Copilot review of a pull request by hand; it is never automatic. A requested review is driven by [`.github/copilot-instructions.md`](.github/copilot-instructions.md) and [`.github/instructions/`](.github/instructions/): it looks for what could hurt users (network exposure and auth, secrets, Electron security, files and processes, stored data, CLI and MCP contracts, dependencies, workflows), not for style, which the checks cover.
- New official modules and presets arrive through pull requests. Local modules and project presets need no approval: they live in your project's `.otea/`.

## Contributor License Agreement

Every contributor signs the [Otea CLA](CLA.md) once, before their first pull request is merged. When you open a pull request, a bot asks you to sign by commenting:

```
I have read the CLA Document and I hereby sign the CLA
```

You keep the copyright in your work. The CLA grants the maintainer the right to distribute your contribution under the AGPL and under other licenses, including the commercial license described in the [README](README.md#license). This is what lets Otea stay open source while offering a commercial license to those who cannot use the AGPL.

## Releasing

The owner decides when to release by merging one pull request. Nobody computes a version or makes a tag by hand.

[release-please](https://github.com/googleapis/release-please) (`.github/workflows/release-please.yml`) keeps one pull request open on `main`, titled `chore: release <version>`. It reads the conventional commits since the last release and proposes the next version of `@otea/cli` and of `desktop/package.json` together (one version, one `v<version>` tag), and it writes `CHANGELOG.md`. Below 1.0 a `feat:` bumps the minor, a `fix:` the patch, and a breaking change (`feat!:`, or a `BREAKING CHANGE:` footer) also the minor. `docs`, `chore`, `ci`, `build`, `test`, `refactor` and `style` commits do not bump the version and stay out of the changelog, so write a user-visible change as `feat:` or `fix:` and say in its subject what the user gets. A change that is only docs, the site, workflows or notes for agents is never `feat:` or `fix:` (except inside `site/` alone, which release-please skips): the `commits` check refuses it, because it would propose a version with nothing new in it. The pull request updates itself on every push to `main`.

To release:

0. **Write what the version brings, for people.** The changelog is a list of commits in English; the app's «Qué hay de nuevo» window shows something else: `whats-new/<version>.json`, one file per version, in English and Spanish (a title, 1 to 5 things that are new with a sentence each, the fixes one line each; copy the last file and see the limits in `desktop/src/whats-new.ts`; plain text, never HTML). Merge it to `main` with a `docs:` commit (the next version is the one the release pull request proposes). The release pull request's CI fails with a clear message while the file for its version is missing or malformed (its first job, «release text», which the others wait for: `.github/scripts/check-whats-new.mjs`; each job that runs the tests then takes main's file into its checkout), and `npm test` checks the shape of every file. The check reads the file from the release branch and, when it is not there, from `origin/main`: the text lands after the release branch was made, and the release merges onto `main`. A docs commit does not change the release pull request, so `release-please.yml` starts `ci.yml` again on the release branch when a push to `main` touches `whats-new/`; to run it by hand: Actions > CI > Run workflow, on the branch `release-please--branches--main--components--cli`. `desktop.yml` checks it once more and attaches it to the GitHub Release as `whats-new.json`, where the running app reads it before it updates; if the text is missing or wrong there, the installers still go up (a visible warning, and the app says the text could not be read and links to the release): add the file to `main` and run `desktop.yml` again from the tag, which replaces the files on the Release. A pre-release tag (`v0.12.0-rc.1`) needs no text. The installer carries every text, so the window can be read again after the update, offline.
1. **Run macOS on the release pull request's branch**, once, when it is ready to merge: Actions > **macOS** > Run workflow, on `release-please--branches--main--components--cli` (or `gh workflow run macos.yml --ref release-please--branches--main--components--cli`), and wait for the green `macOS` status on the pull request. If `main` has code the branch lacks (release-please does not rebuild it for a `ci:`, `test:` or `chore:` commit), the workflow stops at once and says so: press **Update branch** (rebase) on the pull request and run it again. Then read the pull request (the version and the changelog) and merge it, with the same rebase merge as any other pull request. The required checks run on it like on any pull request.

   Nothing is released without that run: before it makes the tag, `release-please.yml` looks for a green run of the macOS workflow on a commit that differs from the merged one in texts alone (`site/`, `docs/`, `whats-new/`, the Markdown files at the root; `.github/scripts/check-macos-run.mjs`). So a run stays good when only texts landed on `main` after it, and a later change of code asks for a new one. When there is none, the run of `release-please.yml` fails saying so and nothing is made: run the macOS workflow on `main` and, once green, run that job again (if `main` has other code by then, on a branch made at the release commit; the error gives the commands).

   If macOS **fails** on what was merged, that version cannot be released as it is, since any fix changes its content. Drop it and have it proposed again:

   1. Merge to `main` a pull request with the fix and `git revert <release commit>`. The revert takes the manifest, the version numbers and the changelog back to the last published release.
   2. Take the label off the merged release pull request: `gh pr edit <number> --remove-label "autorelease: pending"`.
   3. Run the failed job of `release-please.yml` again. It opens a new release pull request, counted from the last published release, so with the same version unless the fix calls for a higher one (then write its `whats-new/<version>.json`).

   Do both 1 and 2. While the label is there release-please opens no release pull request; with the label off and no revert it finds no tag for the version in the manifest, and the next changelog lists every commit back to `last-release-sha`.
2. The merge makes the workflow create the `v<version>` tag and the GitHub Release (a draft), with the changelog as its notes, and start the two release workflows on that tag:
   - `.github/workflows/desktop.yml` builds the installers on the three systems, tries them, and attaches them with `SHA256SUMS.txt` to the Release. The Release is a draft meanwhile (`draft` and `force-tag-creation` in `release-please-config.json`), which only the repository's people see. The workflow also puts the text for people at the top of the Release's page, in English with the Spanish folded, and the GitHub account of each commit's author on its line (`.github/scripts/release-page.mjs`); if that fails the page keeps the plain list, and `GH_REPO=otea-dev/otea node .github/scripts/release-page.mjs v<version>` writes it again. If one system could not be built, nothing is published: run the failed jobs of `desktop.yml` again.
   - `.github/workflows/npm-publish.yml` checks the tag against the package version, packs and tries the package, and **stages** `@otea/cli` on npm.
3. **Approve the staged version on npm** (below), wait until npm gives it, and close its issue. That is the only manual step after the merge. The Release is a draft until then: the repository, the downloads, the app's updater and npm all go on with the version before. Closing the issue starts `.github/workflows/release-after-npm.yml`, which checks that npm really gives the version and publishes the Release with its installers and its page (if the installers are still being built, `desktop.yml` publishes it when they are there). Closed too early, the issue is opened again; for a version you rejected, close it as not planned and delete the draft and its tag.

The npm workflow does not publish, it stages (`npm stage publish`), so the version is not public until someone with 2FA approves it. When the staging works, the workflow opens an issue titled `Approve @otea/cli <version> on npm`, assigned to the owner and labeled `release` (GitHub emails the assignee), and writes the same text to the run's summary. In the issue:

1. Open `https://www.npmjs.com/package/@otea/cli`, then the **Staged Packages** tab, review the version and choose **Approve** (npm asks for 2FA). Or run `npm stage approve <stage-id>`, with the id from the issue.
2. Tick the checks in the issue (`npm view @otea/cli@<version> version`, a clean `npm i -g @otea/cli`), then close it.

A re-run of the workflow does not open a second issue while the first one is open. A version with a prerelease suffix is staged under the `next` tag, which `npm i -g @otea/cli` never installs.

How it fits together, for when something breaks:

- The workflow uses the run's `GITHUB_TOKEN`, with no secret. GitHub starts no workflow for what that token creates (the release pull request, the tag) except a `workflow_dispatch`. So `release-please.yml` starts `desktop.yml` and `npm-publish.yml` itself, with `gh workflow run --ref <tag>`, and runs `ci.yml` and `cla.yml` on the release pull request's branch so that the required checks exist. Because the tag push fires nothing, a release runs each workflow once. A `v*` tag pushed by a person still runs both workflows (and `desktop.yml` creates the Release then), which is the way to release by hand if `release-please.yml` ever fails.
- `exclude-paths: ["site"]` in `release-please-config.json` keeps the commits that touch only `site/` (the public website) out of the version and the changelog. release-please drops a commit only when every file of it is under an excluded folder, and it matches folders only, never a single file. So a website change goes in its own commit, apart from any change to the app or to a file at the repository's root.- The two release workflows are not reusable workflows called from `release-please.yml`: npm trusted publishing checks the name of the workflow that calls `npm`, and for a called workflow it checks the caller's, so the trusted publisher on npm (`npm-publish.yml`) would stop matching.
- If a run of `npm-publish.yml` fails after the tag exists (a failing check, say), fix `main`, then run **Actions > Publish to npm > Run workflow** from the tag with **publish** checked. Nothing has reached npm before the staging step, so this is safe to repeat. The run uses the workflow file of the tag, so a fault in the workflow itself is fixed by the next version. The same for `desktop.yml` from the tag (it replaces the files on the Release).
- `bootstrap-sha` and `initial-version` in `release-please-config.json` only matter until the first release is merged: they cut the first changelog at a recent commit, and make the first version `0.1.0`. After it, the manifest records the version and they can be deleted.
- Moving to a GitHub App or personal access token for release-please (`token:` in the workflow) would make GitHub start the workflows by itself, and the dispatch steps could then go. Do not keep both, or each release runs twice.

The package is the bundled CLI (`dist/cli`, built by `npm run build`: esbuild takes the source and the packages it uses into a dozen files, so a call reads a few files instead of ~250 modules; `dist/cli/THIRD_PARTY_LICENSES.txt` carries the licenses of the packages bundled), the built UI (`ui/dist`), the presets and the schemas. `prepack` builds both, so `npm pack` and `npm publish` always carry a fresh build. Node does not strip types from files under `node_modules`, which is why an installed package runs `dist/` while a checkout runs `src/` directly. `src/cli/startup.test.ts` holds the budget of files a call may load (`otea --version` loads three at most, `otea --help` under twenty), so a new import that pulls a heavy graph into every call fails there. To try what would ship, run `npm pack`, then install the `.tgz` into a throwaway prefix (`npm i -g --prefix <folder> <file>.tgz`). A manual run of the npm workflow (Actions > Publish to npm > Run workflow, **publish** unchecked) does the checks, the pack and `npm stage publish --dry-run`, and stages nothing and opens no issue.

### One-time setup

- **GitHub:** in Settings > Actions > General, under Workflow permissions, check **Allow GitHub Actions to create and approve pull requests**. Without it release-please cannot open the release pull request.
- **npm:** see below.
- **The website (Cloudflare):** Cloudflare Workers Builds, connected to this repository, builds and deploys `site/` (a static site; its Worker is `otea-site`, set in `site/wrangler.jsonc`). No GitHub Action deploys it and no token is stored here. In the Worker's **Settings > Build**:
  - Git repository: this one; production branch `main`; branch builds on, so a pull request gets a preview.
  - Root directory: `site`.
  - Build command: `npm ci && npm run build && npm run check:links && npm run check:docs` (the quick checks; the browser tests run in `ci.yml`, which Cloudflare does not wait for).
  - Deploy command: `npx wrangler deploy`. Preview command: `npx wrangler preview`.
  - Build variable `NODE_VERSION` = `24` (`site/.node-version` says the same).
  - Build watch paths (from the repository root), include: `site/*, ui/src/*, ui/public/otea-idle.svg, docs/*, package.json`. The site is made from those files; `package.json` gives the version its header shows once a release is out.
  - The domain: **Settings > Domains & Routes > Add > Custom domain** `otea.lartweib.com` (the `lartweib.com` zone must be on the same account). `site/wrangler.jsonc` has no route and `workers.dev` is off.

  The previews of other branches are public: anyone with the link can read them.

### npm one-time setup

The workflow signs in to npm with trusted publishing (OIDC), so no token is stored, and it only stages: a person approves each version. The owner of the `@otea` scope sets it up once:

1. On npmjs.com, sign in as a member of the `@otea` organization who can publish the package.
2. Open the package: `https://www.npmjs.com/package/@otea/cli`, then **Settings**.
3. Under **Trusted publisher**, choose **GitHub Actions** and fill in: organization or user `otea-dev`, repository `otea`, workflow filename `npm-publish.yml`, environment name left empty.
4. Make it **stage-only**: leave **Allow npm publish** unchecked, so the publisher can only run `npm stage publish`. A plain `npm publish` from the workflow is rejected. Save.
5. Optional, once the first release works: under **Publishing access**, choose **Require two-factor authentication and disallow tokens**, so only an approved staged version reaches npm.

There is no token fallback: npm plans to remove token publishing that bypasses 2FA in January 2027, and a stage-only publisher makes it pointless. Staging needs npm 11.15.0 or later, which the workflow installs.
