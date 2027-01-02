# Clean-VM installer and update QA (Stages 11–12)

Status: **not run yet** — blocked on real release assets (signed keypair,
pinned LGPL FFmpeg build, Whisper model) and clean Windows 10/11 VM snapshots.
This file is a checklist template; fill it in with evidence links as each run
is performed. Do not mark items complete without logs/screenshots.

## Build under test

- Tag / version:
- Commit:
- Full installer: `LyreeX_Setup_<version>.exe` — size, SHA-256:
- App-only package: `LyreeX_Update_<version>.exe` — size, SHA-256:
- `latest.json` SHA-256:
- FFmpeg LGPL URL + SHA-256 (from `src-tauri/resources-full/.staged.json`):
- Whisper model URL + SHA-256:
- Tauri CLI version:
- Authenticode: none / thumbprint:

## A. Clean Windows 11 VM (no dev tools, offline)

- [ ] Snapshot restored; no Node, Rust, FFmpeg, project files.
- [ ] Copy full installer via ISO/shared folder; disconnect network.
- [ ] Run installer as standard user: no UAC/admin prompt; language selector
      offers Russian (default) and English; license page shows AGPL-3.0 text.
- [ ] Install path is `%LOCALAPPDATA%\Lyree X\lyree-x.exe`.
- [ ] Launch: window opens at 1440×900, no error dialogs.
- [ ] File association: `.lyrx` shows the Lyree X icon and "Lyree X Project".
- [ ] `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` exists and Whisper status
      discovers it (resource dir = executable/install folder / legacy
      `%LOCALAPPDATA%\Lyree X\models` fallback).
- [ ] `%LOCALAPPDATA%\Lyree X\notices\` contains `README.md`,
      `THIRD_PARTY_NOTICES.md`, `LICENSE.txt`, `FFmpeg-SOURCE-OFFER.md`,
      `FFmpeg-LICENSE.txt`, and `fonts\OFL-1.1-*.txt` (Caveat, IBM Plex Mono,
      IBM Plex Sans, Oswald, Playfair Display, Unbounded).
- [ ] Create project, import audio + video, analyze, generate, export, save,
      reopen — all offline, no missing-DLL or VC++ runtime errors.
- [ ] Settings → "Проверить обновления" while offline: graceful Russian message,
      no crash, version still shown.
- [ ] Uninstall via Settings/Apps (interactive), leave "Delete app data"
      unchecked: install dir removed, `%LOCALAPPDATA%\com.lyreex.app\projects`
      and projects remain.
- [ ] Reinstall previous installer over existing project: project opens.

## B. Clean Windows 10 VM without WebView2 (offline)

- [ ] Snapshot has no WebView2 Runtime and no dev tools.
- [ ] Run full installer offline: it installs the bundled WebView2 offline
      installer silently and completes without internet.
- [ ] App launches and completes the same create/import/analyze/export/save flow.
- [ ] No VC++ runtime error (bundled VC runtime DLLs present next to exe).

## C. Update flow v1 → v2

- [ ] Clean VM installs `v1` full installer. Record version shown in Settings.
- [ ] CI builds `v2` draft release. On the VM: manual "Проверить обновления" →
      "Установлена последняя версия" (draft invisible).
- [ ] Maintainer publishes `v2`. Manual check finds `v2`; banner shows
      version, size and date; "Позже" hides it; Settings still offers it.
- [ ] "Обновить" opens the dialog with version, size, date, Russian notes,
      "Позже" / "Установить и перезапустить".
- [ ] Accept: progress bar advances; "Проверка подписи и установка"; app exits;
      NSIS installs silently; Lyree X restarts as `v2`; Settings shows new version.
- [ ] Projects/autosave, settings, `.lyrx` association and
      `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` are intact; the app-only
      update package contains no `models\` or `ffmpeg\` folders.
- [ ] Launch check (3 s after start) and 6-hour heartbeat both find updates.

## D. Failure cases

- [ ] Tamper with `LyreeX_Update_<version>.exe` / `latest.json` signature
      (bad signature test): install fails with "Подпись обновления не прошла
      проверку", `v1` still launches and works.
- [ ] Mismatched signed version (`requireSignedVersion`): rejected, `v1` works.
- [ ] Offline during download: error shown, `v1` still works; retry succeeds.
- [ ] Kill network / GitHub 404 for `latest.json` (no published release yet):
      graceful error message, no crash.
- [ ] Simulate busy export (`beginRenderActivity("export")`): scheduled check
      deferred and install click shows the warning without starting download.
- [ ] Failed install (e.g. abort NSIS or lock the exe): `v1` remains installed
      and launchable.
- [ ] Manual rollback: uninstall `v2` (keep app data), run `v1` full installer;
      projects and model still present.
