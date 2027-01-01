# Stage 09 — Manual editing depth

Status: ready for review (rebased onto `origin/main` with Stage 5 lyrics, Stage 6 text studio and Stage 8 Pulse)
Branch: `feat/manual-depth`
PR: —
Date: 2027-01-02

## What was done

- **Stage 5 lyrics integration**:
  - rebased onto `origin/feat/lyrics-timing`; kept the Stage 5 LyricsPanel/bridge hooks, `TimelineDoc.lyrics`, linked text clips (`lyricLineId`), lyric-aware drag/trim round-ms syncing, copy/split unlinking, snap-to-onset and lyrics commit/undo;
  - `normalizeTimelineDoc` now normalizes `lyrics` together with `effects`, `inPoint/outPoint`, `loopRegion`, track heights and clip fields;
  - added `unlinkClipLink` adapter and wired it into paste/duplicate/split-tail so copied clips drop `lyricLineId`/`words`/`textStyle` while keeping every Stage 9 field; other operations preserve unknown linked-clip payload fields via spreads;
  - ripple trim, ripple delete, move, quantize, align, fit-to-section and transition overlap moves now keep linked lyric lines in sync (shift/rescale through the Stage 5 lyrics model, ms-rounded);
  - line/section loop from the lyrics bridge takes priority while active; the document in/out loop region applies when no lyric loop is active and Loop is on; both verified together.
- **Stage 6 text studio integration**:
  - rebased onto `origin/main` (`b838ddd`); kept TextPreview, TextInspector, text bridge publishing (`publishTimelineDoc/Playhead/Playing`), `lyree:text-clip-update` / `lyree:lyric-line-update` handlers and Stage 6 clip fields (`words`, `wordTimings`, `textStyle`);
  - `unlinkClipLink` now strips only lyric bindings (`lyricLineId`, `words`) and keeps Stage 6 `textStyle` and `wordTimings` on copies/split tails; normalization and JSON round-trip preserve all text fields alongside Stage 9 fields;
  - timeline row height is responsive `clamp(300px, calc(100dvh - 540px), 360px)` (360 px at 1440×900, 300 px at the 800 px minimum) so the Stage 6 preview + open lyrics panel + all four Stage 9 lanes fit without clipping.
- **Stage 8 Pulse integration**:
  - rebased onto `origin/main` (`25343d7`); kept Pulse snapshot publishing/apply listener, `pulseOverlay`, pulse automation row/label, GeneratePanel/panel lock actions, and per-clip `locked` semantics;
  - normalization round-trips `pulse`, `generate`, `lyricLines` and `Clip.locked` together with Stage 5/6/9 fields;
  - Stage 9 operations treat `clip.locked` as non-editable (effects, volume, groups, move, slip, delete, ripple delete, ripple trim, transitions that would move a locked neighbour, quantize, align, fit); locked downstream clips stay put during ripple operations; paste/duplicate produce unlocked copies;
  - aligned `.tl-pulse-row` / `.tl-pulse-label` geometry with the FX lane and track lanes (margin-collapse fix); when the Pulse lane is visible the timeline row grows to 400 px at 1440×900 (preview/lyrics panel adjust via `:has`), so Pulse + FX + 4 tracks fit without clipping; at 1280×800 the timeline scrolls vertically inside its panel.
- **Pure editing core** in `src/features/timeline/operations.ts` with 49 unit tests in `operations.test.ts`:
  - normalization for old projects and all new fields (`normalizeTimelineDoc`, `normalizeClip`, `normalizeClipEffects`, `normalizeTransition`, `normalizeOverlayEffect`);
  - selection/groups (`expandSelectionWithGroups`, `groupClips`, `ungroupClips`, `moveClips`, `regroupClips`, `deleteClips`);
  - slip (`slipClips`), ripple delete (`rippleDelete`), ripple trim (`rippleTrimClip`), speed-aware source limits/offsets and `splitClipAt`;
  - transitions (`nextClipOnTrack`, `maxTransitionOverlap`, `updateClipTransition`, `removeClipTransition`, `overlapRegions`);
  - clip effects/volume (`setClipEffects`, `resetClipEffects`, `setClipVolume`, `clipHasEffectAdjustments`, `clipSpeed`);
  - markers/in-out/loop (`addMarkerAt`, `removeMarkerById`, `renameMarker`, `setInPoint`, `setOutPoint`, `clearInOutPoints`, `inOutRange`, `setLoopRegion`, `validLoopRegion`, `setLoopRegionFromContext`);
  - overlay effects (`addOverlayEffect`, `toggleOverlayKind`, `setOverlayEffect`, `removeOverlayEffect`, `activeOverlaysAt`, `defaultOverlayRange`, `layoutOverlayEffects`, `analysisSectionsInTimeline`);
  - align/quantize/fit (`quantizeClips`, `alignClips`, `fitToSection`), track height (`setTrackHeight`).
- **Data model** (`types.ts`), additive and optional so old projects load:
  - `Clip.effects` (transform `x/y/scale/rotation`, `opacity`, `blendMode`, `color` brightness/contrast/saturation/tint, `speed`, `reverse`), `Clip.volume`, `Clip.groupId`, `Clip.transition` (type, duration, overlap);
  - `TimelineDoc.effects`, `inPoint`, `outPoint`, `loopRegion`;
  - `Track.height`, `Track.role` (`music`/`sfx`); default tracks now include the SFX lane;
  - legacy clocks load with defaults (`normalizeTimelineDoc`), image clips drop `sourceDuration`, old transitions without `overlap` fall back to `duration`.
- **Timeline UI** (`Timeline.tsx`, `ClipInspector.tsx`, `app.css`):
  - slip and ripple-trim tools (toolbar + `Y`/`U`); `Shift` on a trim handle also ripple-trims; Ctrl-free ripple delete via context menu, Edit menu and `Shift+Delete`;
  - groups (`Ctrl+G` / `Ctrl+Shift+G`, Edit menu, clip context menu, inspector selection note); group members select, move and ripple together; pasted/duplicated groups get fresh ids;
  - transition editor in the clip inspector (type, duration, overlap, remove) and transition blocks on the timeline replacing the plain `×` overlap placeholder when a transition is stored; clicking the block selects its clip and opens the inspector;
  - clip inspector opened by double-click, clip context menu `Clip properties…`, or Edit → show clip inspector: transform, opacity, blend mode, speed, reverse, brightness/contrast/saturation/tint, audio volume, transition; live sliders are one undo step;
  - clip badges (`2x`, `REV`, `62%`, `BLEND`, `CC`, `FX`) and grouped/transition markers;
  - FX lane with timed effect blocks (`grain`, `light-leak`, `vhs`, `glitch`), four header toggles, per-block click to enable/disable and double-click to delete; overlapping blocks are stacked into rows;
  - SFX lane (`role: "sfx"` audio track) accepts media-pool drags and paste; per-clip volume saved in the clip model;
  - track height drag handle on every track header (36–160 px, double-click resets to 56), persisted; timeline body scrolls vertically when tracks are taller than the panel;
  - in/out points (`I`/`O`, `Shift+I`/`Shift+O`), loop region (`R` from in/out or selection, `Shift+R` clears), ruler/timeline markers, loop playback wraps inside the region when Loop is on;
  - Edit menu with ripple delete, group/ungroup, quantize, align left/right/playhead, fit to section, in/out, loop region and shortcuts; `Q` quantize, `F` fit to section, `Home`/`End`;
  - keyboard shortcuts dialog (`?`, Edit menu) documenting all shortcuts within the timeline;
  - toolbar layout compacted and timeline row raised from 300 to 360 px so all four tracks, the FX lane and the toolbar fit at 1440×900.
- **Stress fixture**: `stressDoc(200)` now spans Text/Video/Audio/SFX with groups, source durations and FX blocks; unit benchmark in `operations.test.ts` runs normalize, ripple delete, quantize, align, slip, 50 effect edits, track height, FX toggle, transition and JSON normalize over 200 clips.
- **Assets**: `docs/qa/stage-9-edit.png`, `docs/qa/stage-9-inspector.png`, `docs/qa/stage-9-shortcuts.png`.

## What was not done

- Preview/export rendering does not yet consume transform/opacity/blend/color/speed/reverse/overlay blocks/transitions (Stage 6/10 integration; data and helpers are ready).
- SFX lane clips are stored and edited, but playback still uses the single main audio element; multi-lane mix/volume is left for the export/audio pass. HTML audio volume is clamped to 1 while the model stores 0..2.
- Reverse is stored and shown but not played back by the audio element.
- Fit to section scales clip timing proportionally; it does not retime media speed.
- Markers already had add/jump/delete UI; `renameMarker` exists in operations but no inline rename control was added.
- Group operations cover selection, move, delete, ripple delete, copy/paste and duplicate; trim and transition edits still apply to the single clip.

## How to run / test

- `npm.cmd run lint`
- `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- Browser QA: Vite dev server with `?timelineStress=60` / `?timelineStress=200` (54 Stage 9 Playwright checks + 22 Stage 5/9 lyric integration checks + 9 Stage 6/9 text integration checks + 8 Stage 8/9 Pulse/lock/layout checks against headless Edge; see Tests).
- No Rust files changed in Stage 9; cargo checks were not re-run after rebasing onto the Stage 5 baseline.

## Demo

- Screenshots: `docs/qa/stage-9-edit.png` (FX lane rows, transition, in/out, loop region, marker, SFX lane), `docs/qa/stage-9-inspector.png` (transition editor), `docs/qa/stage-9-shortcuts.png`.
- Video: —
- Exported file: —
- Benchmarks: 200 clips stress fixture — select-all 163.9 ms, undo 59.4 ms, idle 172 fps in headless Edge at 1440×900.

## Acceptance criteria

- [x] No regressions in earlier stages — existing grid tests pass; 58 Vitest tests total; browser flow covers select/move/undo, markers, loop, FX, inspector.
- [x] 200 clips at target performance — stress fixture renders 200 clips; 163.9 ms select-all, 59.4 ms undo, 172 fps idle; operation benchmark passes.
- [x] Undo covers all new actions — every new action uses `commit` or drag/live `finishDrag`; browser QA undoes opacity, transform, transition, slip, ripple trim, ripple delete, track height, marker, quantize and FX toggle.
- [x] Project save/load preserves new fields — JSON round-trip test preserves effects/transform/color/speed/reverse/volume/group/transition/track height/effects/in/out/loop/markers; old Stage 3 docs normalize with defaults; autosave persists the normalized timeline.

## Tests

- `cargo fmt --check`: not run (no Rust changes)
- `cargo clippy -- -D warnings`: not run (no Rust changes)
- `cargo test`: not run (no Rust changes)
- `npm.cmd run lint`: pass
- `npm.cmd run typecheck`: pass
- `npm.cmd run test`: pass — 14 files, 212 tests (49 timeline operations + 51 Stage 5 + 70 Stage 6 + 42 Stage 8 Pulse tests)
- `npm.cmd run build`: pass
- `node scripts/check-licenses.mjs`: pass — 40/40 license/security policy checks
- Manual QA: 54/54 Stage 9 Playwright checks on headless Edge at 1440×900 against `?timelineStress=60` and `?timelineStress=200`, plus 22/22 Stage 5/9 integration checks (lyrics panel add-line/linked clip, word quick entry, linked drag, ripple trim syncing lyric line, split/paste unlinking, line loop and region loop coexistence), 9/9 Stage 6/9 checks (text preview canvas, inspector text edit → timeline clip, undo, lyric inspector edit → linked clip, undo) and 8/8 Stage 8/9 checks (Lock clip/Unlock clip context menu, locked clip cannot drag, Pulse apply renders the automation lane and label; layout verified at 1440×900 and 1280×800), zero console errors (ignoring a pre-existing missing `favicon.ico` 404 in the Vite dev server).

## Performance

- UI: 200 clips — select-all render 163.9 ms, undo 59.4 ms, 172 fps idle (headless Edge).
- Preview: static Stage 1 preview; not changed.
- Analysis: unchanged.
- Export: not in scope.
- Memory: not measured separately; document operations are copy-on-write maps over 200 clips.

## Known issues / risks

- Timeline body is vertically scrollable for tall tracks; the horizontal scrollbar sits at the bottom of the scroll area.
- Changing `Clip.effects.speed` changes trim limits immediately; existing clips keep their current duration.
- FX blocks disabled by kind toggle keep their timing and can be re-enabled individually or by the header toggle.
- Inspector overlays the right part of the timeline while open (292 px); the timeline remains scrollable behind it.

## Integration notes for Stage 6/10

- Composition: `Clip.effects.transform` uses normalized frame offsets (`x`, `y` in -1..1), uniform `scale` 0.1..4, `rotation` degrees -180..180; `opacity` 0..1; `blendMode` one of `normal/multiply/screen/overlay/soft-light/lighten/darken/add`; `color` channels -100..100 (tint negative green, positive magenta); `speed` 0.25..4; `reverse` boolean.
- Audio: `Clip.volume` 0..2; `clipSpeed(clip)` gives playback rate; `clipSourceSpan`/`maxClipDuration` account for speed.
- Transitions: stored on the outgoing clip (`Clip.transition {type, duration, overlap}`); `overlapRegions(trackClips)` yields effective regions and clamped duration; overlap belongs to the pair on the same track.
- Overlays: `TimelineDoc.effects` blocks `{id, kind, start, duration, intensity, enabled}` with kinds `grain`, `light-leak`, `vhs`, `glitch`; `activeOverlaysAt(doc, time)` gives active blocks; `layoutOverlayEffects` is UI-only row layout.
- Sections: `analysisSectionsInTimeline(doc)` maps `analysis.sections` from media time to timeline time through `analysisClipId`.
- Loop: `TimelineDoc.loopRegion` + `settings.loop`; `validLoopRegion(doc)` returns the clamped range or null; in/out points are `doc.inPoint` / `doc.outPoint`.
- Tracks: default tracks are Text, Video, Audio (`role: "music"`), SFX (`role: "sfx"`); `trackHeight(track)` and `trackOffsets(tracks)` centralize lane geometry; `FX_LANE_HEIGHT` is a fixed 40 px lane above tracks.

## Decisions needed

- Approve Stage 9 editing depth and its integration points for Stage 6/10.
- Confirm the timeline row height increase (300 → 360 px) is acceptable.

## Next stage

- Stage 10 — Export (out of scope here), consuming the new effects/transition/overlay model.
