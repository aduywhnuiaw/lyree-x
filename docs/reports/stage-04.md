# Stage 04 — Audio analysis and beat grid

Status: complete — merged after autonomous QA (user waived the approval gate on 2026-12-11 and again on 2027-01-02)
Branch: `feat/audio-analysis`
PR: [#13](https://github.com/aduywhnuiaw/lyree-x/pull/13)
Date: 2026-12-11 (QA finish 2027-01-02)

## What was done
- Rust DSP in `crates/lyree-audio/src/analysis.rs`: BPM via normalized autocorrelation over a kick-weighted onset envelope, musical tempo prior + half-time guard, octave folding; beat grid; least-squares grid refinement (`refine_grid`) for sub-BPM accuracy and phase; downbeats (low-band phase); broadband onsets; energy bands (rms/low/mid/high/spectral flux); section detection via bar-level novelty; confidence score. Deterministic.
- Shared media decode helper `lyree_media::decode_mono_f32` (FFmpeg → mono f32 at a chosen rate), reused by waveform peaks and analysis.
- Tauri command `analyze_audio(path, beats_per_bar, force)` with a cache keyed by path/size/mtime/beats-per-bar/version under the app cache dir; runs in `spawn_blocking`.
- Frontend model: `TimelineSettings.offset`, `metronome`; `TrackAnalysis`, `AnalysisSection`, `AnalysisEnergyFrame`; `analysisClipId`; `gridStart` offset-aware; `snapTime` snaps to the offset grid.
- Timeline UI: Analyze button, tempo dialog (tap tempo, half/double, offset, time signature, metronome), confidence indicator + explicit low/warn confidence messages, section bands + labels + energy curve on the audio lane, metronome click during playback.
- Grid lines and ruler marks start at the offset (including negative offsets wrapped to the first line ≥ 0).
- Dev/QA helper: `cargo run -p lyree-x --example analyze -- <audio>` prints BPM/confidence/offset/sections and timings.
- Tests: 16 Rust audio tests (click/groove tracks 75/100/124/172 BPM, offset phase, downbeats, sections, energy bands, 3-minute budget, deterministic, noise confidence, short input); 16 frontend tests (including new grid/offset/snap tests).

## What was not done
- Pulse generator — out of scope (Stage 8, assigned to a parallel agent).
- Real commercial music tracks were not used; QA uses generated multi-instrument (kick/hat/bass/pad) test tracks. The operator can run the QA helper on any local track.

## How to run / test
- `scripts\cargo-env.cmd fmt --all --check`
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings`
- `scripts\cargo-env.cmd test --workspace`
- `npm.cmd run lint` / `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- `scripts\tauri.cmd dev` → import an audio clip → «Анализ».
- CLI benchmark: `scripts\cargo-env.cmd run -p lyree-x --example analyze -- path\to\track.wav`

## Demo
- Screenshots: `docs/qa/stage-4-analysis.png`, `docs/qa/stage-4-analysis-menu.png` (UI QA).
- Video: n/a.
- Exported file: n/a.
- Benchmarks (dev profile, Windows 11, FFmpeg decode + analysis):
  | Track | BPM expected | BPM detected | Confidence | Offset | Decode | Total |
  |---|---|---|---|---|---|---|
  | electronic-128.wav (30 s) | 128 | 128.06 | 0.945 | 0.141 s | 95 ms | 0.86 s |
  | electronic-140.wav (30 s) | 140 | 139.96 | 0.946 | 0.125 s | 83 ms | 0.80 s |
  | slow-90.wav (30 s) | 90 | 90.00 | 0.952 | 0.382 s | 87 ms | 0.85 s |
  | live-110-jitter.wav (30 s, ±8 ms jitter) | 110 | 109.99 | 0.954 | 0.280 s | 90 ms | 0.81 s |
  | long-128-180s.wav (3 min) | 128 | 128.06 | 0.945 | 0.183 s | 232 ms | 4.68 s |
  - 3-minute track analyzed in ~4.7 s (budget: <30 s).
  - White noise (15 s) yields confidence 0.46 and triggers the low-confidence warning in the UI.

## Acceptance criteria
- [x] BPM within ±1 BPM on test tracks, or clear confidence warning — electronic 128/140, slow 90, live 110 all within ±0.1 BPM; white noise triggers confidence warning.
- [x] Grid aligned after offset adjustment — offset applied to ruler, grid lines, and snapping; grid refinement fits detected kick onsets.
- [x] 3-minute track analyzed in under 30 seconds — 4.68 s total including decode.
- [x] UI stays responsive — analysis runs in `spawn_blocking`; UI thread only serializes the result.

## Tests
- `cargo fmt --check`: passed
- `cargo clippy -- -D warnings`: passed (workspace, all targets)
- `cargo test`: passed (16 audio + 7 core + 5 media + 2 whisper model/whisper = 30 tests)
- `npm.cmd run lint`: passed
- `npm.cmd run typecheck`: passed
- `npm.cmd run test`: passed (16)
- `npm.cmd run build`: passed
- Manual QA: automated UI QA in `docs/qa/stage-4-analysis.md` (see report).

## Performance
- UI: analysis off the main thread; no per-frame React work added beyond existing timeline painting.
- Preview: unchanged.
- Analysis: ACF O(n · lag) + FFT; 3 min at 22.05 kHz ≈ 4.7 s total in dev build (decode 0.23 s).
- Export: n/a.
- Memory: energy frames at ~0.046 s step (~3 800 frames for 3 min); full analysis JSON persists with the project (≈200 KB for 3 min).

## Known issues / risks
- Analysis targets the first/selected audio clip on the timeline; switching between multiple audio clips is not yet automatic.
- Energy curve is persisted fully in project JSON; could be trimmed to sections/summary in a later migration if project size matters.
- Auto-detected offset has ~10–30 ms frame-quantization jitter; manual offset field allows fine correction.
- The tempo prior can pick half-time for material in the 160–180 BPM border on unusual grooves; ÷2/×2 buttons handle it.
- Rust toolchain and FFmpeg PATH had to be restored after a machine-level file corruption incident on 2026-12-21; project was restored from GitHub into `D:\.worspase_opencode\Lyree X recovered`.

## Decisions needed
- None. Full energy persistence kept as-is for Stage 5 onset snapping; revisit if projects grow.

## Next stage
- Stage 5 — Lyrics import and timing editor (parallel workstream started 2027-01-02).
