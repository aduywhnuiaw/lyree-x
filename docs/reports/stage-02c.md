# Stage 2C — Background import, scenes, relink and VFR

Status: checkpoint ready for review
Branch: `feat/media-import`
PR: [#11](https://github.com/aduywhnuiaw/lyree-x/pull/11) (draft)
Date: 2026-12-10

## What was done

- **Background import queue**
  - `import_media` is now async and runs on `spawn_blocking`; the UI thread is never blocked.
  - Rust emits `media-import-progress` with `scanning` / `processing` / `done`, `current`, `total` and the asset name.
  - Media panel shows a progress bar, `N/M` counter and the current file.
  - UI stays interactive: during the 22-file import the rail switched Generate ↔ Media without waiting.
- **Drag & drop**
  - Native Tauri `getCurrentWebview().onDragDropEvent` listener; `enter/over` switches to Media and shows a dashed drop overlay, `drop` feeds paths into the same import pipeline.
  - Folders and individual files are accepted.
- **Scene detection**
  - `lyree_media::detect_scenes` uses `ffmpeg` `select='gt(scene,0.3)',showinfo` and parses `pts_time`.
  - Async Tauri command; per-asset Scissors action; `N cuts` badge and scene markers on the thumbnail.
  - Scene bounds are persisted in the media item (`scenes: number[]`).
- **Missing media and relink**
  - `missing_media` checks every autosave path on load.
  - Missing assets get a danger border, `MISSING` badge and a relink button.
  - `relink_media` re-probes the replacement, regenerates thumbnail/proxy/filmstrip/waveform and returns a new item.
- **VFR warning**
  - Amber `VFR` badge with a tooltip explaining that the preview uses a CFR 30 fps proxy.
- **Media panel lifetime**
  - Media and Generate panels stay mounted; `context-view` hides the inactive one with `display: none`.
  - Media keeps its drop listener and state across navigation.
- **QA tooling**
  - `scripts/test-stage-2c.mjs` covers import, progress, responsiveness, scenes, missing/relink command, VFR injection and restore.
  - `scripts/capture-stage-2c.mjs` produces the demo screenshots.

## Acceptance run

Test folder `%TEMP%\lyree-acceptance`: 22 files (16 short clips, scene-cut clip, test clip, vertical clip, title card, WAV, 30-minute video).

- Import: **22/22** assets in **116.66 s**, including the 30-minute proxy.
- Progress snapshots: `1/22 clip_01.mp4` … `13/22 clip_13.mp4`; UI responsive during the run.
- Long video: `30:00 · 640×360 · 2.00 fps`, proxy generated.
- Scenes: `scene_cuts.mp4` → **2 cuts**, 2 markers.
- Missing: `title_card.png` renamed away → `MISSING` badge, 1 relink button, `missing_media` returned the path.
- Relink command: returned `title_card.png.bak` with a new id.
- Restored file → 0 missing items.
- VFR injection: 1 amber badge.
- Baseline project restored afterwards: **11** original assets, no user media lost.

## Tests

- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — 9 tests pass.
- `npm.cmd run build` — pass.
- `cargo fmt --all` — pass.
- `cargo clippy --workspace --all-targets -- -D warnings` — pass.
- `cargo test --workspace` — 19 tests pass (new `parses_scene_times_from_showinfo`).
- WebView2: no console errors on load; `lyree:show-media` switches the rail to Media.
- 30-minute proxy + 22-file import completed; UI remained interactive.

## Demo

- `docs/qa/stage-2c-import.png` — progress `2/10` with current file and empty pool during the run.
- `docs/qa/stage-2c-media.png` — 22-asset pool with the 30-minute clip, `2 CUTS`, `VFR`, `MISSING` and relink.

## Known issues

- Native drag & drop is wired and type-checked, but the OS drag gesture itself is a manual pass; Playwright cannot drive the native drag source.
- Relink uses the native file dialog; the Rust command is verified, the dialog click path is manual.
- The pool updates in one batch when the import finishes; progress is per asset, with no cancel or resumable queue yet.
- Scene threshold is fixed at 0.3 and capped at 500 cuts; no sensitivity control yet.
- A 30-minute proxy takes about 100 s on this machine; no cancel button.
- `relink_media` produces a new id, so favorites keyed by the old id are not transferred (favorites are not persisted yet).

## Decisions needed

- Approve Stage 2C and close Stage 2.
- After approval, start Stage 3 — timeline core.
