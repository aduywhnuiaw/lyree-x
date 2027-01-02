# Lyree X — Wave 3 UX polish (audit backlog closure)

Date: 2027-01-02
Worktree: `D:\.worspase_opencode\_lyree_wt\wave3-ux`
Branch: `fix/ui-wave3` (based on `main` `f9d40ae`, after PR #34–#40)
Scope: remaining UX/audit backlog — keyboard-accessible media rows, menus
closing on Tab, timeline height/lane alignment, truthful preview
HUD/transport wired to the real timeline, zoom performance on 200 clips and safe
CSS token/radius consolidation. No push/merge, no changes outside this worktree.

Repeatable checks:

```powershell
$env:PATH="D:\.cargo\bin;C:\Users\Kirill\bin;$env:PATH"
npm.cmd install --no-audit --no-fund
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
npm.cmd run check:bundle
node scripts/check-licenses.mjs
$env:POLISH_AUDIT_PORT = "4218"
node scripts/polish-a11y-check.mjs
node scripts/wave3-zoom-probe.mjs
```

Updated evidence: `docs/qa/polish-a11y-results.json` (adds `checks.wave3`),
refreshed `docs/qa/polish-a11y-1440x900.png`, `polish-a11y-1440x800.png`,
`polish-a11y-1280x800.png`. Historical baselines (`audit-main.md`,
`audit-ui-results.json`, `polish-a11y.md`, `wave2-audit.md`,
`integrated-nightly.md`) are kept unchanged.

---

## What changed

### 1. Media library rows — keyboard accessibility

Files: `src/features/media/MediaPanel.tsx`, `src/features/media/mediaRowKeys.ts`
(+ `.test.ts`), `src/styles/app.css`.

- `.media-list` is a `role="list"` when populated; each row is
  `role="listitem"`, `tabIndex=0`, has a descriptive `aria-label` (name, meta,
  banned/missing status), `aria-current="true"` when selected and a title hint.
- Keyboard mapping (`mediaRowKeyAction`, unit-tested):
  - `Enter` → add to timeline (same as double-click);
  - `Space` → select the row (same as single click); visual `.media-item.selected`
    state + `aria-current`; the handler calls `preventDefault`/`stopPropagation`
    so Space never reaches the timeline global play/pause hotkey;
  - `ContextMenu` / `Shift+F10` → opens the existing row context menu anchored
    at the row, first enabled item focused, Escape restores focus to the row.
- Nested favorite button keeps its own keys (`event.target === currentTarget`
  guard); single click on the row selects, clicking the star does not select.
- Focus ring: `.media-item:focus-visible { outline: 2px solid var(--steel);
  outline-offset: -2px; }` (2 px solid, visible; probe verified).
- Tab order verified: row → its favorite button → next row.

### 2. Menus close on Tab (no focus trap)

Files: `src/lib/focusNavigation.ts` (+ tests), `src/App.tsx`,
`src/features/timeline/Timeline.tsx`, `src/features/media/MediaPanel.tsx`.

- New pure helpers `menuTabDirection`, `menuTabExitIndex` and DOM helper
  `menuTabExitTarget(menu, anchor, shiftKey, fallback)` in `focusNavigation.ts`:
  excludes the closing menu from the tabbable list, moves to the adjacent
  tabbable element after the trigger/opener (or keeps focus on the opener /
  fallback when there is no adjacent target — never wraps or traps).
- Applied to File, Project, timeline Edit menu, marker list menu, clip / lane /
  marker context menus and MediaPanel asset context menu. Arrow/Home/End/
  Enter/Escape handling is unchanged (existing wave2 probes still pass).
- Focus destinations observed by the probe:
  - File → `project-chip`; Project → topbar «Экспорт»;
  - Edit → zoom-out button; Marker list → FX «Зерно» toggle;
  - Clip/lane context → timeline section (`tabIndex=-1` opener/fallback);
  - Marker context → next marker button; Media context → row favorite button.
- `?` shortcuts dialog stays focus-trapped (`wave2.shortcuts.tabTrapAllInside`
  still `true`).

### 3. Timeline height / dead strip + lane alignment

Files: `src/styles/app.css`.

- `.app-shell` third grid row is now `auto` and `.timeline` has
  `max-height: clamp(290px, calc(100dvh - 510px), 390px)`; the old Pulse-specific
  `grid-template-rows` override was removed (the Pulse lyric-panel height rule is
  kept).
- At 1440×900 the timeline sizes to its lanes: no-pulse box height 340 px
  (was 350 px, 10 px dead strip below the labels/lanes), with Pulse 380 px
  (was 390 px, same 10 px strip). `emptyBelowLanes` is now **0** in both cases.
- At 1440×800 and 1280×800 (below the 800 height / 1280 width the app stays at
  the existing scroll behavior) the timeline is capped at 290 px and
  `.tl-body` scrolls vertically (no-pulse content 298 px, Pulse 338 px);
  labels and lanes scroll together.
- Track label / lane top alignment measured across FX, Pulse and all four
  tracks (Text, Video, Audio, SFX): `maxAlignDelta = 0` at 1440×900,
  1440×800 and 1280×800 with and without Pulse; no horizontal page overflow.
- The 10 px reclaimed height goes to the workspace (preview card grows from
  422 → 432 px stage at 1440×900).

### 4. Preview HUD / transport wired to real timeline

Files: `src/features/preview/PreviewTransport.tsx`,
`src/features/preview/previewHelpers.ts` (+ `previewTransport.test.ts`),
`src/features/text/bridge.ts`, `src/features/timeline/Timeline.tsx`,
`src/App.tsx`, `src/styles/app.css`.

- `PreviewHud` shows the real `TimelineDoc.settings.bpm` via
  `useTimelineBpm()` selector (`127.96 BPM` → after editing BPM to `140`,
  HUD shows `140 BPM`), with no shell re-renders.
- `TransportBar`:
  - play/pause button drives the real timeline `togglePlay` through
    `registerTimelineTransport` (bridge actions), reflects `useTimelinePlaying`
    (`aria-label`/`aria-pressed` sync with `.tl-play`);
  - «В начало» → `stopToStart` (pauses + seeks 0), «В конец» → `seekToEnd`
    (seeks to furthest clip end); volume/fullscreen remain disabled «Скоро»;
  - timecode, duration, scrub fill/thumb are updated via one rAF loop writing
    directly to DOM nodes from `getTimelineSnapshot()` (no 60 fps React
    re-renders); BPM/duration/fps subscribe through cached selectors that ignore
    zoom-only document churn;
  - scrub bar is an interactive `role="slider"` (`tabIndex=0`, `aria-valuemin=0`,
    `aria-valuemax=30`, live `aria-valuenow`/`aria-valuetext`, `aria-label="Позиция
    воспроизведения"`): click/drag seeks via `scrubTimeAt`, keyboard ←/→ steps
    one frame (Shift ×10), Home/End seek to start/end.
- Probe: initial `127.96 BPM / 00:00.000 / 00:30.000 / fill 0`, marker seek →
  `00:08.000 / fill 0.267`, End → `00:30.000 / fill 1`, Home → 0, ArrowRight →
  `00:00.033`, click middle → `00:15.000`, transport play → both play buttons
  «Пауза», playhead advances, pause → both «Играть»; skip-back → `00:00.000`,
  skip-forward → `00:30.000`. Zero console/CSP errors.
- Empty timeline duration is `00:00.000` (the old static `00:36.000` is gone);
  `TextPreview` demo footer fallback is unchanged.

### 5. Zoom performance on 200 clips

Files: `src/features/timeline/Timeline.tsx`, `src/styles/app.css`,
`src/features/text/bridge.ts`, `src/features/text/TextInspector.tsx`,
`src/features/lyrics/bridge.ts`, `src/features/generate/GeneratePanel.tsx`.

- `.tl-timeline.zooming .tl-clip { transition: none; animation: none; }` and
  `zoomBy` toggles the `zooming` class with a 220 ms reset timer (cleared on
  unmount), so 200 clips no longer start 45 ms `left`/`width` transitions on
  every wheel step.
- Clip geometry is applied imperatively in `zoomBy` (one `left`/`width` write
  per `.tl-clip` from its `data-start`/`data-duration` + `content.style.width`);
  `ClipView`'s memo comparator ignores zoom-only prop changes and re-renders
  with the latest zoom on any other change (verified by selecting a clip after
  zooming).
- Memoized per-track clip map, overlap regions, lane grid background, and the
  Pulse bridge document slice (ignores zoom/transport settings so GeneratePanel
  no longer regenerates 4 variant plans per zoom step); `TextInspector` uses
  `useTimelineTextDoc()` (clips/tracks/lyrics reference equality) and the lyrics
  bridge compares sections by value, so neither re-renders while zooming.
- Repeatable probe: `node scripts/wave3-zoom-probe.mjs` (200-clip fixture,
  1440×900, headless Edge software rendering, ~180 Hz rAF baseline, 10
  Ctrl+wheel zoom steps over ~1.8 s). Same-script before/after:

| Metric (200 clips, 10 zoom steps) | Before (baseline `f9d40ae`) | After | Audit baseline note |
|---|---|---|---|
| Avg frame | 7.50 ms | 6.11–6.15 ms | — |
| p95 frame | **22.2 ms** | **5.7–11.0 ms** | audit p95 16.7 ms |
| Max frame | 27.9 ms | 27.8–33.2 ms (1 frame > 25 ms) | audit max 27.9 ms |
| Frames > 16.7 ms | 25 | 4–7 | 1 frame > 25 ms |
| Frames > 25 ms | 3 | 1 | — |
| Zoom label / clips | 63 / 200 | 63 / 200 | — |

The committed `scripts/wave3-zoom-probe.mjs` fixture (4 explicit tracks incl.
SFX) gave the same shape: avg 6.21–6.33 ms, p95 5.7–11.1 ms, 9–11 frames >
16.7 ms, 1 frame > 25 ms (max 27.8–33.3 ms). The p95 target is met; one
residual software-rendered frame above 25 ms remains (see risks).

### 6. Safe CSS token / radius cleanup

File: `src/styles/app.css`.

- Added surface tokens (`--surface-lane/ruler/clip/control/menu/bar/transport/
  deep/well`, `--blade`, `--warning-vfr`) and radius tokens (`--radius-thin/
  control/card/pill`); replaced exact-value repeated raw hexes and radii outside
  `:root` only (no visual changes, no selector removals).
- Static scan outside `:root`: raw hex occurrences **191 → 104**, distinct
  **73 → 57**; raw radii `1px/2px/3px/4px/999px` now use tokens (remaining raw
  values: `0`, `0 0 4px 4px`, `5px`, `6px`, `50%`). Legacy Stage-1 dead CSS
  selectors were intentionally left untouched (risky removal, separate item).
- CSS bundle: 132.18 kB raw / 21.58 kB gzip (budget 160 / 30 kB) — up from
  128.07 kB raw / 21.55 kB gzip because of the new token definitions/var names.

---

## Verification run (final tree)

Commands (PowerShell, worktree root, PATH prefix as above):

- `npm.cmd run lint` — clean.
- `npm.cmd run typecheck` — clean.
- `npm.cmd run test` — **31 files / 398 tests passed** (was 383; added
  `focusNavigation` Tab helper tests, `mediaRowKeys.test.ts` 4 tests,
  `previewTransport.test.ts` 7 tests).
- `npm.cmd run build` — success; initial JS 546.18 kB raw / 165.10 kB gzip,
  CSS 132.18 kB raw / 21.58 kB gzip, 0 source maps.
- `npm.cmd run check:bundle` — **PASS**; initial JS budget 600/180 kB, CSS
  160/30 kB; all 9 heavy feature chunks lazy.
- `node scripts/check-licenses.mjs` — **89/89 checks passed**.
- `POLISH_AUDIT_PORT=4218 node scripts/polish-a11y-check.mjs` — exit 0; all
  existing checks still pass (`wave2.pass` all `true`, `lyricsToggle.ok=true`,
  `tabMoved=true` with 14 stops, dialogs trapped/focus restored) and new
  `checks.wave3.pass`:
  - `mediaRowsKeyboard: true`
  - `menusCloseOnTab: true` (8/8 menus)
  - `timelineLayout: true` (6/6 layout checks)
  - `previewTransport: true`
  - `zoomGeometry: true`
  - 0 console errors / page errors / CSP violations across all 26 contexts;
    0 source maps.
- `docs/qa/polish-a11y-results.json` and `docs/qa/polish-a11y-*.png`
  refreshed from this run.

## Remaining risks / backlog

- **Zoom max frame**: p95 dropped from 22.2 ms to 5.7–11 ms and >16.7 ms
  frames from 25 to 4–7, but one software-rendered frame still spikes to
  ~27.8–33.2 ms in headless Edge (no GPU rasterization). Not re-profiled in
  real Tauri WebView2/GPU after the change; if needed, the next step is
  virtualizing/isolating the ruler/lane overlays during zoom or testing on the
  real GPU path.
- **Media row selection is UI-only** (not persisted; `selectedId` resets on
  project reload). Single click/Space selects visually; Enter still adds to
  timeline; missing rows can still be added by double-click/Enter (matches
  existing mouse behavior) while the context-menu «Добавить на таймлайн» stays
  disabled for missing files.
- **Context menus on Tab** (clip/lane) fall back to focusing the timeline
  section (`tabIndex=-1`) because the right-clicked clip/lane is not itself
  tabbable; a subsequent Tab continues from the timeline. No trap.
- **Dead CSS / one-off colors**: legacy `.track-label*`/`.ruler`/`.clip*` etc.
  dead selectors from the Stage 1 shell remain (~320 lines, audit #16);
  one-off raw hexes (57 distinct, many single-use shades) and raw radii
  `5px/6px/50%` remain.
- **Preview placeholders**: volume/fullscreen transport buttons remain disabled
  «Скоро»; `TextPreview` demo-mode footer still uses its 36 s fallback on empty
  projects; HUD falls back to `128 BPM` only before the timeline publishes its
  document.
- **Not re-run**: Tauri clean-VM / `scripts/qa-integrated.mjs` functional QA
  (no Rust/Tauri changes; UI changes verified via headless Edge probe with
  production CSP + mocked IPC). The timeline auto-height/max-height change
  slightly increases workspace/preview height at 1440×900 and keeps the old
  vertical scroll behavior at 800/1280.
