# QA

This file is filled in as stages land. The full release matrix is in `docs/planning/RELEASE.md`.

## Stage 0 checklist

- [ ] App opens in `tauri dev`.
- [ ] Shell renders at 1440×900 and 1280×800 without clipping.
- [ ] WebCodecs support check returns per-codec results.
- [ ] 1080p H.264 encode test produces chunks.
- [ ] FFmpeg version command returns a version.
- [ ] 5-second test clip is generated and plays in the spike panel.
- [ ] Canvas 3-layer FPS is measured.
- [ ] `cargo test --workspace` is green.
- [ ] `npm run typecheck`, `npm test`, `npm run build` are green.
- [ ] NSIS installer builds and installs on the local machine.

## Stage 11 — production installer checklist

Config/automation checks that run without a full installer build:

- [x] `node scripts/release-preflight.mjs` passes (NSIS currentUser, offline
      WebView2, `.lyrx` association, languages RU/EN, license page,
      `createUpdaterArtifacts`, updater endpoint, capabilities, versions).
- [x] `node --test scripts/release-scripts.test.mjs` passes (staging, manifest,
      preflight, draft-only workflow guard).
- [x] `tauri info` reads the config with `tauri-plugin-updater` 2.14.1.
- [x] `tauri build --debug --no-bundle` builds and launches on WebView2
      (re-run on final `origin/main` `6ae4710`: Stages 5–10 + audio + UI/a11y
      polish + strict production CSP + updater); `updater_info` returns version
      `0.0.1` + `configured: false` with the placeholder key; the Settings rail
      button is active (`aria-current="page"`) and shows the real
      `SettingsPanel` with the unconfigured notice
      (`docs/qa/stage-12-settings-real-tauri.png`).
- [x] `cargo test --workspace` includes the updater config tests (6 tests).
- [x] `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
      `cargo test --workspace` (88 tests incl. Stage 5–10 + 6 updater_config) and
      `cargo check -p lyree-x --all-targets` pass on `origin/main` `6ae4710`.
- [x] `node scripts/check-licenses.mjs` / `npm.cmd run check:licenses` — 40/40
      checks (CSP, minimal capabilities, npm licenses, notices keywords, ignore rules).
- [x] `npm.cmd run lint`, `typecheck`, `test` (336 tests, 27 files), `build` are green.

Clean-VM and installer evidence (pending — requires real LGPL FFmpeg + model
assets and signed build; see `docs/qa/install-clean-vm.md`):

- [ ] Full installer builds from a `v*` tag (full + app-only packages).
- [ ] Clean Windows 11 VM, standard user: install without admin, launch, create
      project, import, analyze, export, save, reopen, uninstall; projects remain.
- [ ] Clean Windows 10 VM without WebView2, offline: installer installs WebView2
      offline; app launches with no VC++ runtime error.
- [ ] No external downloads during install or normal use (only update check).
- [ ] Cyrillic paths, DPI 125/150, RU locale.
- [ ] Installer UI offers Russian and English; Russian is the fallback.
- [ ] `.lyrx` files show the Lyree X icon and open with the app.
- [ ] `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` exists after full install
      and is discovered by Whisper (`resource_dir()/models` /
      `%LOCALAPPDATA%\Lyree X\models`; see `docs/WHISPER.md`).
- [ ] `%LOCALAPPDATA%\Lyree X\notices\` contains `README.md`,
      `THIRD_PARTY_NOTICES.md`, `LICENSE.txt`, `FFmpeg-SOURCE-OFFER.md`,
      `FFmpeg-LICENSE.txt`, and `fonts\OFL-1.1-*.txt` for all six bundled
      font families (Caveat, IBM Plex Mono, IBM Plex Sans, Oswald, Playfair
      Display, Unbounded).

## Wave 2 packaging polish — automated checks

- [x] `node scripts/release-preflight.mjs` validates OFL-1.1 font license texts,
      `notices/README.md`, notices/fonts mappings in both installer configs,
      and that the app-only config bundles no `models/`, `ffmpeg/` or
      `resources-full/` resources.
- [x] `node scripts/check-licenses.mjs` checks font license texts/copyright
      lines and base/full notice mappings (plus existing license/security
      policy checks).
- [x] `cargo test --workspace` includes Whisper model-dir priority/dedupe/
      fallback tests in `src-tauri` using temp dirs and sparse files.
- [x] Clean-VM installer/update evidence remains pending (see
      `docs/qa/install-clean-vm.md`).

## Stage 12 — in-app updates checklist

Automated checks (green on the packaging branch):

- [x] Unit tests: updater state machine, controller (launch/6h/manual checks,
      export deferral, progress, signature failure, offline failure),
      render-activity guard, service event mapping.
- [x] Presentation/view-model tests (`updatePresentation.test.ts`): dialog
      titles/notes/progress/stages/failure labels, banner visibility and
      dismissal, Settings panel version/status/check/update-button logic with a
      mocked updater (`checkNow`/`install` spies, `onOpenUpdate` callback).
      Real download → minisign verification → silent install → restart is not
      covered by unit tests and still requires signing keys, a published
      release and a clean VM.
- [x] Stage 10 export wiring: `ExportQueue.runJob` and
      `ExportDialog.exportTextOverlay` hold `beginRenderActivity("export")`
      and release it in `finally`; `src/features/export/queue.test.ts` asserts
      busy during the job and released after success, error and cancellation.
- [x] Rust tests: `updater_info` placeholder/real key detection.
- [x] Release manifest script produces `latest.json` with the app-only package
      URL, base64 signature, size and SHA-256, plus `release-notes.md` and
      `SHA256SUMS.txt`.
- [x] Release workflow is draft-only and fails preflight if signing secrets or
      the real public key are missing.

Manual update QA (pending — requires a real keypair and a published release):

- [ ] Install v1; CI builds v2 as draft; app does not see it.
- [ ] Publish v2 after approval; app sees it via manual check / launch / 6 h.
- [ ] Update in-app: banner → dialog (version, notes, size) → Later / Update.
- [ ] Progress is shown; signature verification happens before install.
- [ ] Silent install restarts the app on v2 without manual installer download.
- [ ] Model (`%LOCALAPPDATA%\Lyree X\models`), projects and settings preserved.
- [ ] Bad signature is rejected; v1 keeps working.
- [ ] Offline check fails gracefully; no crash or repeated network spam.
- [ ] Failed install leaves v1 working.
- [ ] Update is deferred while an export/render is active.

## Evidence

Store screenshots and logs in `docs/qa/` and link them from the stage report.
