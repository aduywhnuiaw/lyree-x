# Changelog

All notable changes to Lyree X are documented here.
The format follows Keep a Changelog and Semantic Versioning.

## [Unreleased]

### Added

- Stage 0 foundation: Tauri 2 + React 19 + TypeScript shell.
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

- Real media import, timeline editing, lyrics, Pulse, export and installer are later stages.
- The Stage 0 UI uses system font fallbacks until the design system stage bundles fonts.
