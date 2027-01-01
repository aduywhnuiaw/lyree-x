# Lyree X — status

Last updated: 2027-01-02

## Current

- Stage: **5 — Lyrics import and timing editor** (running in parallel with Stage 6, 7, 8 and packaging workstreams)
- State: **Stage 4 complete** — DSP, decode, cache, tempo UI, grid, sections, energy curve, metronome; benchmarks green (3-min track 4.7 s, BPM ±0.1). User waived the approval gate and requested autonomous parallel development.
- Branch: `feat/audio-analysis` (merging to `main`); parallel worktrees for `feat/lyrics-timing`, `feat/text-presets`, `feat/whisper`, `feat/pulse-generator`, `chore/release-packaging`.
- PR: [#13](https://github.com/aduywhnuiaw/lyree-x/pull/13) (Stage 4)
- Stage 3: approved and merged in PR #12 (`8924819`)
- Reports: `docs/reports/stage-04.md`, `docs/qa/stage-4-analysis.md`
- Checkpoint: restored cleanly from GitHub after the 2026-12-21 workspace corruption into `D:\.worspase_opencode\Lyree X recovered`.
- Next step: integrate parallel Stage 5–8 branches in order, merge PRs, keep checks green.
- Stage 10 Export: worktree `feat/export` rebased onto `origin/main` (incl. Stage 7 Whisper); compositor with Stage 6 text renderer, WebCodecs+mediabunny, FFmpeg NVENC fallback, Stage 9 clip effects, queue/cancel, ffprobe validation, SRT/LRC, overlay, export dialog — ready for review; see `docs/reports/stage-10.md`.
- Stage 7 integration: `feat/whisper` is rebased onto `origin/main` `690ad98` (Stage 5/6/8/9 + security baseline); the Whisper dialog is opened from `LyricsPanel` and applies to canonical `timeline.lyrics` through the lyrics bridge (one undo step, linked clips sync, restore snapshot); see `docs/reports/stage-07.md` and `docs/WHISPER.md`.

## Approved decisions

- [x] Product scope and core pillars (Pulse, Sync, Playlist).
- [x] Stack: Tauri 2 + React/TS + Rust core.
- [x] Video: WebCodecs + mediabunny; FFmpeg sidecar; Whisper local.
- [x] One installer with WebView2 offline, FFmpeg, model and fonts bundled.
- [x] Public repository; professional branch workflow.
- [x] In-app signed updates; only published stable releases after user approval.
- [x] Russian UI.
- [x] Aspects at project creation: 16:9, 9:16, 4:3, 3:4, 1:1.
- [x] Timings: canonical JSON + flexible CSV import.
- [x] Design: studio + color in content.
- [x] Stage-gated execution with reports and demos.

## Open items

- [ ] License: AGPL-3.0 vs MIT/Apache-2.0.
- [ ] GitHub owner/repo: personal account or org.
- [ ] Authenticode certificate: now or later.
- [ ] Whisper model: `small` vs `large-v3-turbo` q5.
- [ ] Sample JSON/CSV timing file.
- [ ] Demo project assets.

## Stage history

| Stage | Name | State | PR | Approved |
|---|---|---|---|---|
| 0 | Foundation, spike and delivery skeleton | approved, merged | #1 | yes |
| 1 | Design system and app shell | approved, merged | #10 | yes |
| 2 | Project core and media import | approved, merged | #11 | yes |
| 3 | Timeline core | approved, merged | #12 | yes |
| 4 | Audio analysis and beat grid | complete, merging | #13 | delegated/auto |
| 5 | Lyrics import and timing editor | in progress (parallel) | — | — |
| 6 | Text renderer and presets | in progress (parallel) | — | — |
| 7 | Whisper transcription | in progress (integrated onto main Stage 5/6/8/9, ready for review) | — | — |
| 8 | Pulse auto-assembly | in progress (parallel) | — | — |
| 9 | Manual editing depth | not started | — | — |
| 10 | Export | in progress (worktree `feat/export`) | draft | — |
| 11 | Production installer | not started | — | — |
| 12 | In-app updates and release gating | not started | — | — |
| 13 | Polish, performance and release candidate | not started | — | — |

## How the agent updates this file

At every stage transition:

1. Change `Current` to the stage and state.
2. Fill branch and PR.
3. Add/update the row in `Stage history`.
4. Record blockers and decisions.
5. Link the stage report from the repo (`docs/reports/stage-NN.md`).
6. Do not mark a stage approved without explicit user approval.
