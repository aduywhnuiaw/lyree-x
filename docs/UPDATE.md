# Updates

Status: in-app updater, signed manifest pipeline and release gate implemented
on the packaging branch; real signing keys and clean-VM update QA are still
required before a public release (see "What remains" at the end).

Rules:

- Tauri updater with a signed manifest: only published stable releases are visible.
- App checks `releases/latest/download/latest.json` on launch, every 6 hours, and manually.
- Drafts and pre-releases are invisible to `releases/latest`.
- The user sees a non-blocking notification and explicitly accepts; updates are never forced.
- The app downloads an **app-only** package, verifies the minisign signature, installs silently and restarts.
- The Whisper model is installed by the full installer into
  `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` (Tauri
  `resource_dir()/models`, which is the executable/install dir on Windows;
  discovery also checks app local data, legacy paths and env overrides — see
  `docs/WHISPER.md`) and is not replaced by updates: the app-only package maps
  no `models/` or `ffmpeg/` resources, enforced by `release-preflight.mjs` and
  `check-licenses.mjs`.
- Projects, settings and cache live in `%LOCALAPPDATA%\com.lyreex.app` (Tauri app data dir) and survive updates.
- Failed check/download/verification/install keeps the current version working.
- An active export/render is never interrupted: checks and installs are deferred.

## Components

| Layer | File | Role |
|---|---|---|
| Rust plugin | `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs` | registers `tauri-plugin-updater` 2.14.1 |
| Rust config probe | `src-tauri/src/updater_config.rs` | `updater_info` command: version, endpoint, whether a real public key is embedded; unit tests |
| Capabilities | `src-tauri/capabilities/default.json` | least privilege: `updater:allow-check`, `updater:allow-download-and-install` |
| Tauri config | `src-tauri/tauri.conf.json` → `plugins.updater` | endpoint, placeholder pubkey, `requireSignedVersion: true`, Windows `installMode: "quiet"` |
| Plugin wrapper | `src/features/updates/updaterService.ts` | typed wrapper over `@tauri-apps/plugin-updater` (`check`, `downloadAndInstall`, progress events, size from `rawJson`) |
| State machine | `src/features/updates/updaterState.ts` | pure reducer, scheduling helpers, size/date formatting, error-to-Russian mapping; tests |
| View models | `src/features/updates/updatePresentation.ts` | pure dialog/banner/settings view models (titles, progress, button states, check/install actions); tests with mocked updater |
| Controller | `src/features/updates/updaterController.ts` | orchestration: init → tick/checkNow → install/dismiss; invalidated handle handling; tests |
| React hook | `src/features/updates/useUpdater.ts` | launch check after 3 s, 1-minute heartbeat (checks only when due), cleanup |
| Guard | `src/lib/renderActivity.ts` | `beginRenderActivity()` / `isRenderBusy()` for export/render/transcode; tests |
| UI | `src/features/updates/UpdateBanner.tsx`, `UpdateDialog.tsx`, `src/features/settings/SettingsPanel.tsx` | version display, "Проверить обновления", non-blocking banner, dialog with notes/size/Later/Update, progress, errors |

## App flow

1. **Init** — `updater_info` reads `plugins.updater` from the embedded config.
   If `pubkey` is still the placeholder `REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY`
   (or malformed), the state becomes `unconfigured`: the Settings panel shows
   "Обновления не настроены в этой сборке" and no network request is made.
2. **Launch check** — 3 seconds after startup the controller runs a scheduled
   check (unless an export/render is already active).
3. **Every 6 hours** — a 1-minute heartbeat calls `tick()`; it checks only if
   `lastCheckedAt` is at least 6 hours old (or never checked), no update is
   currently offered/downloading, and no export/render is active.
4. **Manual check** — Settings → "Проверить обновления" always checks (also
   during export; checking does not touch files), bypassing the 6-hour interval.
5. **Update available** — the raw `latest.json` provides version, notes, date
   and the app-only package `size`. A non-blocking banner appears bottom-right
   with version, size/date and buttons **Позже** / **Обновить**. "Позже" hides
   the banner for that version for this session (the Settings panel still
   offers the update). A newer version re-shows the banner.
6. **Update dialog** — shows current → new version, size, date, channel
   "Стабильный", release notes, the signature note and **Позже** /
   **Установить и перезапустить**.
7. **Install** — `downloadAndInstall` streams the app-only NSIS package from
   GitHub Releases. The dialog shows a progress bar (bytes + percent when
   `Content-Length` is known) and switches to "Проверка подписи и установка"
   when the download finishes.
8. **Signature verification** — `tauri-plugin-updater` verifies the package
   with the embedded minisign public key and rejects it if the signature is
   missing/invalid or (with `requireSignedVersion: true`) if the signed version
   differs from the manifest version. Failure → error alert "Подпись обновления
   не прошла проверку…", the current version keeps running, Retry is available.
9. **Silent install + restart** — on Windows the plugin runs the package with
   `/S /UPDATE /R /ARGS …` (NSIS `quiet` mode, restart after install) and exits
   the app; the installer upgrades in place and relaunches Lyree X. On
   non-Windows builds (not shipped) the dialog ends in a "перезапуск" state.
10. **Failure** — errors are mapped to Russian messages (no connection /
    release not found / no package for this platform / signature / generic)
    and shown in the dialog and Settings; `lastCheckedAt` is still recorded so
    an offline launch does not retry every minute (manual check or next launch
    retries immediately).

### Deferring during export/render

`src/lib/renderActivity.ts` is the single source of truth for "app is busy":

```ts
import { beginRenderActivity } from "../../lib/renderActivity";

const done = beginRenderActivity("export"); // or "render" / "transcode"
try {
  // ...export/render work...
} finally {
  done();
}
```

- Scheduled checks during a busy period are skipped and retried on a later
  heartbeat (the check is deferred, not lost).
- Clicking "Установить" while busy does not start a download; the dialog shows
  "Идёт экспорт. Обновление можно установить после его завершения — текущая
  версия продолжает работать." and the update stays available.
- **Stage 10 wiring (done):**
  - `ExportQueue.runJob` (`src/features/export/queue.ts`) calls
    `beginRenderActivity("export", "export-" + id)` before a job starts and
    releases it in `finally`, covering the WebCodecs path, the FFmpeg/NVENC
    fallback, muxing/`ffprobe` validation, failures and cancellation.
  - The direct ProRes 4444 text-overlay export (`exportTextOverlay` in
    `src/features/export/ExportDialog.tsx`) is wrapped the same way because it
    calls `startNativeExport` without going through the queue.
  - `src/features/export/queue.test.ts` asserts the guard is held while a job
    runs (`isRenderBusy()` true, kind `export`) and released after success,
    failure and cancellation.

## `latest.json` format

Generated by `scripts/build-release-manifest.mjs` (not by hand):

```json
{
  "version": "0.2.0",
  "notes": "…Russian release notes from CHANGELOG.md…",
  "pub_date": "2027-01-02T10:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<base64 content of LyreeX_Update_0.2.0.exe.sig>",
      "url": "https://github.com/aduywhnuiaw/lyree-x/releases/download/v0.2.0/LyreeX_Update_0.2.0.exe",
      "size": 123456789,
      "sha256": "<sha256 of the app-only exe>"
    }
  }
}
```

- `windows-x86_64` is the fallback key the Rust updater looks up after
  `windows-x86_64-nsis`; it works for the NSIS package.
- `size` and `sha256` are extra fields: ignored by the Rust updater, read by
  the UI (`extractUpdateSize`) to show the package size before download.
- The URL points to the **app-only** package (`LyreeX_Update_<version>.exe`),
  never to the full installer.

## Shell / accessibility integration (polish #31)

- The **Settings** rail section in `src/App.tsx` renders `SettingsPanel`
  (version, update status, "Проверить обновления", "Обновить до X") through
  the same `activeNav === "settings"` branch used by the other polish
  `ContextPanels`; the rail keeps its active style, `aria-current="page"` and
  the accent update dot when `isUpdateAvailable(state)` is true.
- `UpdateDialog` uses the shared `useDialogReturnFocus(open,
  '[data-nav="settings"]')` helper from `src/lib/dialogFocus.ts` on Radix
  `onCloseAutoFocus`: focus returns to the control that opened the dialog
  (banner "Обновить" or Settings update button), falling back to the Settings
  rail button when that control unmounted. Escape/outside-click are still
  ignored while a download/install is in progress.
- The dialog uses Radix's built-in focus trap, `Dialog.Title`/`Description`
  and global `:focus-visible` rings from the polish stylesheet; the
  `update-*`/`settings-*` CSS block is appended after the polish rules.

## Security baseline compatibility

- The strict production CSP (`app.security.csp`), `devCsp` and
  `freezePrototype: true` from the security baseline are kept unchanged.
  Update HTTP requests run inside `tauri-plugin-updater` in Rust; the webview
  calls the plugin over Tauri IPC (`invoke`), which the existing
  `connect-src 'self' ipc: http://ipc.localhost` already permits. No CSP
  relaxation is needed for updates.
- Capabilities keep the 9 explicit baseline permissions and add only
  `updater:allow-check` and `updater:allow-download-and-install` (no `:default`
  sets). See `src-tauri/capabilities/default.json`.
- `tauri-plugin-updater` and `@tauri-apps/plugin-updater` are MIT OR
  Apache-2.0; `scripts/check-licenses.mjs` and CI `cargo deny` cover the
  release. The installer also ships the OFL-1.1 texts for the six bundled
  `@fontsource` families under `notices\fonts\` (sources in
  `docs/licenses/fonts/`, index in `notices\README.md`).
- The release workflow is draft-only and least-privilege: workflow-level and
  build jobs have `contents: read`; only the `draft-release` job has
  `contents: write`.

## Signing keys and secrets

Full instructions are in `docs/RELEASE.md` → "One-time signing setup".
Summary:

```powershell
npm.cmd run tauri signer generate -- -w "$HOME\.tauri\lyree-x.key"
```

- secret `TAURI_SIGNING_PRIVATE_KEY` = content of `lyree-x.key`
- secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = its password
- variable/secret `TAURI_UPDATER_PUBKEY` = content of `lyree-x.key.pub`
- The release workflow injects the public key through
  `.release/updater-override.json` (generated by
  `scripts/release-preflight.mjs --write-override`), merged into both Tauri
  builds. The repository config keeps only the placeholder.
- Never commit private keys; `.gitignore` ignores `*.key`, `*.pem`, `*.pfx`.
- `tauri build` records the app version in the signature trusted comment
  (`tauri signer sign --app-version` is set automatically), which is why
  `requireSignedVersion: true` can be enabled.

## Release gate and draft invisibility

- `release.yml` only creates a **draft** release (`gh release create … --draft`)
  and fails if a release for the tag already exists.
- GitHub's `releases/latest` excludes drafts and pre-releases, so the endpoint
  `https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json`
  only resolves to a published stable release.
- Publishing is a manual maintainer action (`gh release edit vX.Y.Z --draft=false`
  or the GitHub UI) after clean-VM QA and explicit user approval.

## Rollback

The updater never deletes the previous version's data and NSIS updates keep
the installed app working if the new installer aborts before replacing files
(the package signature is verified before the installer is launched).

If a bad stable release ships:

1. **Do not delete or rewrite the release/tag.**
2. Immediately prepare a patch release (`vX.Y.(Z+1)`) from a fix branch, run
   the same gate, and publish it. Installed apps will see the patch as a newer
   version through `releases/latest`.
3. Add a short note to the bad release page telling users to update.
4. If the patch cannot be published quickly, users can manually reinstall the
   previous installer from the Releases page:
   - Download `LyreeX_Setup_<previous>.exe` (full) or `LyreeX_Update_<previous>.exe`.
   - Because `allowDowngrades: false` blocks silent downgrades, uninstall the
     broken version first (interactive uninstaller; keep "Delete app data"
     **unchecked**), then run the previous full installer.
   - Projects in `%LOCALAPPDATA%\com.lyreex.app\projects`, autosave backups
     (`.bak`), the model in `%LOCALAPPDATA%\Lyree X\models` and settings are
     not removed by the uninstaller when "Delete app data" is unchecked.
5. Verify the rollback on a clean VM and record it in the release notes.

If an update ever gets stuck after download, delete the app's cache/temp
update files under `%TEMP%` and relaunch; the installed version is untouched
until the signed installer runs.

## Tests

Unit tests (no Windows/network required):

- `src/features/updates/updaterState.test.ts` — reducer transitions, dismiss
  semantics, progress/clamping, retry after failure, 6-hour interval, busy
  deferral, size extraction, formatting, error mapping.
- `src/features/updates/updaterController.test.ts` — launch check, 6-hour
  re-check, deferral while `isBusy()`, manual check during export, deferred
  install, progress → signature stage → restart, bad signature keeps current
  version, offline check, unconfigured build, handle release, "Позже".
- `src/features/updates/updaterService.test.ts` — plugin event mapping, metadata
  normalization.
- `src/features/updates/updatePresentation.test.ts` — pure presentation/view
  models used by the UI: dialog title/description/notes fallback/size/date,
  download progress (known and unknown Content-Length), verifying/installing/
  restarting stages, install and check failure labels, banner visibility and
  dismissal, and `SettingsPanel` version/status/check-button/update-button logic
  with a mocked updater object (`checkNow`/`install` spies and
  `onOpenUpdate` callback).
- `src/lib/renderActivity.test.ts` — overlapping activities, listener,
  explicit ids.
- `src/features/export/queue.test.ts` — `ExportQueue` holds the `export`
  render-activity guard during a job and releases it after success, error and
  cancellation (alongside the Stage 10 queue tests).
- `src-tauri/src/updater_config.rs` — pubkey validation, configured /
  placeholder / missing config, checked-in config keeps the placeholder.
- `scripts/release-scripts.test.mjs` — preflight config validation, override
  writing, manifest generation, signature validation, changelog extraction,
  resource staging with local files, OFL font license/notices resource mapping
  in both installer configs, app-only package excludes `models/`/`ffmpeg/`.

Note: the unit tests cover the full state machine, controller and UI view
models, but real download → minisign verification → silent NSIS install →
restart still requires the real updater keypair, a published release and a
clean Windows VM (see `docs/qa/install-clean-vm.md`).

Manual / clean-VM update QA (pending, see `docs/qa/install-clean-vm.md`):

- [ ] Install v1 from a clean VM (no admin).
- [ ] Tag v2 → draft release built; the app does **not** see it.
- [ ] Publish v2 after approval; the app sees it on manual check / within 6 h.
- [ ] Update in-app: progress → signature verification → silent install → restart.
- [ ] Projects, settings and `%LOCALAPPDATA%\Lyree X\models` are preserved.
- [ ] Bad signature (tampered file / mismatched version) is rejected; v1 keeps working.
- [ ] Offline check fails gracefully; no crash, no repeated spam.
- [ ] Failed install leaves v1 working.
- [ ] Update is deferred while an export/render is running.

## What remains before a public release

- Generate the real updater keypair, store the private key + password in
  GitHub Secrets and the public key in `TAURI_UPDATER_PUBKEY` (never in git).
- Configure `LYREE_FFMPEG_LGPL_*` and `LYREE_WHISPER_MODEL_*` repository
  variables with pinned LGPL FFmpeg and Whisper model URLs + SHA-256.
- Optional Authenticode certificate (`WINDOWS_CERTIFICATE` /
  `WINDOWS_CERTIFICATE_PASSWORD`).
- Add the missing `## [X.Y.Z]` release notes section to `CHANGELOG.md` at
  release time (the manifest script requires it).
- Run the clean-VM install/update matrix and attach evidence under `docs/qa/`
  (including deferring an update while a real Stage 10 export is running).
