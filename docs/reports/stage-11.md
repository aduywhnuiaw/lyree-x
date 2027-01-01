# Stage 11 — Production installer

Status: ready for review (implementation on `chore/release-packaging`; clean-VM
QA and real asset signing pending — do not merge before review)
Branch: `chore/release-packaging` (rebased onto `origin/main` `6ae4710`:
Stages 5–10 + audio improvements + UI/a11y polish + security/licensing/CI baseline)
PR: not opened yet (subagent branch; no push/merge)
Date: 2027-01-02

## What was done

- Tauri NSIS production configuration in `src-tauri/tauri.conf.json`:
  - per-user install (`installMode: "currentUser"`, `%LOCALAPPDATA%\Lyree X`, no admin);
  - offline WebView2 installer (`webviewInstallMode: "offlineInstaller"`, silent);
  - bundled VC++ runtime DLLs (`bundleVCRuntime: true`) instead of a separate redist install;
  - `.lyrx` file association (`fileAssociations`), installer/uninstaller icon;
  - RU/EN installer languages (`["Russian", "English"]`, `displayLanguageSelector: true`);
  - license page (`licenseFile: "../LICENSE"`, AGPL-3.0-or-later);
  - bundled resources: `notices/THIRD_PARTY_NOTICES.md`, `notices/LICENSE.txt`,
    `notices/FFmpeg-SOURCE-OFFER.md` (from `docs/licenses/FFmpeg-SOURCE-OFFER.md`);
  - `allowDowngrades: false`, `createUpdaterArtifacts: true`;
  - app metadata (publisher, copyright, category, descriptions, homepage, license).
- Full-installer overlay `src-tauri/tauri.full.conf.json` (merged with
  `--config`) adds the heavy resources that cannot live in git:
  `ffmpeg/ffmpeg.exe`, `ffmpeg/ffprobe.exe`, `notices/FFmpeg-LICENSE.txt`,
  `models/ggml-small.bin`. In the NSIS install dir (`%LOCALAPPDATA%\Lyree X`)
  the model lands at `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` and FFmpeg
  at `%LOCALAPPDATA%\Lyree X\ffmpeg\`.
- `src-tauri/src/lib.rs`: `prepend_bundled_ffmpeg_to_path()` puts the bundled
  `ffmpeg\` folder first in `PATH` at startup when present, so existing
  `ffmpeg`/`ffprobe` invocations use the bundled LGPL binaries; dev builds
  keep using the system `PATH`.
- `scripts/stage-release-resources.mjs`: downloads/extracts the pinned LGPL
  FFmpeg zip and Whisper model (or copies local dirs), verifies SHA-256,
  requires an FFmpeg license text, writes `resources-full/.staged.json`.
- `scripts/release-preflight.mjs` validates installer config, versions,
  resources, capabilities and the release workflow; CI job `Release config`
  runs it plus `node --test scripts/release-scripts.test.mjs`.
- `docs/RELEASE.md` (installer/signing/release gate/rollback),
  `docs/qa/install-clean-vm.md` (clean-VM checklist template),
  `docs/licenses/FFmpeg-SOURCE-OFFER.md` (LGPL source offer + relinking note),
  updated `THIRD_PARTY_NOTICES.md`, `docs/QA.md`, `CHANGELOG.md`, `.gitignore`.
- `src-tauri/tauri.conf.json` registers the updater plugin + `updater_info`
  command needed by Stage 12 (same branch, see `docs/reports/stage-12.md`).

## What was not done

- No real LGPL FFmpeg build or Whisper model was downloaded or bundled here
  (huge binaries are intentionally absent from git; CI stages them from
  checksum-pinned repository variables).
- No full NSIS installer was built locally (avoided a ~300 MB+ bundle, WebView2
  offline installer download and signing keys); config is validated by
  `tauri info`, `cargo check`/clippy/tests, `tauri build --debug --no-bundle`
  (app launches on WebView2) and the preflight script.
- Clean Windows 10/11 VM runs are not executed — no clean VM available in this
  environment. `docs/qa/install-clean-vm.md` is a checklist template, not
  evidence.
- Opening a `.lyrx` path passed on the command line is not wired to the app
  yet (association is registered by the installer; the app does not read CLI
  arguments).
- No Authenticode signing (optional; workflow supports
  `WINDOWS_CERTIFICATE`/`WINDOWS_CERTIFICATE_PASSWORD`).

## How to run / test

```powershell
node scripts/release-preflight.mjs
node --test scripts/release-scripts.test.mjs
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
cargo check -p lyree-x --all-targets
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npx.cmd tauri info
```

Stage resources locally and build the full installer (needs real LGPL FFmpeg
and model, plus signing env; see `docs/RELEASE.md`).

## Demo

- Screenshots: none yet (installer UI not built).
- Video: none.
- Exported file: none.
- Benchmarks: none.

## Acceptance criteria

- [ ] One EXE; no external downloads. (config: offline WebView2; full build pending real assets)
- [ ] No admin required. (config: `currentUser`; VM run pending)
- [ ] Works offline. (config; VM run pending)
- [ ] Projects survive uninstall. (NSIS behavior configured; VM run pending)
- [ ] Evidence in `docs/qa/install-*.md`. (template created; evidence pending)

## Tests

- `cargo fmt --all --check`: pass
- `cargo check -p lyree-x --all-targets`: pass
- `cargo clippy --workspace --all-targets -- -D warnings`: pass
- `cargo test --workspace`: pass (88 tests total incl. 6 `updater_config` tests + Stage 5–10 suites)
- `npm.cmd run lint`/`typecheck`: pass
- `npm.cmd run test`: 336 passed (Vitest, 27 files incl. Stage 5–10 + polish suites + updater/export guard tests)
- `npm.cmd run build`: pass
- `node scripts/release-preflight.mjs`: OK (also validates production CSP /
  `devCsp` / `freezePrototype` and rejects `:default` permission sets)
- `node --test scripts/release-scripts.test.mjs`: 13 passed
- `node scripts/check-licenses.mjs` / `npm.cmd run check:licenses`: 40 checks passed
- `npx.cmd tauri info`: parses config; sees `tauri-plugin-updater` 2.14.1
- `tauri build --debug --no-bundle`: pass (embedded frontend; app launches in
  WebView2, `updater_info` works, no console errors — see Stage 12 report)
- Full NSIS installer build / signing: not performed (needs signing key, LGPL
  FFmpeg and Whisper model assets)
- Clean-VM manual QA: not performed (pending)

## Performance

- UI / Preview / Analysis / Export / Memory: not affected; installer size not
  measured (no full bundle built).

## Known issues / risks

- The full installer cannot be produced until the LGPL FFmpeg and Whisper
  model sources and their SHA-256 values are configured; the workflow fails
  preflight loudly instead of shipping an incomplete "full" installer.
- `bundleVCRuntime: true` requires the VC.Redist component on the build machine
  (present on `windows-latest`); untested locally.
- The `docs/qa/install-clean-vm.md` checklist is pending.
- `tauri.full.conf.json` pins the model file name `ggml-small.bin`; changing
  the model requires editing both the config and the staging script
  (`LYREE_WHISPER_MODEL_NAME` is rejected if it differs).

## Decisions needed

- Confirm the GitHub repository owner/name in the updater endpoint
  (`aduywhnuiaw/lyree-x` matches `Cargo.toml` repository) and whether the
  landing/release repo will stay public.
- Pick and pin the LGPL FFmpeg build (e.g. BtbN LGPL) and Whisper model
  (`small` vs `large-v3-turbo` q5) URLs + SHA-256 and store them as repo
  variables.

## Next stage

Stage 12 (in-app updates and release gating) is implemented on the same
branch — see `docs/reports/stage-12.md`.
