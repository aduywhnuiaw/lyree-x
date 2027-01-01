# Audio analysis improvements

Branch: `improve/audio-analysis` (based on `main` at `690ad98`)
Scope: `crates/lyree-audio/` only. Public API (`AudioAnalysis`, `AnalysisParams`, `analyze`) and all serialized field names are unchanged.

## What changed

### 1. Offset / beat-grid timing
- Frame timestamps now use the centre of the Hann analysis window (`frame_size / 2` latency) instead of the window start. Spectral flux peaks when a transient is inside the window, so window-start timestamps reported transients ~23 ms early.
- Onset peaks are refined with parabolic interpolation of the flux envelope (sub-frame precision).
- `refine_grid` was rewritten:
  - keeps the strongest peak per beat (ignores secondary bass/pad transients and off-beat hats);
  - assigns candidates by nearest beat (tolerates coarse tempo drift), then fits a least-squares line with median/MAD sigma clipping, iterating 3 times;
  - tracks long tracks without the previous extrapolation drift (3-minute track BPM error 0.06 → 0.00, offset bias 33 ms → 1 ms).
- `offset` remains wrapped to `[0, beat_duration)`. `beats`, `downbeats`, `onsets` all use the corrected transient timestamps.

### 2. Section detection
- Bar aggregation snaps to the beat-grid phase (`bar_origin = offset mod bar_duration`) instead of raw multiples of the bar length.
- Novelty compares relative changes per feature (RMS, low, high, spectral flux), bounded to `[0, 1]` with a scale floor, so quiet-band changes count and homogeneous tracks no longer fragment. Threshold `0.45`.
- Candidates require ≥4 bars from each other/section edges.
- Labels: intro/outro by first/last + low energy, chorus by loudness > 1.15× median, break by low energy or low transient/flux density (catches drumless breaks that are not very quiet), otherwise verse.
- Energy bands in `EnergyFrame` keep their existing frame-start timestamps for compatibility.

### 3. Confidence
- `beat_alignment` uses the median beat-envelope value at beat positions multiplied by the fraction of active beats, and requires at least 4 beats. Clean grooves stay at 1.0 alignment; a single DC/edge transient no longer yields alignment 1.0.
- White-noise confidence drops from 0.46 to ~0.18 (threshold warning < 0.5); pure DC and silence yield 0.0; clean test tracks remain 0.94–0.98.

## QA track measurements

Generated tracks in `C:\Users\Kirill\AppData\Local\Temp\opencode\stage4-qa\tracks` (22.05 kHz mono WAV); before = main `690ad98`, after = this branch. Command:
`scripts\cargo-env.cmd run -q -p lyree-x --example analyze -- <track>` (dev profile).

| Track | True offset | Offset before (error) | Offset after (error) | BPM before → after | Sections before → after | Total before → after |
|---|---|---|---|---|---|---|
| electronic-128.wav (30 s) | 0.150 s | 0.141 (−9.4 ms) | 0.149 (−1.0 ms) | 128.06 → 128.00 | 1 → 1 | 900 → 811 ms |
| electronic-140.wav (30 s) | 0.150 s | 0.125 (−25.2 ms) | 0.149 (−1.1 ms) | 139.96 → 140.00 | 2 → 1 | 803 → 797 ms |
| slow-90.wav (30 s) | 0.400 s | 0.382 (−17.6 ms) | 0.400 (+0.2 ms) | 90.00 → 90.00 | 1 → 1 | 807 → 808 ms |
| live-110-jitter.wav (30 s, ±8 ms) | 0.300 s | 0.280 (−20.0 ms) | 0.302 (+2.2 ms) | 109.99 → 110.01 | 2 → 1 | 808 → 807 ms |
| long-128-180s.wav (180 s) | 0.150 s | 0.183 (+33.4 ms) | 0.149 (−1.1 ms) | 128.06 → 128.00 | 7 → 1 | 4561 → 4560 ms |

- All offset errors are now within ~2.2 ms (target ≤10 ms).
- Confidence after: 0.945 / 0.946 / 0.952 / 0.954 / 0.945 (unchanged for clean tracks).
- 3-minute total 4560 ms (decode 228 ms, analysis ~4.33 s) vs 4561 ms before — no performance regression, well under the 30 s budget.
- Homogeneous 30 s and 3-minute tracks now consistently produce one section; previously 140 BPM, live-jitter and the 3-minute track produced spurious extra sections.

### Synthetic multi-section track (112 s, 120 BPM, offset 0.15 s)
8 bars quiet pad intro → 16 bars kick/bass verse → 16 bars louder chorus with hats/bright pad/stronger bass → 8 bars drumless pad break → 8 bars quiet outro. True section starts: `0.15 + [0, 8, 24, 40, 48] bars` = 0, 16.15, 48.15, 80.15, 96.15 s.

- Before (old detector, same grid): 4 sections at 0 / 16.0 / 48.0 / 80.0 / 112.0 s, labels `intro, verse, chorus, outro` (break+outro merged and mislabeled).
- After: 5 sections at 0 / 16.15 / 48.149 / 80.149 / 96.148 / 112.0 s, labels `intro, verse, chorus, break, outro`, energies ≈ 0.229 / 0.501 / 0.765 / 0.430 / 0.230.
- All boundaries land within <1 ms of the generated bar lines (tolerance in test: 2 bars / 4 s).

## Tests added (23 audio tests total, +7)

- `groove_offsets_align_with_transients_within_10ms` — deterministic groove tracks at 75/90/120/128/140 BPM with known offsets (0.125–0.4 s); checks BPM, wrapped offset range and circular offset error ≤10 ms (measured ~2 ms).
- `detects_intro_verse_chorus_break_outro_sections` — 112 s synthetic multi-section track; checks exact labels, boundaries within 2 bars, energy ordering.
- `resolves_half_and_double_tempo_ambiguity` — 86 vs 172 BPM click and groove tracks; verifies correct octave and confidence >0.3.
- `very_short_audio_is_finite_and_low_confidence` — 0.3 s and 0.5 s inputs; finite values, confidence <0.5.
- `silence_only_input_is_finite_and_has_zero_confidence` — 10 s silence; finite result, confidence <0.05, no onsets.
- `dc_offset_is_rejected_but_groove_survives_dc_contamination` — pure DC confidence <0.2; groove with +0.25 DC still detects 120 BPM and offset within 15 ms.
- `respects_sample_rate_parameter` — 44.1 kHz mono input with matching `AnalysisParams.sample_rate`.
- Existing white-noise test still passes; actual confidence moved from 0.46 to 0.18.

## Checks
- `scripts\cargo-env.cmd fmt --all --check` — passed.
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings` — passed.
- `scripts\cargo-env.cmd test --workspace` — passed (23 audio + 7 core + 5 media + 2 whisper + 1 app = 38 tests). Frontend untouched.

## Behavior changes / risks
- `offset`, `beats`, `downbeats`, `onsets` timestamps are ~23 ms later than before (window centre instead of window start) and now line up with audible transients. `AudioAnalysis.version` stays `1` and serialization field names are unchanged.
- Existing cached analyses in projects are not invalidated automatically by the crate change; re-running Analyze refreshes the grid/sections (cache key version lives outside this crate).
- `bpm` is now derived from the fitted grid period, so clean tracks report near-exact BPM (e.g. 128.00 instead of 128.06) and long tracks no longer drift.
- Section labels remain the same English tokens (`intro`, `verse`, `chorus`, `break`, `outro`); very short clips (< ~1 bar) may yield zero sections as before.
- Analyzer remains mono-only; stereo downmix stays the caller's responsibility (`lyree_media::decode_mono_f32`).
