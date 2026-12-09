# Stage 1 — Design system and app shell

Status: ready for review
Branch: `design/app-shell`
PR: [#10](https://github.com/aduywhnuiaw/lyree-x/pull/10)
Date: 2026-12-10

## What was done

- `MASTER.md` design system: colors, typography, spacing, radii, surfaces, motion and component rules.
- **Strict metallic graphite** direction: mid-contrast panels, steel bevels, 3 px radii, no acid/neon/glow.
- Bundled **IBM Plex Sans** (UI), **IBM Plex Mono** (timecodes) and **Unbounded** (wordmark); Cyrillic + Latin subsets only.
- Reworked the shell: top bar, rail, Generate panel, preview, inspector, timeline.
- Preview is now a 16:9 letterboxed stage with a dark metal frame, not a stretched panel.
- Removed the permanent lyrics/timing drawer under the player.
- Added a **Timings** button to the timeline toolbar, next to the BPM selector. It opens a Radix Dialog with:
  - line list and add-line;
  - word/start/end table;
  - nudge ±50 ms;
  - tap-sync arming and loop toggle;
  - start = playhead, snap to onset, nudge grid;
  - lead-in/tail line settings;
  - cancel/apply footer.
- Added FL Studio-like track headers with color strip, name and `M/S/L` controls.
- Removed the debug Spike button from the product shell; `?spike=auto` remains a QA hook.
- Added a BPM selector pill in the timeline toolbar; `Timings` sits next to it. Removed the dev-only `Stage 1 · metallic graphite` status text; the status now shows `4/4 · 30 fps`.
- Added a 1440×900 screenshot and enforced a 1440 px minimum window width: the context panel and inspector never collapse or disappear. The 1280 layout was removed.
- Installed only UI dependencies: `@radix-ui/react-dialog`, font packages; `playwright-core` is dev-only for screenshots.

## What was not done

- Resizable panels / `react-resizable-panels` — deliberately deferred to the timeline/editor stage.
- Browser tree in the left context panel — the current Generate panel is enough for this shell pass.
- Real project data: the timing modal uses local demo state; project model lands in Stage 2/5.
- Tap-sync is visual state only; audio tap timing lands with the timing engine.
- Timeline editing is still a visual shell; Stage 3 owns the engine.
- Tailwind was not introduced; the token contract is CSS variables in `MASTER.md`. This keeps the Stage 1 bundle lean and avoids a second styling system.

## How to run

```powershell
npm.cmd install
npm.cmd run tauri dev
```

The release EXE from the Stage 0 installer does not contain this shell yet. Use Tauri dev for review.

## Demo

- `docs/qa/stage-1-shell.png` — 1440×900 minimum
- `docs/qa/stage-1-timings.png` — Timings dialog at 1440

## Acceptance criteria

- [x] `MASTER.md` with tokens and component rules.
- [x] IBM Plex Sans/Mono and Unbounded bundled locally.
- [x] Strict metallic graphite shell at 1440×900.
- [x] Context panel and inspector never hide; the window cannot be resized below 1440 px wide.
- [x] 16:9 preview letterboxing.
- [x] Permanent timing drawer removed.
- [x] Timings toolbar button opens a modal editor.
- [x] Radix Dialog with title/description/focus behavior.
- [x] FL-like track headers with `M/S/L`.
- [x] Typecheck, tests and production build green.
- [ ] User visual approval.

## Tests

- `npm.cmd run typecheck` — pass
- `npm.cmd run test` — 9 tests pass (added `parseTimecode`)
- `npm.cmd run build` — pass
- `npm audit` — 0 vulnerabilities
- Playwright/Edge screenshot at 1440 — pass
- Cargo checks are unchanged from Stage 0; CI will re-run them.

## Known issues

- The timing modal is a functional visual prototype, not wired to a project model.
- The inspector overflows vertically at 900 px height; it scrolls, which is acceptable for now.
- The minimum width is 1440 px; on smaller displays the native window is clamped. A compact layout is not supported in Stage 1.
- Font bundle includes Cyrillic + Latin only; Greek/Vietnamese are intentionally excluded.
- A first-pass visual comparison with Golos Text is still possible if IBM Plex feels too technical.

## Decisions needed

- Approve the metallic graphite direction.
- Approve IBM Plex Sans/Mono + Unbounded as the UI type system.
- Approve the Timings button + modal as the permanent timing workflow.

## Next stage

Stage 2 — Project core and media import, only after visual approval of this stage.
