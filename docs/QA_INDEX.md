# QA index

This file maps QA reports/evidence and automation scripts. Stage reports live in
[`docs/reports/`](reports/), raw evidence and screenshots in [`docs/qa/`](qa/).
The stage-by-stage checklists are in [`docs/QA.md`](QA.md); clean-VM release QA
is in [`docs/qa/install-clean-vm.md`](qa/install-clean-vm.md) (not run yet).

## Reports and evidence

| Document | Scope |
|---|---|
| [`reports/stage-00.md`](reports/stage-00.md) … [`reports/stage-03.md`](reports/stage-03.md) | Foundation/spike/delivery, design shell, media import, timeline core; `docs/qa/stage-0-*` … `stage-3-*`. |
| [`reports/stage-04.md`](reports/stage-04.md), [`qa/stage-4-analysis.md`](qa/stage-4-analysis.md) | Audio analysis and beat grid (31/31 UI checks). |
| [`reports/stage-05.md`](reports/stage-05.md), [`qa/stage-5-lyrics.md`](qa/stage-5-lyrics.md) | Lyrics import and timing editor (95/95 checks + layout fixes). |
| [`reports/stage-06.md`](reports/stage-06.md) | Canvas2D text renderer, animations, presets, fonts, text inspector; `docs/qa/stage-6-*`. |
| [`reports/stage-07.md`](reports/stage-07.md) | Local Whisper, lyric alignment, review/apply; `docs/qa/stage-7-*`. |
| [`reports/stage-08.md`](reports/stage-08.md) | Pulse auto-assembly; `docs/qa/stage-8-*`. |
| [`reports/stage-09.md`](reports/stage-09.md) | Manual editing depth, clip inspector, transitions, FX/SFX lanes; `docs/qa/stage-9-*`. |
| [`reports/stage-10.md`](reports/stage-10.md) | Export: WebCodecs + FFmpeg/NVENC, ffprobe validation, subtitles; `docs/qa/stage-10-*`. |
| [`reports/stage-11.md`](reports/stage-11.md), [`reports/stage-12.md`](reports/stage-12.md) | Installer config, updater, release gate; `docs/qa/stage-11-*`, `stage-12-*`, [`qa/install-local.md`](qa/install-local.md). |
| [`reports/stage-13.md`](reports/stage-13.md), [`reports/audio-analysis-improvements.md`](reports/audio-analysis-improvements.md) | Nightly pass summary, audio precision (#30), accessibility/UX polish (#31), audit #26, CI #29. |
| [`qa/audit-main.md`](qa/audit-main.md) | Historical Stage 4 UI/a11y/performance audit baseline (20 findings); raw data `docs/qa/audit-ui-results.json`. |
| [`qa/polish-a11y.md`](qa/polish-a11y.md), [`qa/wave2-audit.md`](qa/wave2-audit.md) | Polish/accessibility fixes and wave-2 audit-backlog closure; evidence `docs/qa/polish-a11y-results.json`, `polish-a11y-*.png`. |
| [`qa/integrated-nightly.md`](qa/integrated-nightly.md) | Integrated cross-stage smoke on real Tauri WebView2 (45/45 checks); `docs/qa/integrated-*.png`. |
| [`reports/wave2-bundle.md`](reports/wave2-bundle.md) | Bundle split and startup loading budgets (`check:bundle`). |
| [`reports/wave2-export.md`](reports/wave2-export.md) | Export FX overlays/transitions/audio speed+reverse and Whisper model-context cache. |
| [`reports/wave2-packaging.md`](reports/wave2-packaging.md) | Whisper model path alignment, OFL font notices, updater view-model tests. |
| [`reports/wave2-transition-fix.md`](reports/wave2-transition-fix.md) | Transition overlap ripple fix (INT-1). |
| [`reports/wave3-fonts.md`](reports/wave3-fonts.md) | Font subset audit, woff2-only 54 faces; raw data `docs/qa/font-probe-results.json`. |
| [`qa/install-clean-vm.md`](qa/install-clean-vm.md) | Clean Windows 10/11 VM installer and v1→v2 update checklist — **pending**. |

## Automated checks (no app window needed)

| Script / command | Purpose |
|---|---|
| `npm.cmd run lint`, `npm.cmd run typecheck` | TypeScript `tsc --noEmit`. |
| `npm.cmd run test` | Vitest unit/component tests under `src/`. |
| `npm.cmd run build` | Typecheck + Vite production build (`sourcemap: false`, manifest emitted). |
| `npm.cmd run check:bundle` | Parses `dist/.vite/manifest.json`: initial JS/CSS budgets and lazy heavy-chunk guards (needs build). |
| `npm.cmd run check:fonts` | Built CSS/asset guard: exactly 54 woff2 faces, unicode-range, no `.woff`, budget (needs build). |
| `npm.cmd run check:licenses` | `scripts/check-licenses.mjs`: license consistency, npm licenses, notices/fonts, CSP/capabilities, `.gitignore`. |
| `node scripts/release-preflight.mjs` | Installer/updater config, versions, signing inputs, CSP/capabilities and release workflow guard. |
| `node --test scripts/release-scripts.test.mjs` | Node tests for preflight, resource staging, manifest/signatures, changelog extraction, notices. |
| `scripts\cargo-env.cmd fmt --all --check` / `clippy …` / `test --workspace` | Rust formatting, lints (`-D warnings`) and tests (uses local env wrapper). |
| `node scripts/polish-a11y-check.mjs` | Headless Edge production-CSP probe: Tab/focus, Escape cancel, dialogs/focus return, rail, layout, contrast, menus, localization, typography, lyrics toggle. Writes `docs/qa/polish-a11y-results.json` + screenshots. |
| `node scripts/audit-ui.mjs` | Historical Stage 4 UI/a11y/performance audit baseline (headless Edge, mocked IPC). Writes `docs/qa/audit-ui-results.json` + `audit-*.png`. |
| `node scripts/font-probe.mjs` | Headless Edge font coverage probe for all built-in families/weights in Cyrillic + Latin; writes `docs/qa/font-probe-results.json`. |

## Real-app QA scripts (Tauri dev + WebView2 CDP)

Start the app with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`
and `scripts\tauri.cmd dev` (isolated identifier/ports recommended for destructive
runs — see `qa/integrated-nightly.md`). Most scripts save/restore the project
baseline, but still use an isolated data dir where practical.

| Script | Purpose / prerequisites |
|---|---|
| `scripts/qa-integrated.mjs` | Cross-stage smoke over CDP (default `LYREE_QA_CDP=http://127.0.0.1:9222`): analysis → lyrics import → text preset → Whisper dialog → Pulse draft → clip inspector/tools/loop → NVENC export + cancel → reload persistence. Needs fixture video/audio (auto-generated) and a Whisper model only for the dialog check (`LYREE_MODELS_DIR`). |
| `scripts/qa-stage4-analysis.mjs` | Audio analysis UI QA: Analyze button, tempo menu controls, offsets, sections/energy, undo/redo, save/load. |
| `scripts/qa-stage5-lyrics.mjs` | Lyrics import (JSON/CSV/LRC/SRT), editing, tap sync, table navigation, linked clips, export payloads. |
| `scripts/qa-stage5-layout.mjs` | Lyrics panel layout probe (1440×900, browser mode against dev server). |
| `scripts/qa-stage7-whisper.mjs` | Whisper extract → review → merge apply → linked clip sync → undo/redo → restore. Requires `LYREE_WHISPER_AUDIO` (speech file) and a model. |
| `scripts/qa-stage7-cancel.mjs` | Whisper cancel twice on a long file. Requires `LYREE_WHISPER_LONG_AUDIO` and a model. |
| `scripts/qa-stage10-export.mjs` | Real export QA: WebCodecs 1080p30/60, NVENC 30 s, HEVC 4K, ProRes, cancel cleanup, transparent overlay, ffprobe validation. Requires fixture media under `QA_ROOT` (default `%TEMP%\opencode\lyree-stage10`) and CDP port 9230 (`WEBVIEW2_CDP_URL`). |

## Headless Edge / Vite QA scripts

| Script | Purpose |
|---|---|
| `scripts/qa-stage6-text.mjs` | Text renderer/presets/fonts/animations/lyrics integration against a Vite dev server (`LYREE_URL`, default `http://127.0.0.1:1431/`); writes `docs/qa/stage-6-*`. |
| `scripts/screenshot-shell.mjs` | Captures shell screenshots (`stage-2-shell.png`, `stage-2-timings.png`) from the built app in headless Edge. |

## Legacy stage-specific drivers

Kept for history and reference; they target older UI labels/fixtures and may need
updating before reuse:

| Script | Original purpose |
|---|---|
| `scripts/qa-stage3-bugs.mjs`, `scripts/qa-stage3-context.mjs` | Stage 3 timeline bug and context-menu checks. |
| `scripts/qa-blade-freeze.mjs`, `scripts/qa-blade-visual.mjs` | Blade tool freeze and visual line/caps checks. |
| `scripts/qa-hotkeys-drag.mjs` | Hotkey and drag behavior checks. |
| `scripts/qa-review-fixes.mjs`, `scripts/qa-review-media.mjs`, `scripts/qa-review-ui.mjs` | 2026-12-10 review-fix checks (media/UI/project recovery). |
| `scripts/test-file-menu.mjs` | FILE menu / projects list check. |
| `scripts/test-media-autosave.mjs`, `scripts/test-media-import.mjs` | Media autosave and sample-folder import checks (`LYREE_MEDIA_SAMPLE`). |
| `scripts/test-stage-2c.mjs`, `scripts/capture-stage-2c.mjs` | Stage 2C import/scenes/relink checks and captures (`LYREE_ACCEPTANCE`). |
| `scripts/test-timeline.mjs`, `scripts/test-timeline-undo.mjs` | Stage 3 timeline editing and undo/mute checks. |
| `scripts/test-window-controls.mjs` | Custom window minimize/maximize/restore check. |
| `scripts/spike-webview.mjs` | Stage 0 WebView2 spike over CDP; writes `docs/qa/stage-0-spike.json`. |
| `scripts/test-installer.ps1` | Local silent install/uninstall helper for installer checks. |
