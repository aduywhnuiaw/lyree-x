# Wave 2 — packaging polish

Status: ready for review (local checks green; signing keys, pinned full-installer
assets and clean-VM QA remain external blockers)
Branch: `chore/installer-polish` (based on `main` `dad7a56`)
Date: 2027-01-02
Scope: Whisper model path alignment, installer license assets, updater
presentation tests, dead code cleanup. No push/merge, no binaries/models/keys
committed.

## Changes

### 1. Whisper model path alignment

- Verified the full-installer layout: `src-tauri/tauri.full.conf.json` maps
  `resources-full/models/ggml-small.bin` → `models/ggml-small.bin`; Tauri NSIS
  `installMode: "currentUser"` installs to `%LOCALAPPDATA%\Lyree X`, and on
  Windows Tauri's `app.path().resource_dir()` is the directory containing the
  executable (`tauri-utils` 2.11.0 `platform.rs`: "Windows always includes the
  resources in the executable folder"). The bundled model therefore lands at
  `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` and is reachable as
  `<resource_dir>/models/ggml-small.bin`.
- `src-tauri/src/lib.rs`:
  - added pure `resolve_whisper_model_dirs(models_dir_env, app_local_data_dir,
    resource_dir, local_app_data)` and `normalized_path_key`/`same_path`
    (strips Windows `\\?\` verbatim prefix, unifies separators, lowercases,
    dedupes preserving first occurrence).
  - `whisper_model_dirs` now feeds Tauri app local data dir, Tauri resource
    dir and `%LOCALAPPDATA%` into the resolver; it no longer fails the whole
    lookup if `app_local_data_dir()` is unavailable.
  - priority: `LYREE_MODELS_DIR` → app local data
    (`%LOCALAPPDATA%\com.lyreex.app\models`) → `resource_dir()/models`
    (`%LOCALAPPDATA%\Lyree X\models` in the installed app) → legacy
    `%LOCALAPPDATA%\Lyree X\models` / `%LOCALAPPDATA%\LyreeX\models`; explicit
    UI file/id and `LYREE_WHISPER_MODEL` still win before directory scanning
    (`lyree_whisper::resolve_model` unchanged).
  - unit tests (temp dirs, sparse 2 MB placeholder files, no real model):
    priority + env path-list order, dedupe when `resource_dir()` equals the
    install dir, legacy fallback when the resource dir differs, discovery of
    the installer `models/ggml-small.bin`, user app-data override, catalog
    fallback, env override precedence.
- App-only update safety: base `src-tauri/tauri.conf.json` resources contain no
  `models/`, `ffmpeg/` or `resources-full/` entries; `release-preflight.mjs`
  (tested) and `check-licenses.mjs` now fail if that changes, so app-only
  updates never bundle or replace the model/FFmpeg.
- Docs aligned: `docs/WHISPER.md`, `docs/RELEASE.md`, `docs/UPDATE.md`,
  `THIRD_PARTY_NOTICES.md`, `docs/LICENSING.md`, `docs/planning/STATUS.md`
  (model-dir alignment closed; model license confirmation remains open).

### 2. Installer license assets

- Copied the six actual `LICENSE` files verbatim from the installed
  `@fontsource` packages (`npm.cmd install`) into `docs/licenses/fonts/`:
  `OFL-1.1-Caveat.txt` (5.3.1), `OFL-1.1-IBM-Plex-Mono.txt` (5.3.2),
  `OFL-1.1-IBM-Plex-Sans.txt` (5.3.1), `OFL-1.1-Oswald.txt` (5.3.1),
  `OFL-1.1-Playfair-Display.txt` (5.3.1), `OFL-1.1-Unbounded.txt` (5.3.1).
  Each includes the real upstream copyright line(s) and the full SIL Open Font
  License 1.1 text; no copyright holders were invented.
- Added `docs/licenses/README.md` (installer notices index), mapped to
  `notices/README.md` in both `src-tauri/tauri.conf.json` and
  `src-tauri/tauri.full.conf.json`.
- Added `notices/fonts/OFL-1.1-*.txt` mappings for all six families to both
  configs (full config keeps its duplicate notice mappings plus
  `notices/FFmpeg-LICENSE.txt`, FFmpeg binaries and model).
- `scripts/release-preflight.mjs`: exports `FONT_LICENSE_FILES` and
  `BASE_NOTICE_TARGETS`; validates every `@fontsource/*` production dependency
  has an OFL mapping, each license file exists, contains `Copyright` and
  `SIL OPEN FONT LICENSE Version 1.1`, both configs map every notice/font
  target from the expected source, README exists, and the base app-only config
  contains no `models/`/`ffmpeg/`/`resources-full/` resources.
- `scripts/check-licenses.mjs`: imports the shared mappings and checks font
  packages, OFL texts/copyright, base/full notice mappings and the app-only
  exclusion guard.
- `scripts/release-scripts.test.mjs`: new test asserting the six mappings,
  license contents and both installer resource maps (14 tests total).
- `THIRD_PARTY_NOTICES.md` now lists the actual copyright lines per family,
  the bundled `notices/fonts/` paths and updated installer/notices layout;
  `docs/LICENSING.md` updated accordingly.

### 3. Updater presentation polish and tests

- Extracted pure view models into
  `src/features/updates/updatePresentation.ts`:
  - `describeUpdateDialog(state)` — title, description, notes fallback,
    size/date labels, download percent/progress width/indeterminate state,
    verifying/installing/restarting stage labels, failure message and retry
    label, close/dismiss permission.
  - `describeUpdateBanner(state)` — visibility (hidden when dismissed or no
    update), failed/available title, meta line, action label, deferred message.
  - `describeSettingsView(updater, onOpenUpdate)` — version label, status,
    error flag, unconfigured reason, last-checked label, check button
    enabled/label/action, update button visibility/label/action (opens dialog
    for an available update, calls `updater.install` for failed-install retry).
- `UpdateDialog.tsx`, `UpdateBanner.tsx` and `SettingsPanel.tsx` now render
  from these view models (no behavior change to the existing UI).
- Added `src/features/updates/updatePresentation.test.ts` (12 tests) covering
  dialog states, unknown/known Content-Length progress, signature/install/
  restart stages, install/check failures, banner dismissal and failure state,
  and `SettingsPanel` version/check/update logic with a mocked updater object
  (`checkNow`/`install` spies, `onOpenUpdate` callback).
- `docs/UPDATE.md` documents the new view-model tests and notes that real
  download → minisign verification → silent NSIS install → restart still needs
  the real keypair, a published release and a clean VM.

### 4. Cleanup

- Removed the unused `SettingsContextPanel` from
  `src/features/shell/ContextPanels.tsx` (no remaining references; `App.tsx`
  uses the real `SettingsPanel`).
- Updated `docs/planning/STATUS.md` open item for model dir alignment (license
  confirmation still open); `CHANGELOG.md` Unreleased entry added.

### 5. Documentation

- Updated `docs/RELEASE.md`, `docs/UPDATE.md`, `docs/WHISPER.md`,
  `docs/QA.md`, `docs/qa/install-clean-vm.md`, `docs/LICENSING.md`,
  `THIRD_PARTY_NOTICES.md`, `docs/licenses/README.md`,
  `docs/planning/STATUS.md`, `CHANGELOG.md`.

## Checks run (Windows, Node 26.15.1, Rust 1.101.0)

- `node scripts/release-preflight.mjs` — OK (version 0.0.1).
- `node --test scripts/release-scripts.test.mjs` — 14 passed / 0 failed.
- `node scripts/check-licenses.mjs` — 89 checks passed.
- `npm.cmd run lint` (`tsc --noEmit`) — pass.
- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — 348 passed, 28 files (was 336 / 27; +12
  `updatePresentation` tests).
- `npm.cmd run build` — pass (Vite production bundle).
- `scripts\cargo-env.cmd fmt --all --check` — pass.
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings` —
  pass.
- `scripts\cargo-env.cmd test --workspace` — 90 tests passed (lyree-audio 23,
  lyree-core 7, lyree-media 17, lyree-whisper 34, lyree-x 9; +2 model-dir
  tests).
- `scripts\cargo-env.cmd check -p lyree-x --all-targets` — pass.
- Workflow YAML: both `.github/workflows/ci.yml` and
  `.github/workflows/release.yml` parse with PyYAML 6.0.4. `actionlint` is not
  installed on this machine (not run).
- `npx.cmd tauri info` — reads config; Tauri 2.13.0, updater plugin 2.14.1 /
  JS 2.14.1, CSP present.

## Remaining external steps (not done here)

- Generate the real updater minisign keypair; set GitHub secrets
  `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and
  variable/secret `TAURI_UPDATER_PUBKEY` (never commit keys).
- Configure `LYREE_FFMPEG_LGPL_URL`/`LYREE_FFMPEG_LGPL_SHA256` (LGPL-only
  FFmpeg, no GPL x264/x265) and `LYREE_WHISPER_MODEL_URL`/`SHA256`; confirm and
  add the Whisper model weights license notice before bundling.
- Optional Authenticode certificate (`WINDOWS_CERTIFICATE` /
  `WINDOWS_CERTIFICATE_PASSWORD`).
- Build the real full installer + app-only package from a `v*` tag, verify
  `notices\fonts\` and `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` on a
  clean Windows 10/11 VM (no admin, offline WebView2, RU/EN, `.lyrx`), and run
  the update/rollback matrix in `docs/qa/install-clean-vm.md` (real download,
  signature verification, silent install, restart, bad signature, offline,
  deferral during export).
- Add the `## [X.Y.Z]` release notes section to `CHANGELOG.md` at release time
  and publish the draft only after explicit user approval.
