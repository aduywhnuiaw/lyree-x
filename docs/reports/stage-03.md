# Stage 3 — Timeline core

Status: checkpoint ready for review; post-review fixes applied
Branch: `feat/timeline-core`
PR: [#12](https://github.com/aduywhnuiaw/lyree-x/pull/12) (draft)
Date: 2026-12-10

> Review and fixes: [`docs/reports/review-2026-12-10.md`](review-2026-12-10.md). It lists the fixed data-safety and editing bugs and the remaining open issues. Stage 4 is not started; PR #12 remains draft.

## What was done

- **Real timeline document**: tracks, clips, markers and settings (`bpm`, `beatsPerBar`, `fps`, `snap`, `zoom`, `loop`, `follow`) in `src/features/timeline/types.ts`.
- **Persistence**: timeline patches merge with media in autosave through `src/lib/projectStore.ts`, a serialized read-modify-write queue. New/Open/Save flush pending patches first.
- **Ruler**: bars with time labels, beat grid, zoom 8–240 px/s, horizontal scroll, Ctrl+wheel zoom, Shift+wheel pan.
- **Grid and snapping**: Bar, 1/2, 1/4, 1/8, 1/16, 1/32, Triplet, Frame, Off. Snaps to the grid, clip edges, playhead and markers; Alt bypasses snap live.
- **Editing**: select, Shift multi-select, marquee, Ctrl+A, move, trim both edges, blade, split at playhead (`S`), delete, duplicate (`Ctrl+D`), 100-step undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`), Escape clears.
- **Tracks**: Mute, Solo, Lock, visibility; locked tracks reject drag/trim/blade. Overlapping clips show a striped transition placeholder.
- **Markers**: add at playhead (toolbar flag or `M`), click to jump, double-click to delete, snap target.
- **Transport**: play/pause, frame step, to start, loop, follow playhead, marker-aware audio playback with the system audio element.
- **Clips**: video filmstrip, image thumbnail, audio waveform, names, edge trim handles, selection outline.
- **Media integration**: `+` button or double-click on a media row adds a clip at the playhead. Timeline state survives navigation and reload.
- **Asset scope**: imported media paths are allowed in the asset protocol on import/load/relink, so audio and future video previews can read files outside app data.
- **Dev stress fixture**: `?timelineStress=100` renders 100 clips without persisting them.

## Acceptance run

- **100 clips**: stress fixture, 100 clips, measured **128.7 fps** with playback running.
- **No drift after save/load**: clip start `5` before reload and `5` after reload.
- **100 undo steps**: 100 track-mute edits, then 100 undos; undo button became disabled; clip count stayed 100.
- **Alt-free move**: video clip `0 → 2 s` with Alt; without Alt the clip end snapped to the grid.
- **Trim**: `5 s → 4.0625 s` duration via right handle.
- **Blade**: 1 → 2 clips; undo → 1; redo → 2.
- **Delete/duplicate**: 2 → 1 after delete; duplicate → 2, copy selected.
- **Marquee**: 3 clips selected in one drag.
- **Lock**: video start unchanged while the track was locked.
- **Mute**: audio mute toggled and reported active.
- **Zoom**: content width `2880 → 2400 px`.
- **Audio sync**: `audio.currentTime 1.2473` vs clock `1.248` → **0.0007 s drift**.
- **Markers**: marker at 5 s; clip moved to `5.0` exact; double-click removed the marker.
- **Baseline restored**: 2 demo text clips and all 11 media assets.

## Tests

- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — 9 tests pass.
- `npm.cmd run build` — pass.
- `cargo fmt --all` — pass.
- `cargo clippy --workspace --all-targets -- -D warnings` — pass.
- `cargo test --workspace` — 19 tests pass.
- WebView2: no console errors; timeline reload restores exact clip times.
- `scripts/test-timeline.mjs`, `scripts/test-timeline-undo.mjs`.

## Demo

- `docs/qa/stage-3-timeline.png` — text, video filmstrips, image clip, audio waveform, markers, playhead, selected clip.
- `docs/qa/stage-3-stress.png` — 100-clip stress fixture.

## Known issues

- The preview area is still the Stage 1 static composition; it does not render timeline clips yet. Audio playback is timeline-accurate.
- One audio clip plays at a time; crossfades and multiple audio layers come with transitions/effects stages.
- BPM is editable manually in the toolbar pill (40–300); Stage 4 adds automatic analysis, tap tempo and offset.
- Marker labels are auto-numbered; renaming and dragging markers are not implemented. Right-click and the header list manage existing markers.
- Media-pool dragging is a pointer-driven ghost/drop (Tauri reserves native HTML5 drag), and double-click also adds at the playhead.
- Native Save As/Open dialogs are manual; autosave reload and project JSON are verified.
- The 100-clip stress fixture uses lightweight clips; a 100-clip real-media image stress run remains a later performance task.

## Decisions needed

- Approve Stage 3 and close the timeline-core gate.
- After approval, start Stage 4 — audio analysis and beat grid.
