# Lyree X

Desktop lyric-video editor with beat-synced auto-assembly and an FL Studio-like timeline.

> Status: **Stage 3 — timeline follow-up fixes**. The product is being built in gated stages; see [`docs/planning/STAGES.md`](docs/planning/STAGES.md) and [`MASTER.md`](MASTER.md).

## What it will do

- Import an audio track and a folder of clips or one long video.
- Analyze BPM, beats, sections and energy.
- Import word timings from JSON/CSV, tap them in, or extract them locally with Whisper.
- Generate a dynamics-aware draft: more cuts where the track is dense, longer shots where it is sustained.
- Regenerate with seeds, lock clips, draw a Pulse intensity curve.
- Edit manually in a grid-based timeline: move/trim with snap, hold Alt for free movement, overlap for transitions, undo.
- Style lyrics with per-word overrides, karaoke animations and presets.
- Export a WYSIWYG MP4 with audio.
- Install one EXE; nothing else is required. Updates are in-app and only appear after a release is explicitly approved.

## Stack

- **Shell:** Tauri 2
- **UI:** React 19 + TypeScript + Vite
- **Core:** Rust workspace (`lyree-core`, `lyree-media`, `lyree-audio`, `lyree-whisper`)
- **Video:** WebCodecs + `mediabunny`; FFmpeg sidecar for proxies, scenes, thumbnails, waveform and mux
- **Audio:** WebAudio + Rust analysis
- **Whisper:** local, bundled model

## Development

Prerequisites on Windows:

- Node.js 26+
- Rust stable MSVC
- Visual Studio Build Tools with the C++ workload
- WebView2 Runtime
- FFmpeg/ffprobe in `PATH` for the Stage 0 spike

Commands:

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd run tauri dev
```

Checks:

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## Repository workflow

- `main` is protected and always releasable.
- Every change goes through a short-lived branch and a pull request.
- CI must be green; merge with squash.
- Releases are built from tags, but published only after explicit approval.
- Draft and pre-releases are invisible to the in-app updater.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`docs/planning/RELEASE.md`](docs/planning/RELEASE.md).
Operational details: [`docs/RELEASE.md`](docs/RELEASE.md) (installer, signing, release gate) and
[`docs/UPDATE.md`](docs/UPDATE.md) (in-app updater, rollback).

## Structure

```
src/                 React UI and the Stage 0 spike panel
src-tauri/           Tauri app and Rust commands
crates/lyree-core/   Project, timing and generation model
crates/lyree-media/  FFmpeg helpers
crates/lyree-audio/  Beat grid and analysis model
crates/lyree-whisper/ Local Whisper model metadata
docs/planning/       Product plan, stages, design, release, checklist
.github/             CI, release workflow, issue/PR templates
```

## License

AGPL-3.0-or-later. See [`LICENSE`](LICENSE).

Third-party notices: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
