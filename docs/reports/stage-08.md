# Stage 08 — Pulse auto-assembly

Status: ready for review (manual QA on Tauri build pending)
Branch: `feat/pulse-generator` (rebased onto `origin/feat/lyrics-timing` / Stage 5)
PR: draft (not opened by subagent)
Date: 2027-01-02

## Integration prep 2 (rebased onto Stage 6 / `origin/main` `b838ddd`)
- Rebased Stage 8 onto `origin/main` (`b838ddd`, Stage 6 text renderer/presets/fonts/inspector + merged Stage 5 + security baseline).
- Conflicts resolved: `timeline/types.ts` keeps Stage 6 `TextWordTiming` / `Clip.words` / `Clip.wordTimings` / `Clip.textStyle` alongside `Clip.locked` and Pulse `pulse`/`generate`/`lyricLines` doc fields; `styles/app.css` combines full Stage 6 text/preview/inspector CSS with the full Stage 8 Pulse CSS. `Timeline.tsx` auto-merged, preserving Stage 6 text bridge (`publishTimelineDoc/Playhead/Playing`), text inspector events (`lyree:text-clip-update`, `lyree:lyric-line-update`) and Pulse snapshot/apply/lock/lane features. `CHANGELOG.md` kept the Stage 8 section; no Rust files touched by this branch (Stage 6 `write_text_file`/font commands intact).
- Stage 6 compatibility: fallback generated text clips store `words` relative to `clip.start` (Stage 6 adapter convention) and are covered by a `clipToLine` round-trip test; canonical linked clips carry `lyricLineId` and Stage 6 preview resolves their `textStyle` overrides. Existing styled clips (`textStyle`, `words`, `wordTimings`, unknown fields) are preserved by reference/equality and never overwritten; `docFromProjectState`/`loadDoc` keep Stage 6 clip fields.

## Integration prep (rebased onto Stage 5 lyrics/timing)
- Rebased Stage 8 commit onto `origin/feat/lyrics-timing` (`6a46403`, Stage 5 lyrics/timing + SRT tag-stripping fix), preserving both Stage 5 lyrics/timing and Pulse features.
- Conflicts resolved: `Timeline.tsx` (Stage 5 lyric effects + Pulse snapshot/apply effects; clip copies keep both `lyricLineId: undefined` and `locked: false`), `timeline/types.ts` (`LyricsDoc` + Pulse optional fields, `Clip.locked/words` alongside `Clip.lyricLineId`), `app.css` (full Stage 5 lyrics CSS + full Stage 8 Pulse CSS), `CHANGELOG.md` (Stage 4 + Stage 8 entries). Retired `TimingsDialog` left untouched.
- Generator lyric input now prefers canonical Stage 5 `TimelineDoc.lyrics` (lines/words in absolute seconds, word ids preserved), then `doc.lyricLines`, UI timings, and text clips.
- Generated text clips for canonical lines are linked via `lyricLineId`; existing text clips (linked or plain) keep their link and any unknown Stage 6 style fields (`textStyle`, etc.) untouched, and only canonical lines missing a clip/coverage get a new linked clip. Long line-only canonical timings still respect min/max shot length using the clamped fallback cut.

## What was done
- New pure Pulse module `src/features/pulse/`:
  - `types.ts` — shared pure types (`PulseCurve`, `GenerateSettings`, `LyricLine`, `PulseMedia`, `PulseCandidate`, `PulseSlot`, `PulsePlan`, action details).
  - `random.ts` — deterministic FNV-1a hash + mulberry32 PRNG, seed normalization, seed derivation, variant seeds.
  - `presets.ts` — Calm / Balanced / Hype presets (intensity, min/max shot length, biases) and `buildPulseCurve`: energy-frame curve in media timebase (fallback preset shape in timeline time), `samplePulse`.
  - `metadata.ts` — heuristic shot metadata (motion, brightness, color) from media name/kind/duration/scenes with explicit override support; deterministic scoring with energy targets, color/brightness diversity, favorite bonus, repeat/usage penalties.
  - `generator.ts` — candidate extraction for scene mode (`media.scenes`) and beat-slicing mode; cut planner driven by Pulse curve/sections/onsets/lyrics with min/max shot length, line-boundary preference and hard no-mid-word cuts; deterministic shot assignment; plan application to a normal `TimelineDoc`; locks, variants, fill gaps, regenerate selection, toggle lock, single `applyPulseAction` entrypoint.
  - `bridge.ts` — tiny timeline snapshot store + `lyree:pulse-apply` command event so Generate UI never duplicates timeline state.
  - Tests: `random.test.ts`, `presets.test.ts`, `metadata.test.ts`, `generator.test.ts` (includes canonical Stage 5 lyrics adapter, Stage 6 relative `clip.words` + `clipToLine` round-trip, styled clip preservation).
- Timeline integration (additive):
  - Optional fields in `timeline/types.ts`: `Clip.locked`, `Clip.words`, `TimelineDoc.pulse`, `TimelineDoc.generate`, `TimelineDoc.lyricLines`.
  - Clip locks respected by drag/trim/blade/split/delete/duplicate and context menu (`Lock clip` / `Unlock clip`).
  - Pulse automation lane between ruler and tracks (curve, preset/intensity label, playhead marker) derived from `doc.pulse`.
  - Listener for `lyree:pulse-apply` applies any generator action as one `commit()` (one undo step), persisted through the existing timeline doc autosave.
  - Snapshot publish effect feeds Generate panel.
- Generate panel (`src/features/generate/GeneratePanel.tsx`):
  - Seed input, copy, new seed; Calm/Balanced/Hype presets; intensity slider; target section selector (from analysis); mode selector (auto/scenes/beat-slice); min/max shot inputs.
  - Generate draft, Reroll (new seed + apply), Fill gaps, Regenerate selection (needs selected video clip), variants contact sheet (4 seeds side by side, click to select, apply selected variant), per-clip lock list/toggles.
  - Loads media pool, favorites, banned and Stage 5 timings (`state.timings.lines`) defensively from project state; refreshes on project/media/timings changes and before each action; falls back to timeline visual clips if pool state is missing.
- Small shared hook: MediaPanel dispatches `lyree:media-changed` after persisting media/lists (Stage 5 retired `TimingsDialog`, so no change there).
- CSS: Pulse panel and automation lane styles using existing tokens.
- Changelog entry updated.

## What was not done
- Clean-VM / Tauri WebView manual QA with real imported media and audio analysis (browser mock QA only, see below).
- Deep manual editing, export (out of scope).
- Stage 6 text style fields are preserved on existing clips (and canonical linked clips inherit their `textStyle` in the Stage 6 preview), but Pulse does not author styles or choose Stage 6 presets for newly generated clips; Stage 7 Whisper is not in this branch (canonical `doc.lyrics` from Stage 5 and defensive legacy timings/text clips are supported).
- True visual metadata (motion/brightness/color from decoded frames) — currently heuristic from media fields; the metadata model and override map are ready for plugging real analysis.

## How to run / test
- `npm.cmd install`
- `npm.cmd run lint` / `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- App: add an analyzed audio clip to the timeline, import video/photo media, open Generate → pick preset/seed/target → Generate draft. Lock a clip and Reroll — locked clip stays, structure around it is regenerated. Select a video clip → Regenerate selection. Variants strip previews four seeds; Apply variant applies the chosen one. Undo reverts any generator action in one step.

## Demo
- Screenshots: `docs/qa/stage-8-pulse.png` (Balanced draft + Pulse lane + text clips), `docs/qa/stage-8-pulse-hype.png` (Hype + locked clip + variants).
- Video: pending.
- Exported file: n/a (export is Stage 10).
- Benchmarks: pending; generator is O(slots × candidates), pure synchronous and memoized/deferred in UI.

## Acceptance criteria
- [x] Same seed + same inputs = same result — `generator.test.ts` deterministic plan, clips, pulse, generate state.
- [x] No gaps; cuts on grid/onsets — contiguous clip coverage tests across presets; internal cuts verified on grid/onsets/sections/lyric boundaries.
- [x] Shot diversity and motion matching visible — adjacent-asset avoidance, diversity penalties, Hype vs Calm motion matching test, variants contact sheet in UI.
- [x] Regenerate is one undo step — all actions go through Timeline `commit()`; browser QA verified Ctrl+Z after Reroll restored previous seed/doc; toggles/apply/fill/selection each single commit.
- [x] Result is fully editable — generated output is normal `Clip[]` on normal Text/Video tracks with deterministic IDs, saved via existing timeline doc; audio preserved; clips drag/trim/blade/split/delete; lock flags respected.

## Tests
- `cargo fmt --check`: not run — Rust untouched.
- `cargo clippy -- -D warnings`: not run — Rust untouched.
- `cargo test`: not run — Rust untouched.
- `npm.cmd run lint`: passed
- `npm.cmd run typecheck`: passed
- `npm.cmd run test`: passed — 13 files, 163 tests (Pulse: random 5, presets 5, metadata 6, generator 26 = 42; Stage 3 timeline 7, time 9 = 16; Stage 5 lyrics model/parse/export 5+14+17 = 36; Stage 6 text adapter/layout/presets/timing 17+11+15+26 = 69).
- `node scripts/check-licenses.mjs`: passed — all 40 license/security policy checks (Stage 6 `package.json` deps included).
- `npm.cmd run build`: passed (vite production build).
- Manual QA: browser QA against Vite dev server with mocked Tauri project state at 1440×900 after rebasing onto Stage 6 / `origin/main`: Stage 6 text preview canvas and text inspector rendered, 4 variant cells rendered, canonical `doc.lyrics` (6 lines) used instead of legacy timings, Generate applied 13 video + 6 linked text clips (l1..l5 created with `lyricLineId`, pre-existing styled l6 clip preserved with `textStyle: "neon"`, `words`, `wordTimings` and extra field intact) with 0 gaps, pulse lane (64 points) visible, Reroll changed seed and undo restored previous seed, lock preserved across Reroll with 0 gaps, Regenerate selection enabled with selected video clip, Hype variant applied (29 clips incl. preserved lock); no horizontal overflow; no console/page errors. Tauri clean build/WebView QA still pending.

## Performance
- UI: variants use `useDeferredValue`; generation is pure and synchronous on the timeline doc.
- Preview: unchanged.
- Analysis: unchanged (curve uses existing energy frames, downsampled to ≤300 points).
- Export: n/a.
- Memory: curve ≤300 points; generated clips normal doc size; metadata heuristics computed per candidate on the fly.

## Known issues / risks
- Pulse curve/locks/generate settings increase the timeline doc size slightly; backwards-compatible optional fields only (no schema bump, old docs load unchanged).
- Scene slices shorter than a slot may start at the scene start and extend into following source footage (source-offset clamp) to avoid source overflow; beat-slice mode sizes slices to fit shot lengths instead.
- Section targeting clips text lines that cross the range boundary to the range edges.
- In browser/dev without Tauri project state there is no media pool, so Generate is disabled (expected).
- Legacy `state.timings.lines` are only a defensive fallback; Stage 5 migrates them into `TimelineDoc.lyrics` on load, which the generator prefers. `TimelineDoc.lyricLines` remains an optional defensive field.
- Pulse preserves existing text clips and only fills canonical lines missing a linked clip/coverage in the target range; it does not delete or restyle existing text clips.
- Stage 6 `clip.words` is relative to `clip.start`; Pulse writes relative timings for fallback generated clips, while its defensive reader still accepts legacy absolute timings. Newly generated clips use the active Stage 6 studio style rather than a per-clip `textStyle`.

## Decisions needed
- Whether Pulse should regenerate/replace linked text clips when the target section changes, or keep the current "preserve existing, fill missing canonical lines" behavior.
- Whether scene/beat-slice metadata should later come from real decoded frames (metadata override map is ready).

## Next stage
- Wait for Stage 8 review/approval; do not start Stage 9.
