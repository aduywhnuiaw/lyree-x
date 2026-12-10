# Stage 04 — Audio analysis and beat grid

Status: ready for review (manual QA pending)
Branch: `feat/audio-analysis`
PR: [#13](https://github.com/aduywhnuiaw/lyree-x/pull/13) (draft)
Date: 2026-12-11

## What was done
- Rust DSP in `crates/lyree-audio/src/analysis.rs`: BPM via normalized autocorrelation + octave folding, beat grid, downbeats (bass-weighted phase), onsets, energy bands (rms/low/mid/high/spectral flux), sections (novelty boundaries), confidence. Deterministic; 12 unit tests on synthetic click tracks, tones and section changes.
- Shared media decode helper `lyree_media::decode_mono_f32` (FFmpeg → mono f32 at a chosen rate), reused by waveform peaks and analysis.
- Tauri command `analyze_audio(path, beats_per_bar, force)` with a cache keyed by path/size/mtime/beats-per-bar/version under the app cache dir; runs in `spawn_blocking`.
- Frontend model: `TimelineSettings.offset`, `metronome`; `TrackAnalysis`, `AnalysisSection`, `AnalysisEnergyFrame`; `gridStart` offset-aware; `snapTime` snaps to the offset grid.
- Timeline UI: Analyze button, tempo dialog (tap tempo, half/double, offset, time signature, metronome), confidence indicator, section bands + labels + energy curve on the audio lane, metronome click during playback.
- Grid lines and ruler marks now start at the offset.

## What was not done
- Manual QA on Windows (clean install, Cyrillic paths, DPI) — pending.
- Benchmarks on a real 3-minute track — pending (synthetic estimate: analysis <1 s for 3 min at 22.05 kHz).
- Pulse generator — out of scope (Stage 8).

## How to run / test
- `scripts\cargo-env.cmd fmt --check`
- `scripts\cargo-env.cmd clippy --workspace -- -D warnings`
- `scripts\cargo-env.cmd test --workspace`
- `npm.cmd run lint` / `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- `scripts\tauri.cmd dev` → import an audio clip → Analyze.

## Demo
- Screenshots: pending.
- Video: pending.
- Exported file: n/a.
- Benchmarks: pending (synthetic).

## Acceptance criteria
- [ ] BPM within ±1 BPM on test tracks, or clear confidence warning — DSP tested on synthetic; real-track QA pending.
- [x] Grid aligned after offset adjustment — `gridStart` + `snapTime` use offset; manual offset commit.
- [ ] 3-minute track analyzed in under 30 seconds — expected, not yet measured.
- [x] UI stays responsive — analysis in `spawn_blocking`; build/typecheck green.

## Tests
- `cargo fmt --check`: passed
- `cargo clippy -- -D warnings`: passed (workspace)
- `cargo test`: passed (26 tests)
- `npm.cmd run lint`: passed
- `npm.cmd run typecheck`: passed
- `npm.cmd run test`: passed (9)
- `npm.cmd run build`: passed
- Manual QA: pending

## Performance
- UI: analysis off the main thread.
- Preview: unchanged.
- Analysis: O(n · lag) autocorrelation; ~20 M ops for 3 min at 22.05 kHz.
- Export: n/a.
- Memory: energy frames at 0.05 s (~3 600 for 3 min).

## Known issues / risks
- Analysis is tied to the first audio clip on the timeline; multi-clip projects re-analyze on selection change is not wired.
- Full energy curve is persisted in the project JSON (~200 KB for 3 min); autosave writes it on every commit.
- BPM input accepts decimals but `commitBpm` rounds to 0.01; tap tempo uses a median of recent intervals.
- Metronome uses a Web Audio click; suspended contexts resume on first interaction.
- Confidence heuristic is coarse; needs real-track calibration.

## Decisions needed
- Whether to persist full energy in the project or only sections/markers (PLAN data model lists `audio: { bpm, offset, timeSignature, sections, markers }`).

## Next stage
- Stage 5 — Lyrics import and timing editor, after Stage 4 approval.
