# Stage 05 — Lyrics import and timing editor

Status: draft (ready for review after coordinator QA)
Branch: `feat/lyrics-timing`
PR: pending
Date: 2027-01-02

## What was done
- Canonical lyrics timing model in `src/features/lyrics/model.ts`: lines with words at millisecond precision, tolerant `normalizeLyrics` for saved/legacy state, line bounds derived from words, shift/rescale/split/merge/nudge/snap/onset helpers, overlap and timing validation.
- Import in `src/features/lyrics/parse.ts` + `LyricsImportDialog.tsx`: auto-detects JSON (canonical schema and common aliases), CSV (`,`, `;`, Tab; with/without header; UTF-8/BOM; quoted cells), LRC and SRT. CSV shows a mapping preview with per-column role selects, delimiter/header controls, sample rows, line/word counts, preview lines and warnings. Times accept seconds, `mm:ss.mmm`, `hh:mm:ss.mmm`, commas, `ms` and frame values (`30f`). Malformed input produces clear errors and skips bad rows with warnings. Legacy Stage 1 `timings` payload is migrated on project load.
- Export in `src/features/lyrics/export.ts`: LRC (`[mm:ss.mmm]`), SRT (`hh:mm:ss,mmm`), canonical JSON and CSV, preserving exact milliseconds. Desktop uses save dialog + new Rust command `write_text_file`; browser falls back to a blob download.
- Lyrics panel under the preview (`src/features/lyrics/LyricsPanel.tsx`, `LyricsTable.tsx`, `LyricsField.tsx`): collapsible via header chevron or Timeline `Timings` button; Russian UI; design tokens reused.
  - Lines tab: line list with linked-clip indicator and issue marker; selected-line word table; quick entry (`word`, `start`, `end`, Enter submits, next start prefilled); playhead buttons for word/line start and end; nudge ±10/±100 ms; snap word/line to nearest analysis onset; split at selected word; merge with next; add/delete word and line; shift-all by editable ms; validation list.
  - Tap sync: word and line modes, manual TAP button plus optional armed `T` hotkey, loop selected line or containing analysis section, stop.
  - Table tab: all words in one grid with spreadsheet-style keyboard navigation (arrows, Enter/Shift+Enter, Tab/Shift+Tab, Esc cancels), memoized rows for 500-word datasets.
- Timeline link (`Timeline.tsx`, `types.ts`, `bridge.ts`): `TimelineDoc.lyrics` persists with the timeline and is covered by the existing 100-step undo/redo; `Clip.lyricLineId` links text clips to lines. Import/sync/add-line/split create linked text clips when requested; editing words/lines updates linked clips. Dragging a linked text clip shifts its line and words live (ms-rounded); trimming scales word timings proportionally; split/copy/duplicate unlink copies. Selecting a linked clip selects its line and selecting a line selects its linked clip. Loop-range playback is wired through the bridge for line/section loops.
- Persistence/normalization: lyrics saved inside `timeline` autosave/project state; missing/partial lyrics normalized on load; App's work-preservation check counts lyrics-only projects.
- Styling appended to `src/styles/app.css` using existing tokens; linked clips get a small content-violet dot.

## What was not done
- Whisper transcription, text rendering/animations and Pulse remain out of scope (Stages 6–8).
- Manual QA in the packaged Tauri window (native save dialog for export, real autosave roundtrip, clean VM) is pending; browser QA and unit tests cover the logic paths.
- No support for linking arbitrary pre-existing unlinked text clips from the context menu; use "Клипы" or import with clip creation.

## How to run / test
- `npm.cmd install`
- `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run build`
- `scripts\cargo-env.cmd fmt --all --check`
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings`
- `scripts\cargo-env.cmd test --workspace`
- `npm.cmd run dev` → Lyrics panel under preview → «Импорт» → «Пример JSON» (or paste own JSON/CSV) → «Применить» → edit, tap, table, export.
- Optional QA helper not committed: headless Edge via `playwright-core` exercised the panel (import, mapping, move/trim linked clip, undo/redo, quick entry, table navigation, overlap, shift-all, tap line, export downloads).

## Demo
- Screenshots: pending (temporary QA captures in `%TEMP%\opencode\lyrics-qa`).
- Video: pending.
- Exported file: LRC/SRT/JSON/CSV downloaded during headless QA (`timings.*`).
- Benchmarks: headless Edge/Playwright, 500 words (50 lines × 10): import apply ~268 ms, table view first render ~460 ms, local cell typing ~125 ms (Playwright overhead included); edits commit one memoized cell. Unit model loop 100 word edits on 500 words < 400 ms guard.

## Acceptance criteria
- [x] Millisecond precision preserved — model rounds to 3 decimals; JSON/CSV/LRC/SRT roundtrip tests assert exact ms.
- [x] 500 words edit smoothly — memoized rows and identity-preserving model updates; measured in headless Edge.
- [x] No data loss on save/load — lyrics stored in `TimelineDoc`, normalized on load; roundtrip and legacy migration tests; Tauri manual roundtrip pending.
- [x] Undo works for timing edits — all lyric edits and linked clip drags commit through Timeline history; verified trim undo/redo in QA.
- [x] Canonical schema works with no user sample — `JSON_EXAMPLE` button, canonical parser tests, quick entry/add line.

## Tests
- `cargo fmt --all --check`: passed
- `cargo clippy --workspace --all-targets -- -D warnings`: passed
- `cargo test --workspace`: passed (30 tests)
- `npm.cmd run lint`: passed
- `npm.cmd run typecheck`: passed
- `npm.cmd run test`: passed (51 tests across 5 files; 35 new lyric tests for model/parse/export)
- `npm.cmd run build`: passed
- Manual QA: browser QA passed; packaged Tauri run pending

## Performance
- UI: 500-word table renders 500 memoized rows; typing only updates the focused cell's local draft; commit re-renders the changed row.
- Preview: unchanged (panel takes `clamp(236px, 29vh, 256px)` under the preview; collapsible).
- Analysis: n/a (onsets/sections mapped from existing Stage 4 `doc.analysis` into timeline time).
- Export: string generation only; no measurable cost for 500 words.
- Memory: lyrics JSON ~50 KB for 500 words; linked clips sync is O(clips + lines).

## Known issues / risks
- `buildDragDoc`/`snapReleased` now also produce lyrics changes; Stage 6/8 merges that edit Timeline drag code should keep the `lyrics` field in returned docs.
- Linked clip bounds are ms-rounded; very tiny rounding (≤0.5 ms) is intentionally absorbed to keep clip/line alignment.
- Editing a word start beyond its end clamps end to start (zero-duration issue shown in validation) rather than silently shifting end.
- Export filename is fixed to `timings.<ext>`; user chooses path in the desktop save dialog.
- Rust `write_text_file` is a small new command accepting an arbitrary path from the save dialog; same trust model as existing `save_project_to`.

## Decisions needed
- Whether Stage 6 text clips should read style from `LyricsDoc`/line metadata or keep style on clips only (current lyrics schema has no style fields yet).
- Whether the panel should stay open by default after Stage 6 preview work or remember collapsed state in project settings.

## Next stage
- Stage 6 — Text renderer and presets (after Stage 5 approval).
