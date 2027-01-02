# Wave 2 — Export and Whisper depth

Status: implemented on `feat/export-depth` (based on `main` `dad7a56`)
Branch: `feat/export-depth`
Date: 2027-01-02

## What was done

### Task A — Export depth (WebCodecs compositor + audio + native plan)

- **FX-lane overlays in the WebCodecs compositor** (`src/features/export/overlays.ts`, `compositor.ts`):
  - `resolveActiveOverlays(doc, time)` selects enabled `TimelineDoc.effects` blocks (`grain`, `light-leak`, `vhs`, `glitch`) using half-open `[start, start + duration)` intervals, clamps `intensity` to `0..1` (default `0.5`), drops invalid/zero-length/zero-intensity blocks and computes a short edge-fade envelope (`0.12 s` max; at most ¼ block length). `enabled` is the FX-lane visibility control (the Stage 9 FX lane has no separate `Track` object).
  - Procedural Canvas2D overlays per frame, drawn after text so the whole composition is affected:
    - `grain`: deterministic per-millisecond noise tile (`mulberry32` + FNV-1a overlay id seed) drawn scaled with `overlay` blending; shape fallback when no offscreen canvas exists;
    - `light-leak`: drifting warm/rose radial gradients with `screen` blending;
    - `vhs`: scanlines, moving tracking band, red/cyan chroma bleed at the edges;
    - `glitch`: deterministic RGB horizontal slices + offset bars seeded per frame.
  - Pure helpers exported/tested: `resolveActiveOverlays`, `normalizeOverlayEffect`, `overlayEnvelope`, `resolveActiveOverlays`, `glitchSlices`, `hashOverlayId`, `mulberry32`.
- **Stage 9 clip transitions in the compositor** (`transitions.ts`, `timeline.ts`, `compositor.ts`):
  - `activeTransitionsAt(doc, time)` pairs overlapping video/image neighbours on each visible track using `Clip.transition { type, duration, overlap }`: blend starts at the incoming clip's start, lasts `min(duration, overlap)` and reports progress `0..1`; progress reaches `1` inside longer overlaps and the outgoing clip is suppressed so there is no double-draw. Half-open clip/overlap boundaries are frame-accurate; unknown transition types fall back to crossfade.
  - `transitionProgressAt(time, blendStart, duration)` pure progress mapping.
  - `transitionDrawParams(type, progress)` pure parameters per type: `crossfade`/dissolve (incoming alpha = progress), `dip-black`/`dip-white` (fade through peak at 50 %), `slide` (horizontal push), `zoom` (scale + crossfade), `whip` (fast push with slight fade), `glitch` (crossfade + RGB slices), unknown → crossfade fade.
  - Compositor draws each active transition pair once (outgoing → incoming → glitch bars/dip overlay); missing-frame fallback draws whichever side decoded instead of both.
  - Text clip transitions are still not rendered (Stage 6 scene text renderer draws all text in one pass); documented as a limitation.
- **Audio mix speed/reverse/volume** (`timeline.ts`, `audio.ts`, `types.ts`, `plan.ts`, `crates/lyree-media/src/export.rs`):
  - `audioSchedule` carries `speed` (`effects.speed`, 0.25–4) and `reverse` (`effects.reverse`) and maps reverse slices to the descending high source position (`offset + (clip.duration - localStart) * speed`); `volume` gain remains clamped `0..2`.
  - `playbackWindow(item, sourceDuration)` maps schedule items to decoded buffers: forward `playbackRate = speed` + source-limited buffer span; reverse offset into a reversed copy of the decoded buffer, trims leading silence when the slice starts beyond the file end, clamps to available source; exported `createReversedBuffer` reverses channel data.
  - `renderAudioMix` caches one reversed buffer per file, sets `AudioBufferSourceNode.playbackRate`/gain and schedules `start(startInExport, bufferOffset)` + `stop(startInExport + duration)` for explicit output-duration control.
  - Native FFmpeg plan (`buildNativeArgs`) applies audio speed via chained `atempo` (0.5–2 stages for 0.25–4×), reverse via `areverse` on the segment before `atempo`, source ranges (`-ss`/`-t` = `duration * speed`; reverse slice `[offset - span, offset]`), `atrim` to the timeline duration, gain and `adelay`. Rust `NativeAudioClip` adds serde-defaulted `speed` (default 1) / `reverse` (default false) and validates speed; older payloads remain compatible.
  - Native plan notes now state exactly what FFmpeg applies vs skips: FFmpeg applies opacity, fit, audio gain/speed/reverse; video transform/color/blend/visual speed/reverse, transitions and FX-lane overlays are WebCodecs-only (notes emitted when present). NVENC stays the default codec; no GPL default was added.
- **Verification**: added headless unit tests for active overlay selection/params/envelope, deterministic glitch slices, transition progress/params and transition pair selection, audio schedule speed/reverse/volume, playback window mapping/reverse buffers, native audio plan mapping/notes, and Rust FFmpeg audio filter args. Verified the generated `atempo`/`areverse` filter chains with the local FFmpeg 6.1.1 binary (synthetic sine input, exit 0).

### Task B — Whisper performance/robustness

- **Loaded model context cache** (`crates/lyree-whisper/src/model_cache.rs`, `native.rs`, `lib.rs`):
  - Generic bounded LRU `ModelCache<C>` keyed by `ModelCacheKey { path (lowercase canonical), size, modified_ms }`, thread-safe via `Mutex`, recovers poisoned locks with `PoisonError::into_inner`, does not cache loader errors, and holds the lock across loads so concurrent jobs for the same model load once.
  - Native engine stores `Arc<WhisperContext>` from a global capacity-2 cache (`NativeWhisperEngine::load`), so repeated extractions reuse the loaded model (~0.27 s saved for tiny, more for small/large). Each job still creates its own `WhisperState`, progress callbacks and abort token are per job, and cancellation checks before/after model load remain.
  - `clear_model_context_cache()` / `model_context_cache_stats()` exported under the `native` feature.
- **Cancellation-safe transcript cache writes** (`engine.rs`, `src-tauri/src/lib.rs`):
  - New `extract_and_cache(engine, request, cancel, progress, cache_path)` wraps `extract()` and only writes the raw transcript cache after a successful, non-cancelled run; cache write failures never fail extraction. `whisper_extract` now uses this path instead of a separate write after cancel checks.
- **Tests**:
  - `model_cache.rs`: key sensitivity (path/size/mtime), LRU eviction, error non-caching, zero capacity, poisoned lock recovery, concurrent single-load + clear.
  - `engine.rs`: `extract_and_cache` writes on success, never writes on backend error or mid-flight cancel.
  - Existing cancellation/progress tests remain green; native/mock/no-backend configurations all compile and pass.

## Tests / checks

- `npm.cmd run lint`: pass
- `npm.cmd run typecheck`: pass
- `npm.cmd run test`: pass — 27 files, 352 tests (new: overlay helpers, transition helpers/pairs, audio speed/reverse/volume + reverse buffers, native audio plan notes)
- `npm.cmd run build`: pass (Vite chunk-size warning unchanged: main JS ~1.32 MB)
- `node scripts/check-licenses.mjs`: pass — 40/40 policy checks
- `scripts\cargo-env.cmd test -p lyree-whisper`: pass — 42 tests
- `scripts\cargo-env.cmd test -p lyree-whisper --no-default-features --features mock`: pass — 44 tests
- `scripts\cargo-env.cmd test -p lyree-whisper --no-default-features`: pass — 42 tests
- `scripts\cargo-env.cmd test -p lyree-media`: pass — 19 tests (2 new export audio tests)
- `scripts\cargo-env.cmd fmt --all -- --check`: pass
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings`: pass
- `scripts\cargo-env.cmd test --workspace`: pass
- `scripts\cargo-env.cmd check -p lyree-x --all-targets`: pass
- QA `scripts/qa-stage10-export.mjs` was not re-run: it requires the Tauri dev app with WebView2 CDP on a specific port and shared QA media; compositor behavior is covered by headless unit tests instead (new overlay/transition/audio helpers).

## Remaining risks / limitations

- Procedural overlays and transitions are Canvas2D approximations (not pixel shaders): VHS chroma shift is simulated with edge tint/scanlines, glitch uses additive RGB slices rather than true channel displacement, and light-leak shapes are procedural gradients. WYSIWYG parity with future preview rendering should be rechecked.
- Text clip transitions (`Clip.transition` on `kind: "text"`) are not applied; Stage 6 scene text rendering draws all text layers in one pass. Only video/image transitions are paired.
- Transitions between three concurrently overlapping clips on one track resolve the first active pair per timestamp; Stage 9 UI requires transitions per adjacent pair so this only affects overlapping-chain edge cases.
- Reverse audio in WebCodecs allocates one reversed copy of the decoded buffer per file (cached per mix); long files cost memory equal to the decoded PCM size. FFmpeg native audio reverse relies on `-ss`/`-t` segment extraction; source durations are still enforced by the schedule/plan, not by probing audio files in Rust.
- Native FFmpeg path still does not render video transform/color/blend/visual speed/reverse, transitions, FX overlays or Stage 6 text presets; notes now state this explicitly and WebCodecs remains the WYSIWYG path.
- Whisper model context cache keeps up to 2 loaded models in memory (~100–200 MB tiny, ~0.5–1 GB small each); two large models could retain ~2 GB until process exit or `clear_model_context_cache()`. Model loading still holds the cache lock (a second job for another model waits) and model load itself remains non-interruptible, checked before/after cancellation.
- No real-model Whisper/WebView2 end-to-end run was executed in this worktree; verification is unit/compile/filter-chain based. Main-only QA artifacts are untouched.
