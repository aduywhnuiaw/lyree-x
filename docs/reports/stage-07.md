# Stage 07 — Whisper transcription

Status: ready for review (integrated onto Stage 5/6/8/9 + security baseline)
Branch: `feat/whisper` (cherry-picked onto `origin/main` `690ad98`)
PR: not created/pushed (branch only, per subagent scope)
Date: 2027-01-02
Docs: [`docs/WHISPER.md`](../WHISPER.md)

## What was done

- **`lyree-whisper` crate (real local engine)**
  - Real whisper.cpp backend via `whisper-rs 0.16` / `whisper-rs-sys 0.15` (`native` default feature), plus deterministic offline `mock` feature (no model, for tests/dev) and a no-backend configuration that reports `available: false`.
  - `vulkan` feature forwards to `whisper-rs/vulkan` (documented, build not verified on this machine — no Vulkan SDK).
  - Model discovery/resolution: UI-selected file (`modelPath`) → UI model id → `LYREE_WHISPER_MODEL` → installed catalog (`ggml-small.bin`, then `ggml-large-v3-turbo-q5_0.bin`) → any `ggml-*.bin` in model dirs; files < 1 MB ignored. Model dirs: `LYREE_MODELS_DIR`, Tauri `app_local_data_dir()/models` (`%LOCALAPPDATA%\com.lyreex.app\models`), legacy `%LOCALAPPDATA%\Lyree X\models` / `LyreeX\models`.
  - Language auto-detect (`None`/`"auto"`) or explicit Whisper code validation.
  - Word timestamps from token timestamps: byte-level token grouping (split UTF-8 safe), punctuation attachment, token-probability confidence; segment fallback when token timestamps are missing/zero; language detection result.
  - Pipeline `extract()`: validates samples, drives engine with monotonic progress (2–92 % transcribe, 94 % align, 100 % done), cancels cooperatively, aligns/format output.
  - Real abort callback installed with whisper.cpp's raw C API because `whisper-rs 0.16`'s safe `set_abort_callback_safe` is UB on Windows (boxed trait object cast to concrete closure type → immediate encode abort error -6). Workaround documented in `native.rs`.
  - Cache keyed by media fingerprint (canonical path, size, mtime) + model fingerprint + normalized language + format version (stable FNV-1a, 16 hex chars) under `app_cache_dir()/whisper/<key>.json`. Raw transcript cached; alignments to changing lyrics are recomputed in milliseconds. Corrupt/old entries ignored; atomic temp+rename writes; `force` bypasses.
- **Alignment to provided lyrics**
  - Global Needleman–Wunsch alignment with normalization (lowercase, punctuation, `ё→е`, BOM stripping), exact/fuzzy matches (`source: "aligned"`, confidence = Whisper probability × similarity), positional mismatches (`source: "substituted"`, low confidence), unmatched words filled by character-weighted interpolation between neighbouring anchors (`source: "interpolated"`, low confidence; bounded heuristics for leading/trailing runs; 0 confidence with no anchors), extra Whisper words ignored, lyric text always preserved, times clamped and monotonic, line confidence = mean word confidence. Oversized inputs fall back to monotonic proportional mapping.
- **Tauri integration (`src-tauri/src/lib.rs`)**
  - `whisper_status(modelPath?, modelId?)`, async `whisper_extract(request)` (decode via `lyree_media::decode_mono_f32` at 16 kHz mono in `spawn_blocking`, cache hit fast path, progress events), `whisper_cancel(jobId)` (or all). Preserved Stage 5 `write_text_file` and all other commands in the merged handler.
  - `whisper-progress` events `{ jobId, phase: decode|model|transcribe|align|done, progress, detail? }`; cancellation returns `{ status: "cancelled" }` (not an error, no partial cache, no lyrics change); job registry cleaned up after completion/error/cancel.
  - Russian user-facing error messages for model missing/load, backend, audio, options, IO.
- **Stage 5 integration (follow-up on `origin/main` `690ad98`, including Stage 6 text, Stage 8 Pulse and Stage 9 manual editing)**
  - Legacy Stage 7 UI lived inside the retired `TimingsDialog`; that file is restored to `origin/main` and left unused. Whisper now lives in `WhisperDialog.tsx` (Radix modal with overlay/header) wrapping the same `WhisperPanel` review UI, launched from **“Extract timings”** in `LyricsPanel` header actions (and empty state).
  - Canonical conversion (`timingResultToLyrics`): Whisper `TimingResult` → Stage 5 `LyricsDoc` / `LyricLine[]` with absolute seconds rounded via `roundMs`, clamped ≥ 0 and monotonic/non-overlapping, deterministic word ids (`whisper-w-<line>-<word>`) and line ids (`whisper-l-<line>`), line bounds/text derived with `reconcileLine`, document normalized with `normalizeLyrics`; `language` copied. Confidence/source remain in `state.whisper.result` (canonical Stage 5 `LyricWord` has no such fields).
  - Apply modes (`mergeLyricsWithResult`):
    - **Replace** replaces lyrics with the converted result.
    - **Merge** (default when lyrics exist) updates matching lines in place (normalized text; line id kept; word ids reused when normalized word matches at same index), preserves unmatched existing/manual lines and ids untouched, appends unmatched result lines with unique ids; nothing dropped.
  - Apply commits through Stage 5's canonical path: `lyricsActions.replaceLyrics(doc, { createClips: false })` (registered by `Timeline`) updates `timeline.lyrics`, syncs linked text clips (start/duration/text/name), persists the timeline and is **one undo step**. Extraction itself never touches lyrics. New text clips are not auto-created (use Stage 5 “Связать”).
  - `state.whisper` keeps `result`, `meta`, `settings`, `appliedAt`, `applyMode`, canonical `previousTimings`; restore (`Вернуть предыдущие тайминги`) commits the snapshot through the same bridge and swaps current lyrics into `previousTimings` (restore/redo toggle). Legacy `state.timings` is no longer written; Stage 5 migrates old project data.
  - UI: setup column (engine/model/audio/language/lyrics/ignore-cache, progress/cancel, errors/notices), review (line list, word table with times/confidence/source, problem filter, stats), apply footer (merge/replace, restore, back). At 1440 px the LyricsPanel header keeps all actions visible (Import/Связать collapse to icon-only below 1600 px) and Whisper apply feedback appears as a transient overlay note inside the panel instead of consuming header width.
- **TS adapter/tests**: `sanitizeTimingResult`, `timingResultToLyrics`, `mergeLyricsWithResult`, `lyricsDocToLyricsText`, `previousLyricsFromBlock`, stats/tone/low-confidence, immutable word update with ms rounding.
- **Tooling/docs/security**: QA helpers `scripts/qa-stage7-whisper.mjs` (review → cache → merge apply → linked clip sync → undo/redo → reopen → restore) and `scripts/qa-stage7-cancel.mjs`; real-engine CLI example `crates/lyree-whisper/examples/extract.rs`; `docs/WHISPER.md`, `docs/DEV_ENV.md`, `docs/planning/STATUS.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md` (whisper.cpp MIT; whisper-rs/sys Unlicense; model dirs note updated); `scripts/cargo-env.cmd` & `scripts/tauri.cmd` auto-detect Build Tools CMake and libclang. New crates audited against `deny.toml` allow list (all MIT/Apache/BSD/Unlicense-class; no GPL/LGPL); `scripts/check-licenses.mjs` passes.

## What was not done

- No model binaries in the repo. Local QA used `ggml-tiny.bin` (77.7 MB) in `%LOCALAPPDATA%\com.lyreex.app\models`, downloaded outside the repo because no ggml model existed on the machine; `small` / `large-v3-turbo-q5` benchmarks were not run.
- Model bundling into the installer — Stage 11.
- Vulkan build not compiled or benchmarked (no Vulkan SDK); feature flag + CPU fallback in place.
- No inline timing edits in the Whisper review table (read-only; edits happen in the canonical `LyricsPanel` editor after Apply; `updateWordInResult` helper is ready for a future richer review UI).
- No auto-creation of timeline text clips on Whisper apply (`createClips: false` to avoid unexpected clips; existing linked clips sync; Stage 5 “Связать” creates clips).
- `cargo deny check` not run locally — `cargo-deny` binary is not installed on this machine; `cargo check --workspace --all-targets`, `scripts/check-licenses.mjs`, and a `cargo metadata --locked` license audit were used instead.
- No Push/PR/merge — committed on `feat/whisper` only.
- Vocal separation, cloud APIs — out of scope.

## How to run / test

```powershell
npm.cmd install
node scripts/check-licenses.mjs
scripts\cargo-env.cmd fmt --all -- --check
scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings
scripts\cargo-env.cmd test --workspace
scripts\cargo-env.cmd test -p lyree-whisper --no-default-features --features mock
scripts\cargo-env.cmd test -p lyree-whisper --no-default-features
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
```

Model for real runs: place `ggml-small.bin` (or any `ggml-*.bin`) in `%LOCALAPPDATA%\com.lyreex.app\models`, or set `LYREE_WHISPER_MODEL=<path>`, or pick it in the UI. Build prerequisites: CMake + LLVM/libclang (see `docs/DEV_ENV.md`).

Real-engine CLI:

```powershell
scripts\cargo-env.cmd run -p lyree-whisper --example extract -- `
  C:\Users\Kirill\AppData\Local\com.lyreex.app\models\ggml-tiny.bin `
  C:\Users\Kirill\AppData\Local\Temp\opencode\whisper-sample-ru.wav `
  --lyrics C:\Users\Kirill\AppData\Local\Temp\opencode\whisper-lyrics-ru.txt
```

UI QA (with `scripts\tauri.cmd dev` running and `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`):

```powershell
$env:LYREE_WHISPER_AUDIO="C:\...\whisper-sample-ru.wav"; node scripts\qa-stage7-whisper.mjs
$env:LYREE_WHISPER_LONG_AUDIO="C:\...\whisper-3min.wav"; node scripts\qa-stage7-cancel.mjs
```

## Demo

- Screenshots:
  - `docs/qa/stage-7-review.png` — Whisper dialog opened from LyricsPanel header, real whisper.cpp (tiny, CPU) review after aligning Russian TTS speech to provided lyrics (3 lines, 14 words, 87 % average; notice "Готово за 1.72 с · whisper.cpp via whisper-rs (cpu)").
  - `docs/qa/stage-7-applied.png` — Merge apply to canonical `timeline.lyrics`: existing line `existing-greeting` updated in place (same line/word ids, 0.2→0.29 s, linked text clip synced to 0.29 s/duration 1.71 s), manual line preserved, new Whisper lines appended, transient note "Whisper · объединение: 4 строк, 16 слов"; header actions all visible at 1440 px.
  - `docs/qa/stage-7-mismatch.png` — mismatched lyrics with an extra line: first 3 lines align (72–90 %), extra line "Лишняя строка которой нет" is interpolated at 19 % with 4 low-confidence words flagged.
  - `docs/qa/stage-7-cancel.png` — cancellation of a 3-minute track at 12 %: notice "Распознавание отменено. Текущие тайминги не изменены.", dialog idle, no error.
- Video: none (screenshots + script logs).
- Exported file: none (not in scope).
- Benchmarks (real whisper-rs tiny, CPU, debug build with RelWithDebInfo whisper.cpp, this machine):
  - 8.66 s English speech + lyrics: decode 75 ms, model load 269 ms, total **1.05 s**; 18/18 words aligned.
  - 10.91 s Russian speech + lyrics (auto-detect → `ru`): decode 80 ms, load 268 ms, total **1.64 s**; 14/14 words aligned.
  - 180.6 s Russian looped speech, no lyrics: decode 241 ms, load 279 ms, total **8.79 s** (≈20× realtime), 37 lines / 236 words.
  - UI extraction on the 10.91 s Russian sample: **1.6–2.3 s** (incl. IPC/FFmpeg); cache hit path: **1–2 ms** (`cached: true`, 3 lines).
- Expected on larger models (not measured): `small` (~466 MB) has ~6× the encoder/decoder compute of tiny → roughly 45–70 s for a 3-minute track on this CPU estimate; `large-v3-turbo-q5` is also CPU-heavy unless Vulkan offloads work. Vulkan build should reduce large-model time but requires Vulkan SDK + libclang; no numeric Whisper target is written in STAGES.md.

## Acceptance criteria

- [x] Fully offline — no network code/crates added; FFmpeg local decode, whisper.cpp local inference, local cache; UI displays engine/device; QA run used only local files.
- [x] No crash on cancel — real 3-minute extraction cancelled twice through the dialog at ~12 %; command returned `cancelled`, no error/console errors, timeline lyrics untouched, subsequent cancel worked again; Rust fake-engine tests cover pre-cancel, cancel during progress, cancelled backend error mapping, and empty/invalid audio.
- [ ] 3-minute track within agreed target — measured 8.79 s on CPU with tiny (75 MB); small/large-v3-turbo and Vulkan were not measured (no model files / no Vulkan SDK); target value needs confirmation.
- [x] User can review and apply without data loss — review shows words/lines/confidence/source and problem filter; merge keeps unmatched manual lines and ids, updates matched lines in place, replace explicit; pre-apply canonical `LyricsDoc` snapshot in `whisper.previousTimings`; restore verified in UI QA; extraction never touches lyrics; apply is one timeline undo step and syncs linked text clips; legacy `state.timings` untouched (null).
- [x] Alignment handles mismatched text — extra Whisper words ignored, missing lyric words interpolated between anchors, mismatched words substituted with low confidence, extra unsung lyric lines interpolated; verified in Rust tests, CLI run and UI mismatch run (4 lines, 18 words, 72 % avg, 4 flagged).
- [x] Stage 5 integration — Whisper dialog opens from LyricsPanel; apply writes canonical `timeline.lyrics` through `lyricsActions.replaceLyrics`, syncs linked clips, undo restores lyrics + clip in one step, redo re-applies, restore swaps back; `state.whisper.result` retains confidence/source; `state.whisper.previousTimings` canonical.
- [x] Cache reuse works end-to-end — QA `cacheCheck` returned `cached: true` in 1–2 ms for the same media/model/language with edited lyrics recomputed.

## Tests

- `scripts\cargo-env.cmd fmt --all -- --check`: passed.
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings`: passed.
- `scripts\cargo-env.cmd test --workspace`: passed — lyree-audio 16, lyree-core 7, lyree-media 5, **lyree-whisper 34**, lyree-x 1 (63 total).
- `scripts\cargo-env.cmd test -p lyree-whisper --no-default-features --features mock`: passed (36 tests).
- `scripts\cargo-env.cmd test -p lyree-whisper --no-default-features`: passed (34 tests).
- `node scripts/check-licenses.mjs`: passed (40 checks).
- `scripts\cargo-env.cmd check -p lyree-x --all-targets`: passed; `cargo check --workspace --all-targets`: passed (cargo-deny not installed locally; license audit via cargo metadata passed).
- `npm.cmd run lint` / `typecheck`: passed.
- `npm.cmd run test`: passed — 224 tests across 15 files (Stage 5/6/8/9 + **12 new Whisper adapter tests**: canonical conversion/ms rounding/clamp+monotonic/BOM, replace, merge line/word id preservation & collision avoidance, merge fallback, lyrics text/restore snapshot, stats/tone, minimal JSON sanitize, immutable word update).
- `npm.cmd run build`: passed.
- Manual QA (real engine in Tauri dev, WebView2 CDP, security-baseline CSP):
  - `scripts/qa-stage7-whisper.mjs`: `lyr-panel` visible, header trigger present, dialog status `whisper.cpp via whisper-rs`, model `ggml-tiny.bin · ~78 МБ`, review 3 lines/14 words/87 %/0 flagged, notice "Готово за 1.72 с", cache hit `cached: true` 1 ms; merge applied — `timeline.lyrics` lines `[existing-greeting, manual-line, whisper-l-1, whisper-l-2]`, `existing-greeting` start `0.29` with `greet-w1/greet-w2` ids, manual line untouched, linked clip `{start:0.29, duration:1.71}`, `whisper.result` 3 lines with confidence, `previousTimings` canonical `[existing-greeting, manual-line]`, `timings: null`; undo restored lyrics `[existing-greeting, manual-line]`, start `0.2`, clip `{0.2, 0.8}`; redo re-applied; reopened dialog had saved result + restore button; restore returned original lyrics/clip and swapped `previousTimings` to 4 applied ids; console errors `[]`.
  - Mismatch run: 4 lines, 18 words, 72 % avg, 4 flagged, extra line 19 % interpolated, cache check lines 4, errors `[]`.
  - `scripts/qa-stage7-cancel.mjs`: cancel at 12 % twice, notice/outcome as above, `timeline.lyrics` line ids `["manual-line"]`, `whisper.result` null, console errors `[]`.
  - CLI example runs (EN/RU/3-min/mismatch) — results above.

## Performance

- UI: extraction runs in `spawn_blocking`; progress events and cancel are async Tauri commands; review panel renders 3–4 lines instantly; Whisper dialog fits 1440×900 without scroll; LyricsPanel header stays within 704 px at 1440 (icon-only secondary actions).
- Preview: unchanged.
- Whisper (CPU, tiny, debug build): ~20× realtime on 3-minute audio; model load 0.27 s; FFmpeg decode 0.08 s (11 s) / 0.24 s (3 min). `small`/`large-v3-turbo` and Vulkan expected slower/faster respectively, pending measurement.
- Cache: key computation + JSON read/write milliseconds; raw transcript JSON for 3 min tiny ~100–300 KB.
- Memory: 16 kHz mono f32 = 11.5 MB for 3 min; whisper context ~tiny 100–200 MB, small ~0.5–1 GB (per job).

## Known issues / risks

- **whisper-rs 0.16 abort callback UB workaround**: `set_abort_callback_safe` caused whisper error -6; `native.rs` now installs a raw C abort callback pointing at `CancelToken`'s `AtomicBool`. Re-check when upgrading whisper-rs. Safe progress callback is used as-is.
- **Windows build prerequisites**: `whisper-rs-sys` bundled bindings are Linux-generated and fail MSVC static assertions; bindgen with LLVM/libclang plus CMake from VS Build Tools is required (auto-detected by `scripts/cargo-env.cmd`/`scripts/tauri.cmd`; CI/other machines need LLVM; documented in `docs/DEV_ENV.md`). Local libclang 18.1.1 installed to `C:\Users\Kirill\bin\libclang` via pip (outside repo).
- **Vulkan** feature not compiled; requires Vulkan SDK (`VULKAN_SDK`) and libclang (can't use bundled bindings).
- **cargo-deny** not installed locally (`cargo deny check` not run); `check-licenses.mjs` + metadata license audit pass, and all new licenses (Unlicense/MIT/Apache-2.0) are in `deny.toml`.
- **Model format**: only `ggml-*.bin` for whisper.cpp; local faster-whisper/ctranslate2 caches on the machine cannot be reused. QA used `ggml-tiny.bin` (downloaded to AppData); `small` vs `large-v3-turbo-q5` quality/speed decision still open.
- **Zero-duration words**: tiny occasionally emits equal start/end timestamps on short Russian words (e.g. `слова 9.29–9.29`, `по 9.48–9.48`); canonical conversion preserves them honestly, Stage 5 validation flags them (“Проблемы: 2” in QA), and the editor can correct them. Review panel is read-only.
- **Context not cached across jobs**: each extraction reloads the model (0.27 s tiny; seconds for small); consider a global model/context cache later.
- **Cancellation granularity**: whisper inference aborts via callback quickly; FFmpeg decode/model load are checked before/after but cannot be interrupted mid-call.
- **Confidence/source outside canonical lyrics**: Stage 5 `LyricWord` has only `id/text/start/end`, so confidence/source stay in `state.whisper.result` and are not carried into exports; if Stage 5 later extends the model, `timingResultToLyrics` can preserve them.
- **No auto text clips**: Whisper apply does not create timeline text clips (`createClips: false`); existing linked clips sync, and Stage 5 “Связать” creates clips for new lines.
- **Stage 5 legacy TimingsDialog**: still present in `src/features/timings/` but unused by App; left untouched from `origin/main` (not wired to Whisper).
- **QA audio**: TTS WAV samples and `ggml-tiny.bin` live outside the repo (temp/AppData); screenshots and logs are the committed evidence.

## Decisions needed

- Confirm the 3-minute performance target and preferred model (`small` vs `large-v3-turbo-q5`) on CPU vs Vulkan on the target machine; decide whether Stage 11 ships CPU-only or includes a Vulkan build.
- Confirm whether Whisper apply should optionally auto-create timeline text clips (currently existing linked clips sync only; Stage 5 “Связать” creates them) and whether confidence/source should be persisted in the canonical lyrics model later.
- Approve Stage 7 workflow (LyricsPanel → Extract timings → review → merge/replace/restore → canonical editor) to close the gate.

## Next stage

- Stage 5 — Lyrics import and timing editor (after approval of this stage); Stage 6 and onward unchanged. No next stage work started in this branch.
