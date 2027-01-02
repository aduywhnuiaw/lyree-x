# Changelog

All notable changes to Lyree X are documented here.
The format follows Keep a Changelog and Semantic Versioning.

## [Unreleased]

### Workspace / UI polish (2027-01-02)

- The Lyrics/timings panel no longer sits open under the preview by default: it starts hidden, the Timeline «Тайминги» pill toggles it (active state, `aria-expanded`, `aria-controls`, tooltip), and the panel chevron collapses it back. When closed the preview grows from ~206 px to ~472 px at 1440×900; clicking the rail «Тайминги» still opens the timing editor explicitly.
- QA updated: `scripts/polish-a11y-check.mjs` now asserts the hidden-by-default + timeline-toggle + chevron-collapse cycle, and the Stage 5 QA scripts open the panel via the Timeline button after reloads.

### Wave 2 audit polish (2027-01-02)

- Localization completion: Clip inspector labels/aria/options (blend modes, transitions, clip kind), Whisper «Извлечь тайминги» trigger/title/review/model filter, Pulse preset display names «Спокойно/Баланс/Энергия» (ids unchanged), LyricsPanel eyebrow «Лирика» + placeholders «слово/начало/конец», context-panel eyebrows, «Стабильная» channel badge, «Экспорт» dialog eyebrow, FX labels and shortcut copy; polish probe scans default screen, Whisper dialog and clip inspector for leftover English chrome.
- Roving keyboard focus for Edit/clip/lane/marker/media/File/Project menus and the marker list (ArrowUp/Down/Home/End, disabled entries skipped, Enter/Space activation, Escape closes and returns focus), plus Tab focus trap + focus restore for the `?` shortcuts dialog via shared `src/lib/focusNavigation.ts`.
- `FadingName` recalculates truncation fade on width changes with `ResizeObserver`; live regions added for LyricsPanel status/whisper note, media import progress, Export and Whisper notices; dead legacy `TimingsDialog` and unused `SettingsContextPanel` removed.
- Typography floor raised for visible ruler ticks (9 px), track buttons/counts, clips, markers, section/media chips, lyrics/context/inspector/Whisper labels (mostly 10 px) without toolbar/lyrics-header overflow at 1440×900, 1440×800 and 1280×800; probe adds typography floor, FadingName and menu-focus checks alongside the `lyricsToggle` check.

### Stage 7 — Whisper transcription (2027-01-02)

- `lyree-whisper` crate: real local whisper.cpp backend via `whisper-rs 0.16`/`whisper-rs-sys 0.15` (CPU default, optional `vulkan` feature), deterministic offline `mock` feature, model discovery (`app_local_data_dir()/models`, legacy `%LOCALAPPDATA%\Lyree X\models`, `LYREE_MODELS_DIR`, `LYREE_WHISPER_MODEL`, UI-selected file), language auto/explicit, token-level word timings with byte-safe grouping and confidence, raw-transcript cache keyed by media+model+language, cooperative cancel and monotonic progress.
- Lyric alignment: Needleman–Wunsch alignment with normalization (case/punctuation/`ё→е`/BOM), exact/fuzzy matches with similarity-weighted confidence, substituted low-confidence matches, character-weighted interpolation for missing words (bounded leading/trailing heuristics), extra Whisper words ignored.
- Tauri commands `whisper_status`, `whisper_extract`, `whisper_cancel` with `whisper-progress` events; FFmpeg 16 kHz mono decode in `spawn_blocking`; cancellation returns `{ status: "cancelled" }` without touching timings or cache.
- LyricsPanel “Extract timings” opens `WhisperDialog` — engine/model/audio/language/lyrics setup, model/audio file pickers, ignore-cache, progress/cancel, review lines/words with confidence and source badges, problem filter, merge/replace apply, restore previous timings; `state.whisper` block with `result`, `meta`, `settings`, canonical `previousTimings`; apply preserves manual lines/ids.
- Stage 5 integration (follow-up on Stage 5 + security baseline): `TimingResult` → canonical `LyricsDoc` (`timingResultToLyrics`: ms rounding via `roundMs`, clamped monotonic non-overlapping times, deterministic word ids, `reconcileLine`/`normalizeLyrics`), `mergeLyricsWithResult` (unmatched manual lines/ids kept, matched lines updated in place, new lines appended), apply committed through `lyricsActions.replaceLyrics` so `timeline.lyrics` and linked text clips sync in one undo step; restore via canonical `previousTimings`; legacy `TimingsDialog` left untouched/unused; `docs/WHISPER.md` updated. `whisper-rs`/`whisper-rs-sys` (Unlicense) audited for `deny.toml`/`check-licenses.mjs`.
- Build tooling: `scripts/cargo-env.cmd`/`scripts/tauri.cmd` auto-detect Build Tools CMake and local libclang; `docs/DEV_ENV.md`; QA scripts `qa-stage7-whisper.mjs`, `qa-stage7-cancel.mjs`; CLI example `lyree-whisper --example extract`; screenshots in `docs/qa/stage-7-*.png`.
- Integration follow-up (main `690ad98`, Stage 5/6/8/9 + security baseline): preserved canonical apply flow (`lyricsActions.replaceLyrics` → `timeline.lyrics`, linked text clips sync, one undo step, canonical `previousTimings` restore) against the latest LyricsPanel; kept the responsive header (Import/“Связать” icon-only below 1600 px, transient Whisper note) so all actions fit at 1440×900; kept `scripts/cargo-env.cmd`/`tauri.cmd` CMake/libclang detection and `docs/WHISPER.md`.
- Tests: 34 `lyree-whisper` tests (36 with `mock`, 34 without backend), 12 Whisper TS adapter tests (full frontend suite 224 tests across 15 files), full workspace clippy/fmt/test and frontend lint/typecheck/test/build green, `check-licenses.mjs` 40/40; real tiny-model QA: 3-min track 8.79 s CPU, cache hit 1–2 ms, cancel clean, canonical apply/undo/restore verified.

### Packaging, installer and in-app updates (Stages 11–12, `chore/release-packaging`)

- Tauri NSIS production config: per-user install (no admin), offline WebView2
  installer, bundled VC++ runtime, `.lyrx` file association, RU/EN installer
  languages with language selector, AGPL license page, notices and FFmpeg
  source offer as bundled resources, `createUpdaterArtifacts: true`.
- Separate full-installer config (`src-tauri/tauri.full.conf.json`) adding
  LGPL-only FFmpeg/ffprobe (`ffmpeg/`), the Whisper model
  (`models/ggml-small.bin` → `%LOCALAPPDATA%\Lyree X\models`) and the FFmpeg
  license text; the app-only update package never contains or replaces them.
- `tauri-plugin-updater` 2.14.1 + `@tauri-apps/plugin-updater` 2.14.1
  registered with least-privilege capabilities; updater config in
  `plugins.updater` (https `releases/latest/download/latest.json`,
  `requireSignedVersion`, quiet NSIS install mode, placeholder public key
  injected from `TAURI_UPDATER_PUBKEY` at release time).
- `updater_info` Rust command detects placeholder/real public key and returns
  current version and endpoint; unit tests cover key validation.
- In-app update UI: Settings panel with version and "Проверить обновления",
  non-blocking update banner (Позже/Обновить), update dialog with
  version/notes/size/date, progress bar, signature-verification stage, retry,
  error messages in Russian, launch check + 6-hour heartbeat + manual check.
- Export/render deferral guard (`src/lib/renderActivity.ts`): scheduled checks
  and installs are deferred while an export/render/transcode is active.
- Release scripts: `scripts/release-preflight.mjs`,
  `scripts/stage-release-resources.mjs`, `scripts/build-release-manifest.mjs`
  with Node tests (`scripts/release-scripts.test.mjs`); `release.yml` builds
  full + app-only packages, signs them, creates `latest.json`,
  `latest.json.sig`, `SHA256SUMS.txt` and a **draft** GitHub Release only.
- Docs: `docs/RELEASE.md`, `docs/UPDATE.md` (including rollback),
  `docs/QA.md` Stage 11–12 checklists, `docs/qa/install-clean-vm.md` template,
  `docs/licenses/FFmpeg-SOURCE-OFFER.md`, updated `THIRD_PARTY_NOTICES.md`.
- CI: new `Release config` job running the preflight and release-script tests.
- Integrated with Stage 5–10 main (`origin/feat/export` `9cbe828`): preserved
  all lyrics/text/Whisper/Pulse/manual-editing/export features, Rust commands
  and managed states, mediabunny/fontsource dependencies, CSP/capabilities and
  CI/release hardening; `ExportQueue` jobs and the ProRes 4444 text-overlay
  export now hold `beginRenderActivity("export")` so scheduled update checks
  and installs are deferred during export (tests in
  `src/features/export/queue.test.ts`).
- Integrated with final main (`6ae4710`: audio improvements #30 + UI/a11y polish
  #31): polish's `ContextPanels` rail switching, keyboard navigation, focus
  rings, Escape handling and Russian labels are preserved; the Settings rail
  section now hosts the real `SettingsPanel` (version + updater controls)
  instead of the placeholder, keeping the active state and update dot;
  `UpdateDialog` uses the shared `useDialogReturnFocus` helper (fallback
  `[data-nav="settings"]`) so focus returns to the opener or the Settings rail
  item; export render-activity guard wiring is unchanged. Tests: 336 frontend
  tests / 27 files, 88 Rust tests.
- Integrated with the security/licensing/CI baseline (rebased onto `3d9c4d3`):
  production CSP + `devCsp` + `freezePrototype` kept unchanged, capabilities
  extend the 9 explicit baseline permissions only with the two updater
  permissions, `release.yml` defaults to `contents: read` (`contents: write`
  only on the draft-release job) with Node-24-compatible action majors,
  `cargo deny`/`cargo audit`/`npm audit` remain in CI, and
  `scripts/check-licenses.mjs` plus `scripts/release-preflight.mjs` guard the
  combined baseline.

### Added

- Security and licensing baseline: `deny.toml` (cargo-deny: license allow list, advisories, bans, crates.io-only sources), CI jobs for `cargo deny`, `cargo audit`, `npm audit --omit=dev` (high/critical blocking threshold) and gitleaks secret scanning, CodeQL workflow for JS/TS + Rust, strict Tauri production CSP + `devCsp` + `freezePrototype`, minimal capability permissions, `scripts/check-licenses.mjs` policy script, `docs/LICENSING.md`, `docs/SECURITY_AUDIT.md`, expanded `THIRD_PARTY_NOTICES.md` and `SECURITY.md`, broader `.gitignore` for keys/models/binaries.
- Stage 1 design system: `MASTER.md`, strict metallic graphite tokens, IBM Plex Sans/Mono + Unbounded bundled locally.
- Timings button in the timeline toolbar next to the BPM selector, with a Radix Dialog editor: line list, word/start/end table, nudge, tap-sync state, align controls.
- Removed the dev-only `Stage 1 · metallic graphite` status text; the toolbar status shows `4/4 · 30 fps`.
- FL-like track headers with color strips and `M/S/L` controls.
- 16:9 letterboxed preview stage.
- Stage 1 screenshots at 1440×900 and 1280×800.

### Stage 8 — Pulse auto-assembly

- Pure deterministic Pulse module `src/features/pulse/`: seeded PRNG, Calm/Balanced/Hype presets, energy-tied intensity curve, heuristic shot metadata (motion/brightness/color) with deterministic scoring and diversity/favorites/ban, cut planner on grid/onsets/sections/lyric line boundaries with no mid-word cuts, min/max shot length, no gaps.
- Long-video handling: scene mode (`media.scenes`) and beat-slicing mode, selectable per generation; auto resolves scenes → beat-slice.
- Draft generation as normal clips on normal tracks (video/image, text from lyric lines/timings when the text track is empty, existing audio and text clips preserved with all Stage 5/6 fields); clips keep deterministic IDs, are editable and save in the timeline doc (`pulse`, `generate` optional fields).
- Canonical Stage 5 lyrics integration: generator reads `TimelineDoc.lyrics` first (then `lyricLines`, legacy timings, text clips) and links generated text clips via `lyricLineId`; fallback generated clips write Stage 6-relative `words` timings and existing Stage 6 styled clips (`textStyle`, `words`, `wordTimings`) are preserved intact.
- Generate panel: seed input/copy/new seed, presets + intensity slider, target section, mode, min/max shot length, Reroll, Fill gaps, Regenerate selection, variants contact sheet with per-variant apply, per-clip lock toggles.
- Per-clip locks (`Clip.locked`) preserved by regeneration and respected by timeline edit/blade/split/delete/duplicate; clip context menu adds Lock/Unlock clip.
- Pulse automation lane on the timeline with the intensity curve tied to analysis energy.
- All generator actions commit through the timeline history as one undo step.

### Stage 10 — export (2027-01-02)

- Offscreen Canvas2D compositor rendering `TimelineDoc` frames at project resolution (video/image clips with trim/offset/fit/opacity/transform, text clips with fade and optional word-timing highlight) with pluggable `TextRenderer` and media frame-provider hooks.
- WebCodecs H.264 export path: frame-accurate mediabunny/`VideoDecoder` sampling, mediabunny `CanvasSource` + MP4 muxing, OfflineAudioContext audio mix to WAV, FFmpeg AAC mux into faststart MP4.
- FFmpeg/NVENC fallback renderer: full filtergraph with overlays, libass ASS text fallback, audio mix; `h264_nvenc` / `hevc_nvenc` default, NVENC runtime smoke check, explicit CPU fallback only when NVENC is missing/fails; ProRes 422 HQ (`prores_ks`, CPU) optional.
- Export presets: 1080p30 / 1080p60 H.264 (proven `avc1.4d002a`), 4K30 H.264 High, 4K30 HEVC NVENC, 1080p30 ProRes (optional), with runtime WebCodecs/FFmpeg capability detection.
- Background export queue (sequential, progress events, cancel kills FFmpeg / aborts WebCodecs and removes partial and temp files), chunked temp-file writer with atomic rename, open export folder.
- ffprobe validation of every output (streams, duration, fps, frames, A/V sync within one frame, resolution, audio) surfaced in the Russian Export dialog; range export; SRT/LRC export from timings or text clips; transparent ProRes 4444 text overlay export.
- Tauri commands for native render, AV mux, ffprobe, file chunks, text save, path checks, folder reveal (no shell interpolation; task ids/paths validated).
- Stage 5 integration: subtitles prefer canonical `TimelineDoc.lyrics`, linked text clips (`Clip.lyricLineId`) take word timings from the canonical lyric line, with fallback to legacy `state.timings`, `Clip.words`/`TextWordTiming` and timeline text clips; existing `write_text_file`, lyrics panel/bridge and all Stage 6/8/9 commands/UI preserved alongside export commands/UI.
- Stage 6 integration: WebCodecs export compositor now renders text with the real Stage 6 renderer (`renderTextScene` + `previewTimelineLines`, loaded preview/custom fonts), so presets, animations, per-clip `textStyle` and word karaoke match preview; built-in Canvas2D fallback and per-clip `TextRenderer` hook remain only when Stage 6 renderer is unavailable.
- Stage 9 integration: compositor honors `clip.effects` opacity, transform (x/y/scale/rotation), blend mode, color basics (CSS filter approximation), speed/reverse source-time mapping and audio `volume`; legacy top-level `opacity`/`transform`/`fit` remain as fallbacks. FFmpeg native path applies opacity/fit/volume only; transitions and FX-lane overlay effects are not rendered yet (noted in export result notes).
- New npm dependency: `mediabunny` 1.66.8 (MPL-2.0, allowed by `check-licenses.mjs`, notice added to `THIRD_PARTY_NOTICES.md`); CSP `connect-src` extended with `asset: http://asset.localhost` in `csp` and `devCsp` so WebCodecs-path media/audio fetches use the scoped asset protocol.
- QA: `scripts/qa-stage10-export.mjs` — 46/46 checks in real Tauri WebView2 (WebCodecs 1080p30/60, NVENC 30 s 900/900 frames, HEVC 4K, ProRes, cancel cleanup, transparent overlay alpha, ffprobe A/V sync < 1 frame); evidence in `docs/qa/stage-10-*` and `docs/reports/stage-10.md`.

### Stage 4 — audio analysis and beat grid (2027-01-02)

- Rust DSP analyzer (`lyree-audio`): tempo from autocorrelation over a kick-weighted onset envelope with musical prior, half-time guard and octave folding; least-squares grid refinement; downbeats; onsets; rms/low/mid/high energy bands; section detection; confidence.
- `lyree_media::decode_mono_f32` shared FFmpeg decode helper.
- Tauri command `analyze_audio` with `spawn_blocking` and a cache keyed by path/size/mtime/beats-per-bar/version.
- Timeline toolbar «Анализ» button and Tempo menu: tap tempo, ÷2/×2, offset in seconds, time signature, metronome click, confidence badge with explicit medium/low warning, section count.
- Beat grid starts at the offset (ruler, lane grid lines and snapping); negative offsets wrap to the first line ≥ 0.
- Audio lane overlay: colored section bands with labels and an energy curve.
- Analysis persisted with the project (`analysis`, `analysisClipId`), undoable/redoable; tempo menu rendered in a fixed portal so it is never clipped by the toolbar.
- QA: `scripts/qa-stage4-analysis.mjs` (31 checks) and `docs/qa/stage-4-analysis.md`; benchmark helper `src-tauri/examples/analyze.rs` (3-minute track in ~4.7 s; BPM within ±0.2 on 90/110/128/140 test tracks).

### Stage 3 follow-up fixes (user review, 2026-12-10)

- Move snapping always uses the clip's left edge; trim snaps the active edge; marker magnets use a 5 px threshold with a live snap guide.
- Drag follows the pointer 1:1 with a 6 px magnet to the grid/edges/markers; the guide previews the release line. On release the clip always snaps to the nearest grid line (a clip edge or marker can win within 5 px); Alt keeps the drag and the drop free. Short drags no longer freeze or skip a line.
- Drag ignores sub-3 px jitter and disables the 45 ms left/width animation; the preview resets to the original position when a magnetic move returns to it.
- Blade tool: FL-style blue cut line with small Y caps on the hovered track, grid-snapped, Alt for free cuts; crosshair cursor.
- Playhead scrubbing snaps to the current grid; Alt is free.
- BPM is editable in the existing pill (40–300), persists and rebuilds the grid/ruler.
- Clip context menu: Copy, Cut, Duplicate, Split at playhead, Delete, Lock. Empty-lane menu: Paste here, Add marker here, Select all, Clear selection. Native context menu suppressed outside fields. Actions that cannot run on a locked track are disabled.
- Toolbar Copy no longer duplicates; Copy/Cut/Paste clipboard with Ctrl+C/X/V and a Paste button.
- Media library rows show only the favorite star; add/scenes/ban/relink moved to right-click. Favorites sort newest-first and persist.
- Media can be dragged from the library to the timeline with a ghost, target-track highlight, insertion line and clip entrance animation.
- Marker list button in the timeline header with jump/delete rows; marker right-click Jump/Delete.
- Timings: load/save via project state, Apply persists, Start uses the real playhead, Space tap stamps words, JSON/CSV import.
- Timeline shortcuts use physical key codes plus a letter fallback, so Ctrl+Z/C/X/V/D/A, S, B, V and M work on a Russian layout; Space always plays even after clicking a toolbar button.
- Clicking outside a field blurs it, so shortcuts work immediately after BPM or text editing.
- The lyric composition scales with the preview frame on large windows instead of staying fixed at 76 px.
- Tab no longer focuses/highlights chrome; tiny cross caps, smooth clip/menu/drop animations.

### Review fixes (2026-12-10)

- Image clips keep an arbitrary trim length instead of collapsing to 0.1 s.
- Locked tracks now block delete, duplicate and split.
- Atomic project/autosave writes (`tmp` + rename + `.bak`, backup recovery).
- Settings debounce no longer reverts a newer clip edit.
- New/Open preserve unsaved work as `Recovered project.lyrx` with a notice.
- No phantom demo clips when a project has media but no timeline.
- Relink propagates to timeline clips and keeps scenes/favorites.
- Native non-passive wheel zoom; no passive-listener warning.
- Timeline shortcuts are ignored while the Timings dialog is open.
- Close flushes queued saves before destroying the window.
- Import shows "Пропущено файлов: N"; folder scan has a cycle/depth guard.
- Pointer capture/cancel for drag, trim, scrub and marquee.
- Marker labels no longer duplicate; marquee skips hidden tracks.
- Reduced-motion import spinner stays functional.

### Stage 3 — timeline core

- Real timeline document: tracks, clips, markers, settings; autosave patches merge media and timeline safely.
- Bars/beats ruler with time labels, zoom 8–240 px/s, Ctrl+wheel zoom, Shift+wheel pan.
- Snap modes: Bar, 1/2, 1/4, 1/8, 1/16, 1/32, Triplet, Frame, Off; snaps to grid, clip edges, playhead and markers; Alt bypass.
- Move/trim with handles, blade, split at playhead, delete, duplicate, marquee, Shift multi-select, Ctrl+A.
- 100-step undo/redo; track mute/solo/lock/visibility; overlap transition placeholder.
- Markers: add with `M`, click to jump, double-click to delete.
- Transport: play/pause, frame step, loop, follow; audio element playback with sub-millisecond playhead sync.
- Filmstrip, image thumbnails and waveforms inside clips; media added via `+` or double-click.
- Dynamic asset scope for user media paths.
- 100-clip stress fixture at `?timelineStress=100`; 128.7 fps measured.

### Stage 2C — background import, scenes, relink and VFR

- Async background import queue with `media-import-progress` events, progress bar and per-file counter; UI stays responsive.
- Native drag & drop: drop overlay, auto-switch to Media, folders and files through the same import pipeline.
- Basic scene detection via ffmpeg `scene` filter; Scissors action, `N cuts` badge and thumbnail markers.
- Missing-file detection on load, danger border, `MISSING` badge and relink button; `relink_media` re-probes and rebuilds cache.
- Amber `VFR` badge with a CFR-proxy tooltip.
- Media panel stays mounted across navigation.
- 22-file / 30-minute acceptance run documented in `docs/reports/stage-02c.md`.

### Stage 2B — proxies, waveform and project files

- 720p CFR H.264 proxies for imported video.
- Three-frame filmstrip thumbnails for video.
- 160-peak waveform data rendered in the media pool for audio.
- VFR detection from ffprobe frame-rate metadata.
- Save As / Open project dialogs (`*.lyrx`) with Rust file commands.
- New project in the FILE menu: saves the current file-backed project, then resets autosave to an empty media library and the `Untitled project` chip.
- **FILE** menu in the topbar: Open, Save, Save As and a newest-first list of local projects by name.
- Project chip is fixed at 180 px; overflowing names fade out over the last 24 px before `DRAFT` with a full-name tooltip. It gets its own project-switcher dropdown, the same width as the chip and names only, with hairline row dividers; the panel attaches seamlessly to the chip like its continuation. Rows reuse the chip title's typography and left edge; opening fades and slides 6 px (disabled under reduced motion). It no longer opens FILE.
- No focus outline on topbar menu buttons or the project chip.
- Menu strip layered above the titlebar drag region: hover works, and the pressed state stays light instead of flashing dark.

### Stage 2A — chassis and media import

- Custom metallic window chrome: native decorations disabled, draggable titlebar, functional minimize/maximize/close, 1440 px minimum width.
- FL-style menu strip: FILE / EDIT / ADD / PATTERNS / VIEW / OPTIONS / TOOLS / HELP (placeholders).
- Global selection guard: text selects only in inputs, textareas, selects and contenteditable fields.
- Native folder import with Tauri dialog plugin.
- ffprobe media metadata, video/image thumbnails and media pool with favorites/ban.
- Media library autosave/load via `projects/autosave.json`.

### Changed

- Removed the permanent lyrics/timing drawer under the player.
- Replaced the pale interim palette with mid-contrast metallic graphite; no acid/neon/glow.
- Removed the debug Spike button from the product shell; `?spike=auto` remains for QA.

### Stage 0 foundation (prior)

- Tauri 2 + React 19 + TypeScript shell.
- Rust workspace: core, media, audio, whisper crates.
- Stage 0 spike panel: WebCodecs checks, FFmpeg version, 5-second test clip, canvas FPS, decode/play test.
- WebView2 spike verified: H.264 main L4.2 1080p encode, FFmpeg 9.0.2, 5-second H.264/AAC test clip, asset protocol playback.
- Playwright/CDP spike runner for the real Tauri WebView2 window.
- Design skeleton with strict graphite, muted chartreuse and desaturated content violet. The first acid-lime palette was rejected as too harsh and replaced before Stage 0 review.
- Legibility pass: brighter secondary text, slightly larger labels and controls, no neon glows around chrome.
- CI and draft release workflow skeletons.
- Planning docs, stage plan and agent checklist.
- ADR 0001 for the Tauri + React + Rust core architecture.

### Known limitations

- Real media import, timeline editing, lyrics, Pulse and export are later stages.
- Stage 1 typography is bundled; Greek and Vietnamese font subsets are intentionally excluded.
