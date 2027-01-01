# Stage 12 — In-app updates and release gating

Status: ready for review (implementation on `chore/release-packaging`; real
signing key, published release and clean-VM update QA pending)
Branch: `chore/release-packaging` (rebased onto `origin/main` `6ae4710`:
Stages 5–10 + audio improvements + UI/a11y polish + security/licensing/CI baseline)
PR: not opened yet (subagent branch; no push/merge)
Date: 2027-01-02

## What was done

- **Updater plugin**: `tauri-plugin-updater = "2.14.1"` (MIT OR Apache-2.0)
  registered in `src-tauri/src/lib.rs`; `@tauri-apps/plugin-updater` 2.14.1
  added to `package.json`/`package-lock.json`; `Cargo.lock` updated.
- **Least-privilege capabilities**: `updater:allow-check` +
  `updater:allow-download-and-install` (not `updater:default`).
- **Updater config** (`plugins.updater`): https endpoint
  `https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json`,
  `requireSignedVersion: true`, `windows.installMode: "quiet"`, placeholder
  `pubkey` (`REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY`) that is replaced at
  release time via a generated `--config` override (never a real key in git).
- **`updater_info` Rust command** (`src-tauri/src/updater_config.rs`):
  returns current version, endpoint and whether a real base64 minisign public
  key is embedded; 5 unit tests. Placeholder builds report "not configured"
  and make no network calls.
- **Frontend updater**:
  - `updaterService.ts` — typed wrapper over `check()` /
    `downloadAndInstall()` with progress event mapping, `rawJson` size
    extraction, timeouts and feature detection;
  - `updaterState.ts` — pure reducer/scheduling/formatting/error mapping;
  - `updaterController.ts` — init, scheduled tick, manual check, install,
    dismiss, handle release;
  - `useUpdater.ts` — launch check after 3 s, 1-minute heartbeat gated by the
    6-hour interval, cleanup;
  - `UpdateBanner.tsx` — non-blocking banner with version/size/date and
    Позже/Обновить;
  - `UpdateDialog.tsx` — Radix dialog with current→new version, size, date,
    channel, Russian release notes, progress bar, signature/verification
    stage, error alerts, Позже / Установить и перезапустить / Повторить;
  - `SettingsPanel.tsx` — app version, update status, "Проверить обновления"
    button, "Обновить до X"/"Повторить установку", last-check time, deferral
    warning; Settings nav item shows an accent dot when an update is offered.
- **Export/render deferral**: `src/lib/renderActivity.ts`
  (`beginRenderActivity("export" | "render" | "transcode")`,
  `isRenderBusy()`, `subscribeRenderActivity`). Scheduled checks are deferred
  while busy and retried later; install clicks during busy show a warning and
  do not start a download. **Wired into Stage 10:** `ExportQueue.runJob`
  (`src/features/export/queue.ts`) and the direct ProRes 4444 overlay export
  (`ExportDialog.exportTextOverlay`) hold `beginRenderActivity("export", …)`
  for the whole job and release it in `finally`; `queue.test.ts` covers
  success, failure and cancellation.
- **Release workflow** (`.github/workflows/release.yml`):
  - `preflight` job: config validation + tag/version match + signing secrets;
  - `build` job (Windows): optional Authenticode import, resource staging,
    config override generation, full installer build, app-only build, asset
    collection, `latest.json` + release notes + `SHA256SUMS.txt`, signing
    `latest.json` → `latest.json.sig`, upload;
  - `draft-release` job (Ubuntu): verifies assets, refuses existing release,
    `gh release create --draft` only (never publishes);
  - manual `workflow_dispatch` on a branch produces an unsigned app-only
    smoke build artifact without creating a release.
- **Release scripts** (Node, no dependencies):
  - `scripts/release-preflight.mjs` (config validation, `--tag`,
    `--check-signing`, `--check-staged`, `--write-override`);
  - `scripts/stage-release-resources.mjs`;
  - `scripts/build-release-manifest.mjs` (`latest.json`, `release-notes.md`,
    `SHA256SUMS.txt`, `--checksums-only`, signature/changelog validation);
  - `scripts/release-scripts.test.mjs` (13 `node:test` tests).
- **CI**: new `Release config` job runs the preflight and release-script tests.
- **Stage 5–10 + polish integration** (rebased onto `origin/main` `6ae4710`:
  lyrics, text studio, Whisper, Pulse, manual editing, export/mediabunny,
  audio improvements #30, UI/a11y polish #31):
  all new main features, Rust commands/states (`whisper_*`, `export_cmd`,
  `WhisperJobs`, `ExportState`), dependencies and docs are preserved alongside
  the updater plugin, `updater_info`, Settings/update UI and release pipeline.
  Polish rail switching (`ContextPanels`, `activeRail`, `data-nav`,
  `aria-current`, focus refs, Escape cancel) is kept; the Settings rail section
  renders the real `SettingsPanel` instead of the placeholder; `UpdateDialog`
  uses the shared `useDialogReturnFocus(open, '[data-nav="settings"]')` helper
  for focus restoration. Cargo.lock/package-lock regenerated; preflight,
  license checks and full test suites green (336 frontend / 88 Rust tests).
- **Security baseline integration** (rebased onto `origin/main` `3d9c4d3`):
  strict production CSP + `devCsp` + `freezePrototype` preserved unchanged;
  capabilities = the 9 explicit baseline permissions + `updater:allow-check` +
  `updater:allow-download-and-install`; `release.yml` keeps workflow-level
  `contents: read` with `contents: write` only on the `draft-release` job and
  uses `checkout@v7`/`setup-node@v7`/`upload-artifact@v7`/`download-artifact@v8`;
  `ci.yml` keeps all baseline jobs and adds the `Release config` job;
  `scripts/release-preflight.mjs` also guards CSP, capabilities and workflow
  permissions; `docs/SECURITY_AUDIT.md` documents the integration.
- **Docs**: `docs/UPDATE.md` (full update design, latest.json schema, deferral,
  rollback, test matrix, what remains), `docs/RELEASE.md` (key generation,
  secrets, release steps, assets), updated `docs/QA.md`, `docs/qa/install-clean-vm.md`,
  `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`.

## What was not done

- No real updater keypair was generated and no private key/public key was
  committed. `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
  and `TAURI_UPDATER_PUBKEY` must be configured by the maintainer.
- No release was tagged, published or uploaded; the draft/publish gate is
  verified by workflow code + tests, not by a real GitHub run.
- Clean-VM update QA (v1 → draft v2 invisible → publish v2 → in-app update →
  preserved data → bad signature → offline → failed install) is pending; see
  `docs/qa/install-clean-vm.md`.
- `latest.json.sig` creation uses `npx tauri signer sign`; the exact CLI
  output was confirmed against the tauri-cli 2.13.1 source (`sign.rs` writes
  `<file>.sig`), not executed with a real key.
- No beta channel (out of scope).

## How to run / test

```powershell
npm.cmd run typecheck
npm.cmd run test        # includes updaterState/updaterController/updaterService/renderActivity
npm.cmd run build
cargo test --workspace  # includes updater_config tests
node scripts/release-preflight.mjs
node --test scripts/release-scripts.test.mjs
```

Manual check in app: open Settings → "Проверить обновления". In builds with
the placeholder key the panel shows "Обновления не настроены в этой сборке"
and makes no request. With a real key and a published release, the banner and
update dialog appear.

## Demo

- Real built app (`tauri build --debug --no-bundle`), Settings view with the
  placeholder updater key: `docs/qa/stage-12-settings-real-tauri.png`
  (shows `v0.0.1` and "Обновления не настроены в этой сборке", no network call).
- Screenshots (browser preview, dev-only `?updateDemo=1` fake backend — UI
  review only, not real update evidence):
  - `docs/qa/stage-12-update-banner-demo.png` — non-blocking banner
    (version, current version, size, date, Позже / Обновить);
  - `docs/qa/stage-12-update-dialog-demo.png` — dialog with version, size,
    date, channel, Russian release notes, signature note;
  - `docs/qa/stage-12-update-progress-demo.png` — download progress
    (percent, bytes, stage);
  - Settings panel in a build without a real key:
    `docs/qa/stage-11-settings-unconfigured-demo.png`.
- Video: none.
- Exported file: none (installers not built; see Stage 11 report).
- Benchmarks: none.

## Acceptance criteria

- [ ] No manual installer download for updates. (flow implemented; real update QA pending)
- [ ] Only published stable releases are visible. (endpoint + draft-only workflow; GitHub run pending)
- [ ] Signature verified. (`requireSignedVersion` + plugin verification; real key test pending)
- [ ] Failure keeps v1 working. (controller/reducer tests; VM test pending)
- [ ] Model and projects preserved. (full installer vs app-only package split; VM test pending)

## Tests

- `cargo fmt --all --check`: pass
- `cargo check -p lyree-x --all-targets`: pass
- `cargo clippy --workspace --all-targets -- -D warnings`: pass
- `cargo test --workspace`: pass (88 tests total incl. 6 `updater_config` tests + Stage 5–10 suites)
- `npm.cmd run lint`/`typecheck`: pass
- `npm.cmd run test`: 336 passed (27 files; includes 2 new `ExportQueue` render-activity guard tests and polish a11y tests)
- `npm.cmd run build`: pass
- `node --test scripts/release-scripts.test.mjs`: 13 passed
- `node scripts/release-preflight.mjs`: OK (validates CSP baseline, capabilities
  least-privilege, release.yml permissions and draft-only gate)
- `node scripts/check-licenses.mjs` / `npm.cmd run check:licenses`: 40 checks passed
- Security baseline integration: production CSP / `devCsp` / `freezePrototype`
  unchanged; capabilities = 9 baseline explicit permissions +
  `updater:allow-check`, `updater:allow-download-and-install`; `release.yml`
  defaults to `contents: read` with `contents: write` only on `draft-release`,
  actions `checkout@v7`, `setup-node@v7`, `upload-artifact@v7`,
  `download-artifact@v8`
- `npx.cmd tauri info`: parses config; `tauri-plugin-updater 2.14.1` +
  `@tauri-apps/plugin-updater 2.14.1` detected
- `tauri build --debug --no-bundle`: pass (embedded frontend bundle)
- Runtime smoke (built debug app on WebView2, re-run after rebasing onto
  final `origin/main` `6ae4710` — Stages 5–10 + audio + UI/a11y polish +
  strict CSP + updater): app launches and stays alive under the production
  CSP; `updater_info` invoke returns `{configured:false,
  currentVersion:"0.0.1", endpoint:"…/releases/latest/download/latest.json",
  reason:"…"}`; clicking the Settings rail button (`[data-nav="settings"]`)
  makes it active with `aria-current="page"` and renders the real
  `SettingsPanel` (`v0.0.1` + "Обновления не настроены в этой сборке"); no
  banner and no console errors (screenshot
  `docs/qa/stage-12-settings-real-tauri.png`)
- Browser preview flow with the dev-only `?updateDemo=1` backend: banner →
  Settings → dialog → progress → installed/restarting; "Позже" hides the
  banner and keeps the update in Settings; no console errors (screenshots
  `docs/qa/stage-12-*-demo.png`)
- Manual QA on a real published release: not performed (pending)

## Performance

- UI: no measurable impact; updater work runs in async plugin commands and a
  1-minute heartbeat timer. No benchmark run.

## Known issues / risks

- Placeholder pubkey means the repository build reports updates as not
  configured until release-time injection is wired in CI secrets.
- `latest.json` uses `windows-x86_64` (fallback key) rather than
  `windows-x86_64-nsis`; the updater resolves the fallback after trying the
  nsis-specific key first.
- Download size in the available-update banner comes from the extra `size`
  field in `latest.json`; if a manifest lacks it the UI shows "уточняется при
  загрузке".
- `requireSignedVersion: true` requires updater artifacts signed by a Tauri
  CLI that records the app version (current CLI 2.13 does; `tauri build` sets
  it automatically).
- On Windows the plugin exits the process after launching the NSIS installer;
  the installer relaunches the app (`/R`). The "restarting" UI state is mostly
  visible only in tests/non-Windows.
- No clean-VM update run yet; treat the update pipeline as unverified on real
  releases until `docs/qa/install-clean-vm.md` is filled in.

## Decisions needed

- Generate and store the real updater keypair; confirm who holds the backup.
- Decide whether to enable optional Authenticode signing now.
- Confirm the endpoint repository (`aduywhnuiaw/lyree-x`) is the public release
  repository.

## Next stage

Stage 13 (polish, performance, RC) — blocked until Stages 5–10 land; Stage 11
and 12 still need clean-VM evidence and user approval.
