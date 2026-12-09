# Stage 0 — Foundation, spike and delivery skeleton

Status: ready for review — core complete; in-app update skeleton and clean-VM proof proposed to move to Stage 11/12
Branch: `spike/foundation`
PR: [#1](https://github.com/aduywhnuiaw/lyree-x/pull/1)
Date: 2026-12-10

## What was done

- Public GitHub repository `aduywhnuiaw/lyree-x` created.
- `main` protected: PR required, linear history, no force push, no deletions, conversation resolution.
- Squash-only merges and branch deletion on merge configured.
- Tauri 2 + React 19 + TypeScript + Vite scaffold.
- Rust workspace: `lyree-core`, `lyree-media`, `lyree-audio`, `lyree-whisper`.
- Stage 0 shell: top bar, rail, Generate panel, preview, lyrics quick-entry, inspector, timeline, status bar.
- Design correction after user feedback: muted chartreuse instead of acid lime, desaturated content violet, neutral waveform, no neon glows, brighter secondary text and slightly larger labels for legibility.
- Stage 0 spike panel: WebCodecs support, 1080p encode, FFmpeg version, 5-second test clip, canvas FPS, decode/play test.
- Tauri commands: `app_info`, `demo_project`, `ffmpeg_version`, `generate_test_clip`, `spike_paths`.
- Tauri asset protocol enabled for cache/local data.
- CI: frontend lint/typecheck/test/build; Rust fmt/clippy/test; Tauri compile.
- Draft release workflow skeleton: build NSIS and create a draft GitHub Release; no auto-publish.
- Icons generated from the Lyree X brand PNG.
- Planning docs copied into `docs/planning/`; `AGENTS.md` added.
- License: AGPL-3.0-or-later.

## What was not done

- WebCodecs `VideoDecoder` demux/decode via `mediabunny` — native `<video>` playback used in the spike.
- Three real video layers; the FPS test is a synthetic 3-layer canvas.
- FFmpeg ASS/libass fallback.
- Production installer verification on a clean VM.
- In-app updater and draft/publish update gate; planned for Stage 12.
- Real media import, timeline editing, lyrics, Pulse, export.

## Scope proposal

Stage 0 as originally written also included an in-app update skeleton and a clean-VM update proof. Both are tightly coupled to the production installer and signing pipeline in Stage 11/12. Building a throwaway updater now would add a full release cycle without testing the real model/FFmpeg bundle.

Proposal: close Stage 0 with the proven foundation, WebCodecs/FFmpeg spike, local one-EXE install and draft-release workflow skeleton. Move the in-app update skeleton and clean-VM matrix to Stage 11/12, where they can be tested against the real production installer. This needs explicit approval.

## How to run

```powershell
npm.cmd install
npm.cmd run tauri dev
```

Spike auto-run inside WebView2:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
scripts\tauri.cmd dev
node scripts/spike-webview.mjs
```

## Demo

- Shell: `docs/qa/stage-0-shell.png`
- Spike panel: `docs/qa/stage-0-spike.png`
- Raw spike log: `docs/qa/stage-0-spike.json`
- Measurements and decisions: `docs/SPIKE.md`

## Acceptance criteria

- [x] Public repository and planning docs.
- [x] `main` protected.
- [x] Tauri + React + Rust workspace compile.
- [x] Frontend typecheck, tests and production build.
- [x] Rust fmt, clippy and tests.
- [x] WebCodecs H.264 1080p encode works in WebView2.
- [x] FFmpeg sidecar command works.
- [x] 5-second H.264/AAC test clip generated and probed.
- [x] Asset protocol playback works.
- [x] Canvas 3-layer synthetic composite measured.
- [x] NSIS installer builds (287 MB) and installs locally without admin.
- [x] Installed app launches and uninstalls cleanly.
- [x] CI green and required status checks enabled.
- [ ] Clean-VM installer check — proposed to Stage 11.
- [ ] In-app update skeleton (draft invisible, publish visible) — proposed to Stage 12.
- [ ] `mediabunny` VideoDecoder path.
- [ ] Three real video layers.

## Tests

- CI run `48407668261` — green: Frontend 41s, Rust 1m22s, Tauri compile 4m48s
- Branch protection now requires `Frontend`, `Rust`, `Tauri compile`
- Local NSIS install/uninstall — pass on the final palette build, see `docs/qa/install-local.md`
- `npm.cmd run typecheck` — pass
- `npm.cmd run test` — 7 tests pass
- `npm.cmd run build` — pass
- `npm.cmd audit` — 0 vulnerabilities
- `cargo fmt --all --check` — pass
- `cargo clippy --workspace --all-targets -- -D warnings` — pass
- `cargo test --workspace` — 16 tests pass
- Tauri dev on WebView2 — pass
- WebCodecs / FFmpeg spike — pass, see `docs/SPIKE.md`

## Performance

- Canvas synthetic 3-layer composite: 80–177 fps across runs (latest 176.8; not a vsync benchmark).
- Video playback through asset protocol: 61 frames / 2 s window (includes startup), 30.1 fps.
- H.264 1080p encode: 30 frames → 30 chunks → 105.8 KB.
- Release compile: 5m27s on the target machine (thin LTO, codegen-units 1). NSIS bundling downloads the WebView2 offline installer once.
- Installer size: 287 MB; silent per-user install, launch and uninstall passed locally.

## Known issues

- The first palette was acid-lime and too harsh; corrected in this stage. The screenshots in this report are the corrected palette.
- Stage 0 fonts fall back to system fonts; the design system stage bundles Golos Text, Unbounded and JetBrains Mono.
- The preview initially collapsed at 1440×900; fixed with a flex/min-height update.
- The updater is not wired yet; the release workflow currently creates a draft release with the NSIS artifact only.
- The FFmpeg build used for the spike is a local GPL full build; distribution must use an LGPL build with NVENC/Media Foundation.

## Decisions needed

- Approve the scope proposal: move the in-app update skeleton and clean-VM proof to Stage 11/12, and close Stage 0 on the proven foundation, spike, local installer and draft-release skeleton.
- Confirm the AGPL-3.0 license and personal repository owner.
- Confirm the Whisper model size after Stage 7 benchmarks.

## Visual note

The first palette was too acid and was corrected during Stage 0 to a muted graphite/chartreuse system with brighter secondary text. The current result is deliberately strict; the full visual polish, typography and spacing pass belongs to **Stage 1 — Design system and app shell**, which starts with the requested refinement before any feature work.

## Next stage

Stage 1 — Design system and app shell, after explicit approval of this stage and the scope proposal.
