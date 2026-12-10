# Lyree X — stage-by-stage execution plan

Status: approved structure, execution not started
Last updated: 2026-12-10

## How stages work

Each stage is a separate branch, a separate PR, a separate demo and a separate user gate.

```
Stage N start
  → update STATUS.md
  → branch from main
  → implement only stage scope
  → run checks
  → write docs/reports/stage-NN.md
  → show demo
  → user reviews
  → corrections / fixes / re-test / re-report
  → explicit user approval
  → merge PR
  → update STATUS.md
  → Stage N+1 start
```

Hard rules:

- No next-stage work inside the current stage.
- No merge before the user approves the stage, even if CI is green.
- No silent architecture changes.
- No "done" without evidence.
- If a stage grows too large, split it into `Na`/`Nb` with separate gates.
- If a blocker appears, stop and present options.

## Stage overview

| Stage | Name | Size | Main deliverable |
|---|---|---|---|
| 0 | Foundation, spike and delivery skeleton | XL | Proven stack, repo, CI, installer/update skeleton |
| 1 | Design system and app shell | L | Approved UI shell with tokens and components |
| 2 | Project core and media import | L | Real project, media pool, proxies, thumbnails |
| 3 | Timeline core | L | Editable FL-like timeline with snap and undo |
| 4 | Audio analysis and beat grid | M | BPM, beats, sections, energy |
| 5 | Lyrics import and timing editor | M | JSON/CSV, quick entry, table, tap sync |
| 6 | Text renderer and presets | L | Beautiful lyric text and animations in preview |
| 7 | Whisper transcription | M | Local word timings and alignment |
| 8 | Pulse auto-assembly | L | Dynamics-aware draft with seeds and locks |
| 9 | Manual editing depth | L | Transitions, effects, ripple, groups, markers |
| 10 | Export | L | WYSIWYG MP4 export with audio |
| 11 | Production installer | M | One EXE, clean VM, no extra installs |
| 12 | In-app updates and release gating | M | Signed updates only after approval |
| 13 | Polish, performance and release candidate | L | v1.0 RC, QA, docs, release |

---

## Stage 0 — Foundation, spike and delivery skeleton

**Goal:** prove the architecture and the delivery pipeline before building features.

**Branch:** `spike/foundation`

**Scope:**
- Public repository, license placeholder, README, CONTRIBUTING, SECURITY, issue/PR templates.
- Branch protection for `main`.
- CI: Rust fmt/clippy/test; frontend lint/typecheck/test/build.
- Tauri 2 + React 19 + TS + Vite + Rust workspace scaffold.
- Spike: WebCodecs decode/encode, codec strings per resolution, 3-layer preview, FFmpeg sidecar, 1080p30.
- Spike: 5-second export with audio, `ffprobe` verification.
- Delta/update spike: placeholder app, NSIS installer, draft release, `latest.json`, update from 0.0.1 to 0.0.2 on a clean VM.
- Design skeleton: `MASTER.md`, fonts, color tokens, static app shell.
- Prepare clean Windows 10/11 VM snapshots.

**Out of scope:** real media features, timeline logic, lyrics, generator.

**Deliverables:**
- `docs/SPIKE.md` with measurements and decision: WebCodecs primary or FFmpeg fallback.
- `docs/qa/update-skeleton.md` with draft/publish evidence.
- Screenshot or video of the static shell.
- Green CI, protected `main`.

**Demo:** 60–90 second recording: decode, encode, 5-second export, install, update from 0.0.1 to 0.0.2.

**Acceptance criteria:**
- [ ] 1080p30 H.264 decode and encode work on the target machine.
- [ ] 5-second export has audio and correct duration.
- [ ] 3 video layers + text preview above 30 fps.
- [ ] Installer works on a clean VM without dev tools.
- [ ] Draft release is invisible; published release is visible; update installs.
- [ ] UI shell matches the approved direction.
- [ ] CI green; `main` protected.

**Risk:** if WebCodecs fails, switch to FFmpeg-native export and re-approve the architecture. If the delivery skeleton fails, stop and fix before any feature work.

**Gate:** user approves stack, spike results and delivery pipeline.

---

## Stage 1 — Design system and app shell

**Goal:** build the full visual shell with no real media logic, starting with the visual polish requested after Stage 0: **strict metallic graphite**, FL Studio spatial logic without toolbar clutter, mid-contrast and readable — not acid, not flat gray. The full glassy/skeuomorphic look is not the goal; a dense, confident studio instrument is.

**Structural change in this stage:** remove the permanent lyrics/timing drawer under the preview. Add a **Timings** toolbar button that opens a modal workspace with line list, word/start/end table, tap sync, nudge, snap and JSON/CSV import. The preview gets the reclaimed height; the timeline remains the main workspace.

**Branch:** `design/app-shell`

**Scope:**
- `MASTER.md` tokens: color, type, spacing, radii, shadows, motion.
- Tailwind theme / CSS variables; fonts; icons.
- Base components with five states: button, input, select, slider, tabs, tooltip, modal, toast, context menu.
- Layout: top bar, rail, context panel, preview, inspector, timeline; resizable.
- Static timeline skeleton: ruler, grid, lanes, clips, playhead.
- Static preview with a lyric line and beat grid.
- First-run demo state.
- Responsive at the 1440 px minimum and wider; context panel/inspector never hide; focus rings; reduced motion.
- Russian strings externalized.

**Out of scope:** real import, playback, analysis, editing logic.

**Deliverables:** rendered screenshots/video; component page; no rogue colors.

**Demo:** desktop recording of the shell at the 1440 minimum and a wider frame, component states, reduced-motion toggle.

**Acceptance criteria:**
- [ ] Every color/spacing value comes from tokens.
- [ ] All interactive components have five states.
- [ ] 1440×900 has no clipped content; context panel and inspector never hide.
- [ ] The window cannot be resized below 1440 px wide.
- [ ] Focus visible; contrast checked.
- [ ] Reduced motion works.
- [ ] User approves the visual language.

**Gate:** visual approval. No feature work until the look is approved.

---

## Stage 2 — Project core and media import

**Goal:** a real project with real media.

**Branch:** `feat/media-import`

**Execution split:**
- **2A (checkpoint):** custom window chrome, FL-style menu, media folder import, ffprobe, thumbnails, media pool, library autosave/load, selection guard.
- **2B (checkpoint):** proxies, filmstrip, waveform peaks, VFR detection, project open/save.
- **2C (checkpoint ready):** scene detection, relink, background import queue, VFR warning badge, drag/drop, 22-asset / 30-minute acceptance.

**Scope:**
- Project JSON model, save/load, autosave, recovery, schema version.
- Import files/folders; ffprobe metadata; VFR warning.
- Proxy generation 720p CFR; thumbnails; filmstrip; waveform peaks.
- Media pool: grid/list, hover scrub, duration, resolution, tags, favorites/ban.
- Basic long-video scene detection.
- Cache structure; relink missing files.
- Local media protocol with Range.

**Out of scope:** timeline editing, BPM, lyrics.

**Demo:** import 20+ files and one long video; scrub; save; reopen; relink a moved file.

**Acceptance criteria:**
- [x] Import does not freeze the UI.
- [x] Proxies and thumbnails generated correctly.
- [x] Project reopens with exact media references.
- [x] Missing files show a clear relink path.
- [x] 20+ files and a 30-minute video handled.

**Gate:** media workflow approved.

---

## Stage 3 — Timeline core

**Goal:** FL-like editing basics.

**Branch:** `feat/timeline-core`

**Scope:**
- Zoom/pan, ruler in bars:beats:ticks and time.
- Grid sizes: bar, 1/2, 1/4, 1/8, 1/16, 1/32, triplets, frames, off.
- Move/trim with snap; Alt disables snap live.
- Snapping to beats, clip edges, playhead, markers.
- Blade, split at playhead, delete, duplicate, marquee, multi-select.
- Lanes with mute/solo/lock/visibility; overlap as transition placeholder.
- Undo/redo, autosave, follow playhead.
- Transport: play/pause, frame step, loop.
- Filmstrip and waveform in clips.

**Out of scope:** advanced transitions, effects, lyrics.

**Demo:** edit a test timeline: snap, Alt-free move, blade, duplicate, undo, save/reopen.

**Acceptance criteria:**
- [x] 100 clips at 60 fps UI.
- [x] No time drift after save/load.
- [x] 100 undo steps.
- [x] Alt-free move and trim work.
- [x] Playhead audio sync.

**Gate:** timeline core approved.

---

## Stage 4 — Audio analysis and beat grid

**Goal:** BPM, beats, sections, energy.

**Branch:** `feat/audio-analysis`

**Scope:**
- Rust decode/analysis: BPM, beat grid, downbeats, sections, energy bands, onsets, confidence.
- Manual BPM, tap tempo, half/double, offset, time signature.
- Beat grid and section colors on timeline and audio lane.
- Energy curve; metronome/click.
- Analysis cache.

**Out of scope:** Pulse generator.

**Demo:** analyze three tracks (electronic, slow, live); show grid and energy; correct BPM manually.

**Acceptance criteria:**
- [ ] BPM within ±1 BPM on test tracks, or clear confidence warning.
- [ ] Grid aligned after offset adjustment.
- [ ] 3-minute track analyzed in under 30 seconds on target machine.
- [ ] UI stays responsive.

**Gate:** analysis quality approved.

---

## Stage 5 — Lyrics import and timing editor

**Goal:** the complete timing workflow without Whisper.

**Branch:** `feat/lyrics-timing`

**Scope:**
- Canonical JSON/CSV model; auto-detect and mapping preview; apply.
- Lyrics panel under preview: line list, quick entry (`word`, `start`, `end`), playhead buttons, nudge, snap to onset, split/merge, shift all.
- Tap sync in line and word modes; loop section.
- Table view with keyboard navigation.
- Text clips on timeline linked to lyric lines; moving shifts timing; stretch words.
- Overlap validation; export LRC/SRT/JSON/CSV.

**Out of scope:** Whisper, text rendering.

**Demo:** import a sample file, fix timings, tap-sync, see text clips update.

**Acceptance criteria:**
- [ ] Millisecond precision preserved.
- [ ] 500 words edit smoothly.
- [ ] No data loss on save/load.
- [ ] Undo works for timing edits.
- [ ] User sample file parsed correctly; if none, canonical schema works.

**Gate:** timing workflow approved.

---

## Stage 6 — Text renderer and presets

**Goal:** beautiful lyric text in the preview.

**Branch:** `feat/text-presets`

**Scope:**
- Canvas2D renderer: font, weight, size, color, gradient, stroke, shadow, glow, position, alignment.
- Per-word style overrides; multiple lines on screen; lead-in/out.
- Animations: fade, slide, pop, typewriter, karaoke fill/wipe, bounce, glitch.
- Preset system: reference-inspired presets plus karaoke/clean/handwritten; save/import/export.
- Inspector Text tab; safe zones; auto-fit; line wrap.
- Font manager; custom font import.

**Out of scope:** Whisper, Pulse.

**Demo:** 10–15 second preview with one lyric line, 3 presets, word sync.

**Acceptance criteria:**
- [ ] Text crisp at 1080p.
- [ ] Word animations sync to word timings.
- [ ] 60 fps preview.
- [ ] Fonts render Cyrillic correctly.
- [ ] User approves the text look.

**Gate:** text visual approved.

---

## Stage 7 — Whisper transcription

**Goal:** one-click local timings.

**Branch:** `feat/whisper`

**Scope:**
- `whisper-rs` integration; model bundled; CPU/Vulkan; language selection.
- Progress, cancel, cache.
- Word timestamps; alignment to provided lyrics; confidence; fill missing words.
- UI: Extract timings, review, apply/merge.
- No network at runtime.

**Out of scope:** cloud APIs, vocal separation.

**Demo:** extract timings from a track; align with existing lyrics; show confidence and corrections.

**Acceptance criteria:**
- [ ] Fully offline.
- [ ] No crash on cancel.
- [ ] 3-minute track within agreed target.
- [ ] User can review and apply without data loss.
- [ ] Alignment handles mismatched text.

**Gate:** Whisper workflow approved.

---

## Stage 8 — Pulse auto-assembly

**Goal:** dynamics-aware draft with seeds.

**Branch:** `feat/pulse-generator`

**Scope:**
- Cut density from energy/sections/lyrics; min/max shot length; onsets.
- Lyric-aware cuts: prefer line boundaries; avoid mid-word.
- Shot metadata matching: motion, brightness, color; diversity; favorites/ban.
- Long video: scene mode and beat-slicing mode.
- Result as normal clips; seed; reroll structure; locks; regenerate selection; variants contact sheet; fill gaps.
- Pulse curve automation lane; Calm/Balanced/Hype presets.
- Generate UI panel.

**Out of scope:** deep manual editing, export.

**Demo:** three variants of a 30-second section; lock a clip; regenerate; edit result.

**Acceptance criteria:**
- [ ] Same seed + same inputs = same result.
- [ ] No gaps; cuts on grid/onsets.
- [ ] Shot diversity and motion matching visible.
- [ ] Regenerate is one undo step.
- [ ] Result is fully editable.

**Gate:** generator quality approved.

---

## Stage 9 — Manual editing depth

**Goal:** professional manual control.

**Branch:** `feat/manual-depth`

**Scope:**
- Slip, ripple delete, ripple trim, groups, markers, track height.
- Transition editor: overlap, type, duration.
- Per-clip transform, opacity, blend, speed, reverse, color basics.
- Effect/overlay lane: grain, light leak, VHS, glitch.
- Audio SFX lane.
- Markers, in/out, loop region.
- Keyboard shortcuts; align/quantize/fit to section.

**Out of scope:** export.

**Demo:** complex edit session: transitions, effects, ripple, groups, markers; before/after.

**Acceptance criteria:**
- [ ] No regressions in earlier stages.
- [ ] 200 clips at target performance.
- [ ] Undo covers all new actions.
- [ ] Project save/load preserves new fields.

**Gate:** editing depth approved.

---

## Stage 10 — Export

**Goal:** WYSIWYG export.

**Branch:** `feat/export`

**Scope:**
- Offscreen compositor at project resolution.
- WebCodecs H.264; `mediabunny`; audio mix via OfflineAudioContext; FFmpeg mux.
- Presets: 1080p 30/60; 4K/HEVC/ProRes as stretch or v1.1.
- Range export; background queue; progress; cancel; open folder.
- NVENC and FFmpeg fallback; clear errors.
- SRT/LRC export; transparent text overlay if feasible.
- `ffprobe` validation; A/V sync; frame accuracy.

**Out of scope:** installer/updater.

**Demo:** export a 30-second project; play the file; show `ffprobe`; compare preview/export stills.

**Acceptance criteria:**
- [ ] A/V sync within one frame.
- [ ] No dropped frames in normal export.
- [ ] Cancel works; partial files cleaned.
- [ ] Output plays in standard players.
- [ ] Preview/export visual match.

**Gate:** export approved; internal MVP ready.

---

## Stage 11 — Production installer

**Goal:** one EXE, clean VM, no extra installs.

**Branch:** `feat/installer`

**Scope:**
- Tauri NSIS, per-user, no admin.
- WebView2 offline bootstrapper.
- FFmpeg/ffprobe LGPL, fonts, Whisper model, `THIRD_PARTY_NOTICES`.
- Model installed to `%LOCALAPPDATA%\Lyree X\models`.
- `.lyrx` file association, icons, RU/EN, license page.
- VC++ runtime check; bundle redist or static CRT if needed.
- Clean Windows 10/11 VM tests, offline, no dev tools.

**Out of scope:** in-app updates.

**Demo:** install from scratch on a clean VM, create a project, export, uninstall.

**Acceptance criteria:**
- [ ] One EXE; no external downloads.
- [ ] No admin required.
- [ ] Works offline.
- [ ] Projects survive uninstall.
- [ ] Evidence in `docs/qa/install-*.md`.

**Gate:** installer approved.

---

## Stage 12 — In-app updates and release gating

**Goal:** signed, user-consented updates only after approval.

**Branch:** `feat/updater`

**Scope:**
- Tauri updater keypair; public key in app; private key in GitHub Secrets.
- Full and update installers; update package excludes model.
- `latest.json`, signatures, checksums.
- CI creates draft release; publish is manual.
- App checks on launch, every 6 hours, and manually.
- UI: update available, notes, size, Later/Update, progress, signature verify, silent install, restart.
- Defer during export/render.
- Tests: draft invisible; published visible; v1→v2; model/projects preserved; bad signature rejected.
- Rollback docs.

**Out of scope:** beta channel.

**Demo:** install v1, build v2 draft (no notification), publish v2, update in-app, verify preserved data.

**Acceptance criteria:**
- [ ] No manual installer download for updates.
- [ ] Only published stable releases are visible.
- [ ] Signature verified.
- [ ] Failure keeps v1 working.
- [ ] Model and projects preserved.

**Gate:** update pipeline approved.

---

## Stage 13 — Polish, performance and release candidate

**Goal:** v1.0 RC.

**Branch:** `release/v1.0`

**Scope:**
- Performance and memory profiling; fix hotspots.
- All approved aspects: 16:9, 9:16, 4:3, 3:4, 1:1.
- 4K/HEVC/ProRes decision: ship if stable, otherwise v1.1.
- Onboarding, demo project, empty states, error states.
- Crash recovery, logs, diagnostics.
- Accessibility: focus, contrast, reduced motion.
- Security and license audit; notices; license file.
- Docs: user guide, update guide, QA matrix.
- RC installer; release notes; known issues.
- Bug fixing until P0/P1 zero.

**Out of scope:** multi-aspect simultaneous export, beta channel, cloud, Demucs.

**Demo:** RC installer, demo video, release notes, known issues.

**Acceptance criteria:**
- [ ] P0/P1 bugs zero.
- [ ] Clean VM install/update/export pass.
- [ ] Performance budgets met.
- [ ] Docs complete.
- [ ] User approves the public release.

**Gate:** v1.0 public release.

---

## Stage report template

The agent writes this to `docs/reports/stage-NN.md` in the repo and links it in `STATUS.md`.

```md
# Stage NN — <name>

Status: in progress / ready for review / approved
Branch:
PR:
Date:

## What was done
- ...

## What was not done
- ...

## How to run / test
- ...

## Demo
- Screenshots:
- Video:
- Exported file:
- Benchmarks:

## Acceptance criteria
- [ ] ...

## Tests
- `cargo fmt --check`:
- `cargo clippy -- -D warnings`:
- `cargo test`:
- `npm.cmd run lint`:
- `npm.cmd run typecheck`:
- `npm.cmd run test`:
- `npm.cmd run build`:
- Manual QA:

## Performance
- UI:
- Preview:
- Analysis:
- Export:
- Memory:

## Known issues / risks
- ...

## Decisions needed
- ...

## Next stage
- ...
```

## Stop conditions

The agent must stop and ask the user if:

- An architecture change is needed.
- A stage scope cannot be completed without touching the next stage.
- A dependency/license is unclear.
- WebCodecs or FFmpeg path fails.
- Installer/update behavior on a clean VM is not proven.
- A P0/P1 bug cannot be fixed within the stage.
- The user's approval is missing.
