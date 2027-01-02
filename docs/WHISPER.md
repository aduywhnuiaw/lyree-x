# Whisper transcription (Stage 7)

Local-only transcription and lyric alignment. No network is used at runtime:
FFmpeg decodes the chosen media to 16 kHz mono float PCM, whisper.cpp runs on
the local CPU (or Vulkan when compiled in), and the raw transcript is cached
under the app cache directory.

## Model files

`lyree-whisper` expects whisper.cpp `ggml-*.bin` models (no re-encoding).

Model discovery order (`lyree_whisper::discover_models` / `resolve_model`):

1. Explicit file picked in the UI (`modelPath`, `ggml-*.bin`).
2. Explicit model id picked in the UI (`modelId`).
3. `LYREE_WHISPER_MODEL` environment variable (full path to a `.bin` file).
4. Installed catalog model in the model directories:
   - `ggml-small.bin` (preferred, ~466 MB),
   - `ggml-large-v3-turbo-q5_0.bin` (~1090 MB),
   - any other `ggml-*.bin` placed in the model directory.
5. Fallback: first present model.

Model directories (priority order, duplicates removed):

1. `LYREE_MODELS_DIR` (optional path list, `;`-separated on Windows,
   highest priority override),
2. Tauri `app_local_data_dir()/models` → on this build
   `%LOCALAPPDATA%\com.lyreex.app\models` (models placed by the user; Stage 7
   dev/QA location),
3. Tauri `resource_dir()/models` → on Windows `resource_dir()` is the folder
   containing the executable, so the full installer's
   `models/ggml-small.bin` resource lands at
   `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin` (per-user NSIS install dir)
   and is found here first after the user models directory,
4. legacy/installer fallback `%LOCALAPPDATA%\Lyree X\models` and
   `%LOCALAPPDATA%\LyreeX\models` (used when `resource_dir()` differs from the
   install dir or is unavailable).

Files smaller than 1 MB are ignored (treated as missing/corrupt).

The Stage 11 full installer (`src-tauri/tauri.full.conf.json`) bundles
`models/ggml-small.bin` into the install directory's `models\` folder, i.e.
`%LOCALAPPDATA%\Lyree X\models\ggml-small.bin`; the app finds it through the
Tauri resource dir and the legacy path fallback above. The app-only update
package (`src-tauri/tauri.conf.json`) contains no `models/` (or `ffmpeg/`)
resources, and `scripts/release-preflight.mjs` enforces that, so in-app
updates never replace or delete the Whisper model. The user models dir
(`%LOCALAPPDATA%\com.lyreex.app\models`), `LYREE_MODELS_DIR` and
`LYREE_WHISPER_MODEL` still override the bundled model.

Stage 7 QA on the dev machine used `ggml-tiny.bin` (downloaded outside the
repo into `%LOCALAPPDATA%\com.lyreex.app\models`) because no ggml model was
present on the machine; the repository never contains model binaries.

## Backend features and toolchain

`crates/lyree-whisper` features:

| Feature | Meaning |
|---|---|
| `native` (default) | Real whisper.cpp via `whisper-rs 0.16` (`whisper-rs-sys 0.15`). |
| `vulkan` | `native` + `whisper-rs/vulkan`. Needs Vulkan SDK and `WHISPER_DONT_GENERATE_BINDINGS` unset. |
| `mock` | Deterministic offline mock engine, no model needed. Used with `--no-default-features --features mock`. |

Building `whisper-rs-sys` on Windows needs:

- **CMake** (ships with Visual Studio Build Tools 2022 under
  `Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin`);
- **LLVM / libclang** for bindgen (`LIBCLANG_PATH`). The bundled
  `bindings.rs` in whisper-rs-sys is Linux-generated and fails static
  assertions on MSVC, so bindgen must run. On this machine libclang 18.1.1
  lives in `C:\Users\Kirill\bin\libclang\clang\native` (installed with
  `pip install libclang --target ...`), and `scripts\cargo-env.cmd` /
  `scripts\tauri.cmd` pick it up automatically.
- A Vulkan build additionally needs the Vulkan SDK (`VULKAN_SDK`) and
  GLSL/glslc from the SDK; without it, whisper.cpp links the CPU backend.

Mock build checks:

```powershell
scripts\cargo-env.cmd test -p lyree-whisper --no-default-features --features mock
scripts\cargo-env.cmd test -p lyree-whisper --no-default-features
```

## Pipeline

`lyree_whisper::extract(&mut engine, &request, &cancel, &progress)`:

1. validates samples, checks cancellation;
2. runs the engine (whisper-rs: token timestamps enabled, `no_context`,
   language auto-detect or explicit code, worker threads default to
   `min(available_parallelism, 8)`); engine progress maps to 2–92 % overall;
   cancellation is passed to whisper.cpp's abort callback;
3. aligns the raw words to provided lyrics (92–94 %) or formats raw
   segments; emits `done` at 100 %.

Tauri layers phases on top: `decode` (FFmpeg mono 16 kHz decode) 2 %,
`model` 5 %, then the crate pipeline mapped into 10–100 %.

Cancellation is cooperative: `whisper_cancel` sets an `AtomicBool` shared with
the running job. The abort callback stops decoding within whisper.cpp; the
command returns `{ status: "cancelled" }` (not an error, no partial cache
entry, no changes to timings). Decode/model load cannot be interrupted mid-call
but are checked immediately before and after.

### Cache

Key: `cache_key(media_fingerprint, model_fingerprint, language, CACHE_FORMAT_VERSION)`
— FNV-1a 64-bit over canonical paths, file sizes and mtimes plus normalized
language (`None`/`auto` share one key) and the raw-transcript format version.
The cache lives in `%LOCALAPPDATA%\com.lyreex.app\whisper\` (Tauri
`app_cache_dir()/whisper`) as `<key>.json`. Only the raw Whisper transcript is
cached; alignment to (possibly edited) lyrics is recomputed in milliseconds,
so changing the lyrics text still reuses the expensive transcription. The
"Игнорировать кэш" checkbox passes `force: true`.

### Loaded model context cache

The native whisper.cpp context is cached in memory between jobs
(`lyree_whisper::ModelCache`, capacity 2, LRU, keyed by canonical model path +
size + mtime). Repeated extractions with the same model skip the model reload
(~0.27 s for `tiny`, seconds for `small`/`large-v3-turbo`); each job still
creates its own `WhisperState`, so cancellation and progress reporting are
unchanged. Loading happens while holding the cache mutex so concurrent jobs
share one load; poisoned locks are recovered via `PoisonError::into_inner`
and failed loads are never cached. `clear_model_context_cache()` /
`model_context_cache_stats()` expose diagnostics.
`extract_and_cache()` is the single pipeline entry that writes the transcript
cache only on success — cancelled or failed runs never write cache files.

## Alignment and confidence

`lyree_whisper::align_lyrics` / `build_result`:

- Lyrics are split into non-empty lines and whitespace-separated words; output
  lines/words always use the user's lyric text (never Whisper's).
- Normalization for matching: lowercase, strip punctuation, `ё → е`.
- Global Needleman–Wunsch alignment (match +3, fuzzy ≥ 0.55 similarity
  `2.2 * sim`, mismatch −0.5, gap −0.75; Levenshtein-based similarity).
- Matched words → `source: "aligned"`, timing from Whisper, confidence =
  `whisper_probability * similarity`. Fuzzy matches lose confidence.
- Position-only matches to different-sounding words → `source: "substituted"`,
  low confidence (`prob * sim * 0.8`), Whisper timing kept for ordering.
- Unmatched lyric words → `source: "interpolated"`, distributed
  proportionally to character length between neighbouring anchors; leading and
  trailing runs use a median-word-duration heuristic instead of stretching to
  track bounds; confidence is derived from neighbours (`0.02..0.25`), `0` when
  nothing was recognised.
- Extra Whisper words not present in the lyrics are ignored.
- Result is clamped to `[0, duration]` and non-decreasing starts.
- Line confidence is the mean of word confidences; line bounds span its words.
- Very large inputs (> 16 M DP cells) fall back to a monotonic proportional
  map instead of allocating a huge traceback matrix.

Word grouping from whisper.cpp tokens (`lyree_whisper::words`): byte tokens are
merged across split UTF-8 sequences, whitespace starts a new word,
punctuation attaches to the previous word, word confidence is the mean token
probability. Segments without token timestamps fall back to segment text
distributed by character weight.

## JSON contract (Stage 5)

Tauri command `whisper_extract` returns:

```json
{
  "status": "completed",
  "result": {
    "version": 1,
    "language": "ru",
    "lines": [
      {
        "text": "Я так хочу",
        "start": 12.48,
        "end": 14.02,
        "confidence": 0.86,
        "words": [
          { "text": "Я", "start": 12.48, "end": 12.64, "confidence": 0.92, "source": "aligned" }
        ]
      }
    ]
  },
  "cached": false,
  "elapsed_ms": 4123,
  "backend": "whisper.cpp via whisper-rs",
  "model_id": "small",
  "language": "ru",
  "device": "cpu"
}
```

`source` and line `confidence` are additive fields; `sanitizeTimingResult`
in the TS adapter accepts the minimal generic shape
`{ lines: [{ text, start, end, words: [{ text, start, end, confidence }] }] }`
too.

### Stage 5 integration (canonical `LyricsDoc` / `LyricsPanel`)

Stage 5 retired the old `TimingsDialog` flow (the unused legacy component was
removed in the polish pass). Lyrics/timings now live in `timeline.lyrics`
(`LyricsDoc` from `src/features/lyrics/model.ts`) rendered by `LyricsPanel`,
and Whisper is launched from the **«Извлечь тайминги»** button in the
LyricsPanel header (and its empty state). It opens `WhisperDialog`
(`src/features/whisper/WhisperDialog.tsx`), a Radix modal wrapping the same
`WhisperPanel` review UI.

Canonical conversion (`timingResultToLyrics` in
`src/features/whisper/adapter.ts`):

- every word becomes `{ id, text, start, end }` in absolute seconds rounded
  with Stage 5 `roundMs` (ms precision);
- times are clamped at 0 and made monotonic/non-overlapping
  (`start = roundMs(max(rawStart, previousEnd))`, `end = max(start, roundMs(rawEnd))`);
- word ids are deterministic (`whisper-w-<line>-<word>`), line ids are
  `whisper-l-<line>`, duplicates resolved with suffixes;
- line bounds and text are derived from words with Stage 5 `reconcileLine`,
  and the document is passed through `normalizeLyrics`; `language` is copied
  from `TimingResult.language`;
- confidence/source are **not** part of the canonical `LyricWord` model; they
  remain in `state.whisper.result` for review and future UI.

Apply flow (`WhisperPanel.apply`):

1. Reads the live `LyricsDoc` from `getLyricsSnapshot().lyrics`.
2. `mergeLyricsWithResult(existing, result, mode)` builds the next `LyricsDoc`:
   - **Replace**: lyrics become the converted Whisper result.
   - **Merge** (default when lyrics already exist): existing lines whose
     normalized text matches a result line are updated in place (line id kept;
     word ids reused when the normalized word matches at the same index);
     unmatched existing/manual lines are preserved untouched with their ids;
     unmatched result lines are appended with unique ids. Nothing is dropped.
3. Commits through Stage 5's canonical bridge:
   `lyricsActions.replaceLyrics(nextDoc, { createClips: false })` — registered
   by `Timeline`; this updates `timeline.lyrics`, syncs already-linked text
   clips (start/duration/text/name), persists the timeline, and is **one undo
   step**. It does not auto-create new text clips; the existing “Связать”
   action in LyricsPanel creates clips for lines without them.
4. Saves `state.whisper` (`result`, `settings`, `appliedAt`, `applyMode`,
   `previousTimings`) via `saveProjectPatch({ whisper })`. `previousTimings`
   is now the canonical `LyricsDoc` snapshot from right before the apply.
5. Closes the dialog, selects the first Whisper line/word in `LyricsPanel`,
   and shows a status line (“Тайминги Whisper применены …”).

Restore (`WhisperPanel.restorePrevious`): normalizes
`whisper.previousTimings` with `normalizeLyrics`, commits it through
`lyricsActions.replaceLyrics(previous, { createClips: false })`, and swaps the
current lyrics into `whisper.previousTimings` (restore/redo toggle).

### Project state

- `timeline.lyrics`: canonical Stage 5 `LyricsDoc` (only place applied lyrics
  live; covered by timeline undo/redo and autosave).
- `state.whisper` (`WhisperProjectBlock`):
  - `version: 1`, `mediaPath`, `modelId`, `language`, `meta`
    (`cached`, `elapsedMs`, `backend`, `device`, `createdAt`),
  - `result`: the last review result (`TimingResult` with confidence/source),
    persisted on extraction completion — **without touching lyrics**,
  - `settings`: `language`, `modelId`, `modelPath`, `lyricsDraft`,
  - `appliedAt`, `applyMode` (`"replace" | "merge"`), `previousTimings`
    (canonical `LyricsDoc` snapshot before the last apply; used by restore).
- `state.timings` (legacy Stage 1 block): no longer written by Whisper; Stage 5
  migrates legacy `state.timings` into `timeline.lyrics` on project load via
  `fromLegacyTimings`.

## Tauri commands

- `whisper_status(modelPath?, modelId?)` → `WhisperStatus`
  (`engine`, `backend`, `available`, `vulkan`, `device`, `model_required`,
  `models_dir`, `model_dirs`, `models[]`, `selected`, `selected_model_path`,
  `env_model`).
- `whisper_extract({ request: { jobId, mediaPath, lyrics?, language?, modelPath?, modelId?, force?, translate?, threads? } })`
  → `Completed { result, cached, elapsed_ms, backend, model_id, language, device }`
  or `Cancelled`. Emits `whisper-progress` events:
  `{ jobId, phase: "decode" | "model" | "transcribe" | "align" | "done", progress: 0..1, detail? }`.
- `whisper_cancel(jobId)` → boolean; cancels one job (or all if `jobId` is
  empty).

## Tests and QA helpers

- Rust: `scripts\cargo-env.cmd test -p lyree-whisper` (34 tests; 36 with
  `mock`, 34 without backend) including alignment, word grouping, model
  discovery/resolution, cache keys/round-trip, pipeline progress/cancel with a
  fake engine, mock engine determinism. `src-tauri` tests cover the
  Tauri model-directory resolver: env-list priority, app-data > resource dir
  (`%LOCALAPPDATA%\Lyree X\models`) > legacy fallback order, dedupe when
  `resource_dir()` is the install dir, and discovery of the bundled
  `models/ggml-small.bin` in temp dirs with sparse placeholder files (no real
  model needed).
- TS: `npm.cmd run test` includes 12 Whisper adapter tests (canonical
  conversion/ms rounding/clamp+monotonic/BOM, replace/merge with id
  preservation, restore snapshot normalization, stats, sanitization, immutable
  word updates) alongside Stage 5 tests.
- Real-engine CLI helper:
  `scripts\cargo-env.cmd run -p lyree-whisper --example extract -- <model> <audio> [--lyrics file.txt] [--language ru] [--progress]`
  prints JSON including timings and `decode_ms`/`load_ms`/`total_ms`.
- UI QA drivers: `scripts/qa-stage7-whisper.mjs` (LyricsPanel → Extract
  timings → review → merge apply to canonical lyrics → linked clip sync →
  one-step undo) and `scripts/qa-stage7-cancel.mjs` (cancel twice during a long
  track). Both connect to WebView2 CDP on port 9222 and restore the saved
  baseline project.
