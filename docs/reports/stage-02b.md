# Stage 2B — Proxies, waveform, filmstrip and project files

Status: checkpoint ready for review
Branch: `feat/media-import`
PR: [#11](https://github.com/aduywhnuiaw/lyree-x/pull/11) (draft)
Date: 2026-12-10

## What was done

- **720p CFR proxies** for imported video:
  - H.264, 30 fps, AAC audio, faststart;
  - stored in app cache `media/proxies/<id>.mp4`;
  - proxy paths returned to the media pool.
- **Filmstrip**: 3 frames per video at 15% / 50% / 85% of duration in `media/thumbs/<id>-*.jpg`.
- **Waveform peaks** for audio: 160 normalized peaks per track, rendered as a compact waveform in the media row.
- **VFR detection** from `r_frame_rate` vs `avg_frame_rate`; flag returned as `vfr`.
- **Project files**:
  - New project, Open, Save and Save As live in the topbar **FILE** menu, not in Media;
  - New project saves the current file-backed project first, then resets autosave to an empty media library and sets the chip to `Untitled project`;
  - Rust commands `save_project_to` and `load_project_from`;
  - autosave remains in `projects/autosave.json`.
- **FILE menu project list**: scans `app_local_data_dir/projects/*.lyrx`, shows project names with the modified date, newest first, and opens one on click.
- **Project switcher on the chip**: the chip is fixed at 180 px and never resizes with the project name; the label gets 88 px and, when it overflows, fades out with a 24 px mask toward `DRAFT` (no ellipsis dots). The full name is available in a tooltip. The dropdown is exactly the chip width, with project names only — no caption, dates or extra actions. Rows are divided by 1 px hairlines, and the panel attaches to the chip with no gap, shared border and background, and square inner corners, so it reads as the chip extending downward. Row labels start at the same x as the chip title and reuse its typography: 12.5 px, weight 500, IBM Plex Sans, 32 px rows. Opening fades and slides the panel 6 px; `prefers-reduced-motion` disables it. It no longer opens the FILE menu. FILE and the chip highlight independently.
- **Focus styling**: topbar menu buttons and the project chip have no focus outline, so no white or green halo after a click.
- **Menu strip polish**: the strip sits above the drag region, so hover works; pressed and open states both use the light highlight, with no dark press flash.
- Media cache constants: proxies, thumbs, autosave.

## Still to do before Stage 2 closes

- Scene detection for long videos and scene split UI.
- Missing-file relink flow.
- Background import/proxy queue with progress per asset.
- VFR warning badge in the UI and proxy fallback explanation.
- Drag-and-drop import.
- 20+ asset / long-video acceptance run.
- Full save/open QA with a clean project.

## Tests

- Typecheck, 9 frontend tests, production build — pass.
- Rust fmt/clippy/test — pass (18 tests) after the `as_chunks` fix.
- Sample import: 2 proxies generated, 6 filmstrip frames generated, audio waveform peaks returned.
- FILE menu (WebView2 CDP): opens its own menu; the chip stays inactive and its dropdown stays closed; no focus outline on FILE.
- Project chip (WebView2 CDP): opens its own dropdown; FILE stays inactive; chip and dropdown are both 180 px; labels start at the same x (400.078 px), same computed font `12.5px/500/-0.125px`; `project-menu-in` animation active; only project names are listed; `Midnight City` opens; all 11 autosaved media items kept; no outline on the chip.
- Fixed chip: default label `88/88` px with `mask-image: none`; a 46-character test project keeps the chip at 180 px, gets `is-faded`, and applies a 24 px `mask-image` gradient with `text-overflow: clip` (`88/283` px), while `DRAFT` and the chevron stay in place. Menu rows use the same fade.
- Fake projects for visual QA: `Неоновый драйв.lyrx`, `Midnight City.lyrx`, `Летний луп 2026.lyrx` in the app projects folder (copies of the current autosave, so opening one does not drop media).
- New project (WebView2 CDP): FILE → New project resets the chip to `Untitled project` and the autosave media count from 11 to 0; reopening the QA project restores all 11 items, so the reset does not touch saved project files.
- Native Save As / Open dialogs are implemented but not driven by Playwright; a manual pass is still pending.
- Autosave load verified.

## Demo

- `docs/qa/stage-2-file-menu.png` — FILE menu with New project / Open / Save / Save As and the project list.
- `docs/qa/stage-2-project-menu.png` — the chip's own project switcher, same width as the chip, with three project names.
- `docs/qa/stage-2-project-chip-fade.png` — fixed 180 px chip with a long project name fading toward `DRAFT`.

The committed `docs/qa/stage-2-media.png` intentionally contains only the four synthetic QA assets (test clip, vertical test, title card, loop audio). User media names are not committed. Automated QA no longer writes screenshots into the public repo.

## Known issues

- Import is synchronous; a large folder blocks the command until probes, proxies and filmstrips finish.
- Scene detection and relink are not wired yet.
- VFR is detected but not yet surfaced as a warning badge.
- New project clears an unsaved `Untitled project` media library without a confirmation dialog. File-backed projects are saved first; dirty tracking and a confirm come before the timeline/lyrics state is added.
- Native save/open dialogs are not covered by Playwright; Rust commands need a manual check.
