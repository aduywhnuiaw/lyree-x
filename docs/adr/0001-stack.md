# ADR 0001 — Tauri 2 + React + Rust core

- Status: accepted
- Date: 2026-12-10

## Context

The product needs to be a fast, beautiful, easy-to-install Windows desktop lyric-video editor. The original brief asked for "all Rust"; the owner later clarified that speed, installation convenience and visual quality matter more than the UI language.

The hard parts are video decoding/encoding, compositing, audio analysis, Whisper and export. The UI is a dense custom editor but not the performance bottleneck.

## Decision

- Use **Tauri 2** as the desktop shell.
- Use **React 19 + TypeScript + Vite** for the editor UI and design system.
- Put media, analysis, Whisper, project I/O and export orchestration in a **Rust workspace**.
- Use **WebCodecs + mediabunny** as the primary preview/encode path, with FFmpeg as the sidecar for proxies, scenes, thumbnails, waveform, mux and fallback.
- Keep the Rust core UI-agnostic: Tauri commands plus a JSON project schema.
- Bundle WebView2 offline, FFmpeg, the Whisper model and fonts into one installer.
- Gate releases through draft GitHub Releases and signed in-app updates.

## Evidence

Stage 0 measured on the target machine (WebView2 158.0.4370.61):

- H.264 main L4.2 1080p `VideoEncoder` is supported.
- H.264 1080p encode produced 30 chunks from 30 frames.
- FFmpeg 9.0.2 sidecar works.
- A 5-second H.264/AAC test clip was generated and played through the asset protocol.
- A synthetic 3-layer canvas composite ran at 80 fps.

See `docs/SPIKE.md`.

## Consequences

Positive:

- Fast iteration on a polished, non-generic UI.
- Native performance for the media pipeline.
- One installer with no separate runtime installs.
- Core can be reused if the frontend is ever replaced with Dioxus/egui.

Negative:

- The UI is TypeScript, not Rust.
- Tauri/WebView2 is a platform dependency; it is bundled offline.
- WebCodecs codec behavior must be negotiated per resolution and verified on Windows.
- The updater and FFmpeg licensing need explicit release work.

## Alternatives considered

- **Electron:** mature video stack, but heavier and not chosen.
- **Pure Rust egui/wgpu:** attractive for autonomy, but slower to reach the required visual quality.
- **Tauri + Dioxus:** all-Rust source, but less mature UI ecosystem than React.
