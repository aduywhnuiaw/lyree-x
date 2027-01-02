# Wave 2 — Transition ripple fix (INT-1)

Status: ready for review
Branch: `fix/transition-ripple`
Date: 2027-01-02

## Bug

After a Pulse-generated contiguous video sequence (13 clips over 0–30 s), adding a Crossfade transition with overlap to clip 1 moved clip 2 earlier by the overlap but left clips 3–13 at their old starts, opening a gap on the Video lane. Only the immediate neighbor moved, and the gap persisted in the saved project after reload.

## Fix

- `src/features/timeline/operations.ts`:
  - `updateClipTransition` now plans the neighbor move through `planTransitionRipple`:
    - the immediate next clip moves to create the requested overlap (unchanged behavior);
    - following unlocked clips on the same track move by the same delta while they were contiguous with (or overlapping) the previous clip's old end, within a 1 ms tolerance; the chain stops at any larger gap, preserving intentional gaps;
    - a locked clip in the chain is not moved and blocks all clips after it; forward movement (reducing or removing overlap) is clamped to the room before the first stationary clip so clips are never pushed into unintentional overlap;
    - target starts are clamped at 0 and the stored `transition.overlap` reflects the effective geometry after clamping; overlap 0 still removes the transition and places the neighbor at a butt cut while rippling downstream back;
    - every moved clip shifts its linked lyric line through the existing `shiftLyricForClip` helper (ms-rounded), consistent with ripple trim/delete/move helpers.
  - No new document fields; the transition still lives on the outgoing clip and normalizes/round-trips as before.
- `src/features/timeline/Timeline.tsx` / `ClipInspector.tsx`: no handler change needed — transition commits and live overlap previews already go through `updateClipTransition` and the existing `commit` / `beginLiveEdit`–`endLiveEdit` path, so a transition edit remains one undo step.
- `src-tauri/src/lib.rs`: `app_info.stage` updated from `"2 — media import"` to `"13 — release candidate"`, with a unit test covering it.
- `src/features/timeline/operations.test.ts`: added tests for increasing overlap ripple (all downstream clips, total end shrinks by overlap, no gaps, cross-track untouched, JSON/normalization round-trip), decreasing/removing overlap ripple back, locked downstream blocking and forward clamp, intentional gap preservation and 1 ms tolerance, gapped follower clamp, last-two-clips case, huge overlap/zero-start clamp, and linked lyric lines shifting with ripple (and back, plus reload).

## Tests / checks

- `npm.cmd run lint` — pass
- `npm.cmd run typecheck` — pass
- `npm.cmd run test` — pass
- `npm.cmd run build` — pass
- `node scripts/check-licenses.mjs` — pass
- `scripts\cargo-env.cmd fmt --all --check` — pass
- `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings` — pass
- `scripts\cargo-env.cmd test --workspace` — pass
- `scripts\cargo-env.cmd check -p lyree-x --all-targets` — pass

## Known limits / risks

- Only the same track is rippled; grouped clips on other tracks keep their existing behavior (transition edits apply to the selected clip/pair, like Stage 9).
- Very tight existing overlaps are treated as connected and ripple with the neighbor; gaps above 1 ms are treated as intentional and not closed.
- When a locked/gapped follower blocks reducing overlap, the stored overlap is clamped to the available room instead of forcing an overlap.
