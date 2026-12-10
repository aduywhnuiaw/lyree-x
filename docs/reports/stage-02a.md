# Stage 2A — Custom chassis and media import

Status: checkpoint ready for review
Branch: `feat/media-import`
PR: [#11](https://github.com/aduywhnuiaw/lyree-x/pull/11) (draft)
Date: 2026-12-10

## What was done

- **Custom metallic window chrome**:
  - native Windows decorations disabled;
  - draggable titlebar region;
  - functional minimize, maximize/restore and close buttons via the Tauri window API;
  - minimum width 1440 px preserved;
  - one integrated topbar, not a second titlebar.
- **FL-style menu strip**: `FILE / EDIT / ADD / PATTERNS / VIEW / OPTIONS / TOOLS / HELP` as compact placeholder buttons, 28 px hit areas.
- **Selection bug fixed**: global `user-select: none`; text selection only in `input`, `textarea`, `select` and `contenteditable`.
- **Custom titlebar** is one integrated bar: draggable region, project chip, FL-style menu and window controls; no native Windows frame.
- **Native folder import** via Tauri dialog plugin.
- **Media probe**: ffprobe metadata for video/audio/image — duration, resolution, fps.
- **Thumbnails**: 320 px JPEG thumbnails for video/image assets in the app cache.
- **Media pool** in the left panel: import, list, thumbnails, duration/resolution/fps, favorites and ban toggles (local UI state).
- **Autosave/load**: media library is persisted to `projects/autosave.json`; after reload the 4 test assets are restored.
- QA hooks: `?mediaSample=<folder>` imports a folder without the native dialog in dev; `scripts/test-media-import.mjs` and `scripts/test-media-autosave.mjs`.

## What is not done yet (Stage 2B)

- 720p CFR proxy generation and proxy cache.
- Filmstrip thumbnails and waveform peaks.
- Long-video scene detection.
- Missing-file relink.
- Project open/save dialogs (autosave only now).
- VFR warning and background import queue.
- Drag-and-drop import.
- Media pool filters/search/tags beyond favorites/ban.

## Demo

- `docs/qa/stage-2-shell.png` — custom chrome + menu.
- `docs/qa/stage-2-media.png` — imported sample pool with 4 assets.
- `docs/qa/stage-2-timings.png` — current shell with Timings dialog.

## Tests

- `npm.cmd run typecheck` — pass
- `npm.cmd run test` — 9 tests pass
- `npm.cmd run build` — pass
- `npm audit` — 0 vulnerabilities
- `cargo fmt --all --check` — pass
- `cargo clippy --workspace --all-targets -- -D warnings` — pass
- `cargo test --workspace` — 18 tests pass
- Media import: 4 sample assets imported; metadata and thumbnails present.
- Autosave reload: 4 assets restored after page reload.
- Window maximize toggle: verified through WebView2 CDP.
- Text selection guard: computed `user-select: none` on chrome; inputs/textareas remain selectable.

## Known issues

- The imported sample paths are in a temp folder; they are only a development demo.
- Favorites/ban are not persisted yet.
- Import is synchronous; large folders need the background queue in 2B.
- The menu items are placeholders by design.
- Text selection is intentionally disabled everywhere except fields; copying labels is not supported yet.
- Windows titlebar controls are custom; dragging/resizing on all DPI scales still needs a clean-machine check.

## Decisions needed

- Approve the Stage 2A chassis and media import direction.
- Continue with Stage 2B (proxies, waveform, scenes, relink, open/save) on the same branch.
