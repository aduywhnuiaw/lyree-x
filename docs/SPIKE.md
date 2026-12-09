# Stage 0 — WebCodecs / FFmpeg spike

Status: measured on the target machine
Date: 2026-12-10

## Environment

| Component | Version |
|---|---|
| OS | Windows 10.0.26200 (Windows 11) |
| WebView2 | 158.0.4370.61 |
| Chromium engine | 158.0.0.0 |
| FFmpeg | 9.0.2-full_build-www.gyan.dev |
| Rust | 1.100.1 stable MSVC |
| Node | 26.14.0 |
| GPU | NVIDIA GeForce RTX 2070 SUPER |

## Results

Measured through the Stage 0 spike panel inside the real Tauri WebView2 window via CDP.

| Check | Result |
|---|---|
| `VideoEncoder` H.264 baseline L3.1 · 720p | supported |
| `VideoEncoder` H.264 baseline L3.1 · 1080p | **not supported** (expected: level too low) |
| `VideoEncoder` H.264 main L4.2 · 1080p | **supported** |
| `VideoEncoder` H.264 high L5.1 · 4K | supported config; performance not measured |
| `VideoEncoder` VP9 · 1080p | config not supported by this WebView2 build |
| H.264 main 1080p encode | 30 frames, 30 chunks, 105.8 KB |
| FFmpeg sidecar command | `ffmpeg version 9.0.2-full_build-www.gyan.dev` |
| Test clip generation | 1920×1080, 30 fps, H.264 + AAC, 5.000 s, 3.6 MB |
| Video playback through asset protocol | 61 frames in 2 s window, 30.1 fps (includes startup) |
| Canvas 3-layer synthetic composite | 80–177 fps across runs (latest 176.8); not a vsync benchmark |

Screenshots and raw spike log:

- `docs/qa/stage-0-shell.png`
- `docs/qa/stage-0-spike.png`
- `docs/qa/stage-0-spike.json`

## Decisions

- **WebCodecs is the primary preview/export path.** H.264 Main L4.2 works at 1080p in WebView2.
- **H.264 codec strings must be negotiated per resolution.** Do not hardcode `avc1.42001f` for 1080p; use `avc1.4d002a` or a runtime-checked equivalent.
- **FFmpeg sidecar is confirmed** for proxies, thumbnails, waveform, scenes, mux and fallback.
- **Asset protocol works** for generated media playback.
- **VP9 encode is not a reliable fallback here.** H.264 + FFmpeg is the primary path.

## Gaps

These are explicit Stage 0 gaps, not hidden assumptions:

- WebCodecs `VideoDecoder` via `mediabunny` is not wired yet; the spike used native `<video>` playback through the asset protocol. Media import stage will add the demux/decode path.
- The 80 fps check is a synthetic 3-layer canvas, not three real video layers. Real multi-video decode is a Stage 2/3 measurement.
- FFmpeg ASS/libass fallback was not exercised. It remains the fallback if the WebCodecs path fails later.
- Installer and updater verification are pending the current NSIS build.
- 4K H.264 is config-supported but not performance-tested.
