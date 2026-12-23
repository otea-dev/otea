# Otea desktop app

The UI of `otea serve` in a window, with its state on the desktop: a static app icon, the count of what is yours on the Windows taskbar, the macOS Dock badge and a tray that carries the living mark (see "The desktop shell" in `../DESIGN.md`). Installed, it is how people get Otea: it carries the CLI, puts `otea` on PATH and updates itself from GitHub Releases.

It is its own package so the CLI never installs Electron: the root `npm ci` does not touch this folder.

## What the app does

- **Opens a project.** The first run shows the picker: **Open folder** (a folder that is not in a project yet asks before `otea init`) or **Create project** (`otea init` in the folder chosen). Later runs reopen the last project; **Switch project…** in the tray menu goes back to the picker, with the recent projects (`recent-projects.json` in Electron's user data folder).
- **Runs the server itself.** If `otea serve` of the app's version already runs, the app attaches to it and leaves it running; one of another version it never attaches to (an older background one it replaces, on the same port; a terminal's or a newer one it asks about first). Otherwise it starts `otea serve --no-open` and stops it when it switches project or quits. There is no console.
- **Carries the CLI.** The packaged app has the Otea CLI in `resources/otea` and runs it on its own Electron as Node (`ELECTRON_RUN_AS_NODE`, as VS Code runs `code`), so no Node or npm is needed. `resources/bin` holds the commands that run it: `otea` (a shell script for macOS, Linux and Git Bash) and `otea.cmd` (cmd and PowerShell). What the CLI gives for later (the MCP server `otea connect` prints, `otea hook install`'s hooks) runs the app's Electron the same way.
- **Puts `otea` on PATH.**
  - Windows: the installer adds `resources\bin` to the user's PATH (never the machine's) and the uninstaller takes it off; an update keeps it. `build/path.ps1` does it, `build/installer.nsh` calls it.
  - macOS: the app is dragged to Applications, so its tray menu offers **Install the otea command**: a symlink `/usr/local/bin/otea` to the app's `bin/otea`, after asking (and macOS asks for an administrator's password when that folder is not writable).
  - Linux: the deb links `/usr/bin/otea` (and `/usr/bin/otea-desktop`, the app) and removes them with the package. The AppImage is the app alone: for the command, install the deb.
- **Updates quietly** (electron-updater, from the GitHub Releases of `otea-dev/otea`). It checks at start and every 4 hours, downloads in the background and then shows a small notice in the window's corner, "Otea se actualizó · reiniciar" ("Otea updated · restart"), and an item in the tray menu. Nothing restarts until the person clicks it; an update downloaded is applied anyway when Otea next quits. It goes on looking after one is ready, and a newer one takes its place: electron-updater keeps one file and empties it before it fetches another version, so nothing installs until the newer is whole (`src/electron-port.ts`; on a Mac the file is handed to Squirrel only when it is installed, since Squirrel applies what it was given whatever comes after). "Restart and update" looks first and waits for a newer one (`src/updates.ts`), and is called off if the window goes out of sight meanwhile. A download that does not move for a minute is cancelled. A Mac app applies an update only when it is signed, so until then the Mac app says "Salió Otea x.y.z · descargar" and opens the release page.
- **Keeps the terminal's `otea` in step** (`src/terminal-npm.ts`, `terminal-sync.ts`, `terminal-install.ts`). At its start (a few seconds in) and when the window "What is new" opens, the app finds the `otea` the PATH leads to. Only when it is the global npm package `@otea/cli` (proved from files: the package folder beside the command, a real folder, its `package.json` name and plain x.y.z; not an `npm link`, a checkout, pnpm, yarn, Volta or the app's own command) and older than the app, it runs npm on exactly the app's version: node on the `npm-cli.js` of the same installation (the prefix's own, else beside the `node` the PATH leads to; never the working folder), `install --global --prefix <that prefix> @otea/cli@<version> --ignore-scripts …`, from `terminal-sync/` in the user data folder, no shell, with a 5 minute limit that ends the tree by PID. It never asks for administrator rights: a folder it cannot write only shows the command. A version npm does not have yet is not an error (a release can be public before npm's): it looks again after 15 minutes, 1 hour and 4 hours, and at the next start. Afterwards `otea --version` is asked again; only that answer is said, and an install that left it unusable is undone once (the earlier version put back). Agents that are running `otea` meanwhile are not waited for: on Windows npm replaces the folder under a live `otea wait` and the process goes on (tried for real), and a wait that may never end would be no update. A switch in the window (`updateTerminal` in `settings.json`, on by default) turns it off. Which `otea` wins when both are there: the PATH's order. On Windows the installer appends the app's folder to the end of the user's PATH, so an npm `otea` (npm's folder is there before) wins; on Linux the `.deb`'s `/usr/bin/otea` usually comes after `/usr/local/bin` and a user prefix; on macOS the app's link and a Homebrew npm both want `/usr/local/bin/otea`.
- **Notifies.** What the server would push to a paired phone (something is yours, an agent asks you, an agent answered your note, an item got stuck, work waits for an agent and nobody is listening), the app shows as the system's own notifications, also with the window closed to the tray; clicking one opens the item. It listens on `/api/notify/stream`; what is told and the quiet hours are chosen in Preferencias › Avisos, in the app's window.
- **Zooms** (`src/zoom.ts`). The app has no menu, so Electron's zoom shortcuts are read here: Ctrl (Cmd on a Mac) with +, = , - and 0, the numeric pad's too, and Ctrl with the wheel; browser steps between 50 % and 300 %, one value for every page of the window, kept as `zoom` (a percent) in `settings.json`. Preferencias › Ventana shows it with a step each way and `Volver al 100 %`. Only the app: a browser has its own.
- Closing the window keeps Otea in the tray; quit from the tray menu. Settings live in `settings.json` in Electron's user data folder: `{ "askForAttention": true, "animateTray": true, "bringToFront": false }`. `bringToFront` is Preferencias › Avisos › "Bring Otea to the front when an agent asks" ("Traer Otea al frente cuando un agente pregunta"), off by default: a new thing that is yours only signals, with the system's notification and the taskbar or Dock count, and brings the window forward only when this is on. A click on a notification, the tray or the Dock always opens it.

On Windows 11 a new tray icon starts in the overflow (the ^ next to the clock); drag it to the taskbar or turn it on in Settings › Personalization › Taskbar › Other system tray icons.

## Run it (development)

From the Otea checkout, after the root `npm ci` and `npm run build:ui`:

```sh
cd desktop
npm ci
npm start -- --project <path to a project> [--port <n>]
```

`npm start` bundles `src/` into `dist/` (`build.mjs`, esbuild) and starts Electron on it. A checkout runs the checkout's CLI on the system's Node. `--project` is the folder an `otea` command would run in; without it, the folder `npm` was called from (`npm --prefix desktop start` from a project keeps that project). The app opens every project on this computer's one `otea serve` (one per Otea home): it uses the one running, whatever its port, or starts it on `--port` when given (for every project it opens), else on 4400 or the next free port.

## Package it

Electron Builder, not Electron Forge: it makes all the installers asked for (NSIS, dmg, AppImage, deb) from one config (`electron-builder.yml`), and writes the update metadata (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`) that electron-updater, its companion, reads from a GitHub Release. Forge would need a maker per format and its updater serves only signed Mac and Windows apps of public repos through update.electronjs.org.

```sh
npm run dist        # build.mjs, scripts/stage-cli.mjs, electron-builder --publish never
```

The icons come from one drawing, `src/marks.ts`: the app draws its window, tray and taskbar images from it at start-up, and `npm run icons` (`scripts/render-icons.mjs`, on this folder's Electron) writes the files that ship: `build/icon.ico` (Otea.exe, its shortcut and the installer, every size from 16 to 256 hinted on its own grid), `build/icon.png` (the Mac app) and the favicons and home-screen icons in `../ui/public`. A test fails when a drawing changes and its files were not rendered again.

`scripts/stage-cli.mjs` lays out the CLI in `stage/otea`: the root's `package.json`, `src` without tests, `ui/dist`, `presets`, `schemas` and the production dependencies. The installers land in `release/`. Packaging only builds for the system it runs on. CI builds Windows and Linux on a pull request and all three on a release's tag; a macOS build before that comes from the `macOS` workflow, run by hand on a branch (`.github/workflows/macos.yml`). That one is made on an Intel runner and only its Intel half is run; the tag's is made on an arm64 runner and tries the arm64 half.

## Release

`.github/workflows/desktop.yml` builds the installers and tries each on its runner (the steps: `.github/actions/desktop-package`): the bundled `otea` makes and reads a project, the app opens it (`OTEA_DESKTOP_SMOKE=1` makes the app open the project, print `OTEA_DESKTOP_SMOKE ok` and quit), the Windows installer puts `otea` on PATH and its uninstaller takes it off, the deb gives `/usr/bin/otea` and removing it takes it away. It runs on pull requests that touch `desktop/`, for Windows and Linux (the installers are kept as the run's artifacts for a week), and on `v*` tags, for the three systems, where it takes the version from the tag and publishes every installer and `latest*.yml` as the GitHub Release of that tag. The same tag publishes `@otea/cli` to npm (`.github/workflows/npm-publish.yml`). A release is made by merging the release pull request, which makes the tag: see "Releasing" in `../CONTRIBUTING.md`.

## Signing

Not set up yet: the installers are unsigned (the Mac app is ad-hoc signed). People see:

- **Windows**: SmartScreen's "Windows protected your PC": **More info** › **Run anyway**.
- **macOS**: Gatekeeper refuses the first open. Control-click Otea in Applications › **Open**, or on macOS 15 and later System Settings › Privacy & Security › **Open Anyway**.
- **macOS updates**: only a signed app can apply an update, so the Mac app announces a new version with a download link instead.

Signing is a drop-in: add these repository secrets and the release workflow signs (nothing else changes).

| Secret | For |
| --- | --- |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | the Windows code-signing certificate (.pfx, base64) and its password |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | the Developer ID Application certificate (.p12, base64) and its password; with it the build marks itself signed (`oteaMacSigned`), so the Mac app updates in place |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | notarization of the Mac app |

## Try an installer by hand

The Windows and Linux installers of a pull request are in its Desktop run's artifacts (Actions › the run › Artifacts), the macOS ones in the artifacts of a `macOS` run on its branch; a release's are on its page.

- **Windows**: run `Otea-Setup-<version>.exe` (SmartScreen: More info › Run anyway). The app opens on the picker: Create project in an empty folder; the window shows the project, the tray has the mark. Open a new terminal (cmd, PowerShell, Git Bash) in that folder: `otea projects current` answers without Node on PATH. Uninstall from Settings › Apps: a new terminal no longer finds `otea`, and the user PATH no longer lists `...\Programs\Otea\resources\bin`. The app is in `%LOCALAPPDATA%\Programs\Otea` (an install made before this name kept the folder it had, `otea-desktop`, until it is uninstalled), and uninstalling keeps your settings, recent projects and icons in `%APPDATA%\Otea`.
- **macOS**: open `Otea-<version>-mac.dmg`, drag Otea to Applications, Control-click › Open. Pick a project; in the tray menu choose Install the otea command (it asks first); a new terminal runs `otea projects current`.
- **Linux**: `sudo apt install ./Otea-<version>-amd64.deb`, open Otea from the applications menu, then `otea projects current` in a terminal; `sudo apt remove otea-desktop` takes `otea` away. Or `chmod +x Otea-x86_64.AppImage` and run it (the app only).
- **Updates**: install an older release, publish a newer tag, start the old app: within a minute the corner says "Otea se actualizó · reiniciar"; clicking it restarts into the new version.

## Look at the update's moments

`OTEA_DESKTOP_FAKE_UPDATE=<folder> npm start` (a development run only, never a packaged app) swaps the real feed for a pretend one: nothing is downloaded or installed (`src/fake-updates.ts`). The folder holds `fake.json` (`version`, `mode` `install` or `notify`, `current`, `fail`: `check`, `download` or `notes`, `versions` for the ones in between, `slowMs` for a download with progress) and `whats-new.json` for the pretend version, with `whats-new/<version>.json` for the others. Give it its own `--user-data-dir` and `OTEA_HOME`.

## Check it

```sh
npm run typecheck   # needs this folder's npm ci (Electron's types)
npm run build       # the bundle in dist/
npm test            # the pure parts, with the root's vitest; the root npm test runs them too
```

The tests cover the decisions behind adapters: when to check for updates and what to say (`updates.ts`), the recent projects and what opens first (`recent.ts`), the macOS command link (`command-link.ts`), the Windows PATH script in its dry mode (`build/path.ps1 -Current`), and the `otea` commands against a fake app layout (`bin/`).
