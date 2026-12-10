# Lyree X — status

Last updated: 2026-12-11

## Current

- Stage: **4 — Audio analysis and beat grid**
- State: **implementation in progress on `feat/audio-analysis`** — Rust DSP + decode + Tauri command/cache, tempo UI, beat grid, sections, energy curve, metronome; checks green, manual QA pending.
- Branch: `feat/audio-analysis`
- PR: [#13](https://github.com/aduywhnuiaw/lyree-x/pull/13) (draft)
- Stage 3: approved and merged in PR #12 (`8924819`)
- Reports: `docs/reports/stage-03.md`, `docs/reports/review-2026-12-10.md`
- Checkpoint: Stage 4 WIP commit on `feat/audio-analysis`; backup archive on Desktop.
- Next step: manual QA on Windows, stage report, wait for approval.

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
| 4 | Audio analysis and beat grid | in progress | draft | — |
| 5 | Lyrics import and timing editor | not started | — | — |
| 6 | Text renderer and presets | not started | — | — |
| 7 | Whisper transcription | not started | — | — |
| 8 | Pulse auto-assembly | not started | — | — |
| 9 | Manual editing depth | not started | — | — |
| 10 | Export | not started | — | — |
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
