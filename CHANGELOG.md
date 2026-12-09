# Changelog

All notable changes to Lyree X are documented here.
The format follows Keep a Changelog and Semantic Versioning.

## [Unreleased]

### Added

- Stage 1 design system: `MASTER.md`, strict metallic graphite tokens, IBM Plex Sans/Mono + Unbounded bundled locally.
- Timings button in the timeline toolbar next to the BPM selector, with a Radix Dialog editor: line list, word/start/end table, nudge, tap-sync state, align controls.
- Removed the dev-only `Stage 1 · metallic graphite` status text; the toolbar status shows `4/4 · 30 fps`.
- FL-like track headers with color strips and `M/S/L` controls.
- 16:9 letterboxed preview stage.
- Stage 1 screenshots at 1440×900 and 1280×800.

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
