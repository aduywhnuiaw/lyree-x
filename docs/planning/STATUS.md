# Lyree X — status

Last updated: 2027-01-02 (nightly run + wave 2–3 polish)

## Current

- Stage: **13 — Polish, performance and release candidate** (core complete on `main`)
- State: **Stages 4–13 merged; wave 2–3 polish merged** (hidden-by-default lyrics panel #34, bundle split #35, integrated QA #36, export/Whisper depth #37, transition ripple fix #38, packaging/OFL/updater views #39, audit backlog #40, woff2-only fonts #41). The user waived the per-stage approval gate for the 2027-01-02 autonomous run. Full details in `docs/reports/stage-13.md`, `docs/reports/wave2-*.md`, `docs/reports/wave3-fonts.md`; README reflects the current state.
- Branch: `main` (protected; stage work merged via PRs from worktrees)
- Latest merged PRs: #13 Stage 4, #20 security baseline, #21 Stage 5, #24 Stage 6, #28 Stage 7, #22 Stage 8, #23 Stage 9, #25 Stage 10, #32 Stage 11–12, #27 Stage 5 QA + layout fixes, #26 UI/UX audit, #29 CI speedup (CodeQL on main pushes/schedule), #30 audio precision, #31 accessibility polish, #34 lyrics panel toggle, #35 bundle split, #36 integrated QA, #37 export/Whisper depth, #38 transition ripple fix, #39 packaging/OFL/updater views, #40 wave2 audit backlog, #41 woff2-only fonts.
- Reports: `docs/reports/stage-04.md` … `stage-13.md`, `wave2-bundle.md`, `wave2-export.md`, `wave2-packaging.md`, `wave2-transition-fix.md`, `wave3-fonts.md`, `audio-analysis-improvements.md`, `docs/qa/audit-main.md`, `docs/qa/polish-a11y.md`, `docs/qa/wave2-audit.md`, `docs/qa/integrated-nightly.md`, `docs/qa/stage-4-analysis.md`, `docs/qa/stage-5-lyrics.md`; index in `docs/QA_INDEX.md`.
- Checkpoint: recovered cleanly from GitHub after the 2026-12-21 workspace corruption into `D:\.worspase_opencode\Lyree X recovered`; fresh backup archive/bundle on Desktop `LyreeX-final-20270102.*`.
- Next step: configure release secrets + clean-VM QA (see `docs/UPDATE.md`, `docs/qa/install-clean-vm.md`), then publish with explicit user approval.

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
- [x] Autonomous parallel subagent development with coordinator integration (2027-01-02 nightly run; approval gate waived by user).
- [x] Project license: AGPL-3.0-or-later (`LICENSE`, `package.json`, `Cargo.toml`); planning docs updated.

## Stage history

| Stage | Name | State | PR | Approved |
|---|---|---|---|---|
| 0 | Foundation, spike and delivery skeleton | approved, merged | #1 | yes |
| 1 | Design system and app shell | approved, merged | #10 | yes |
| 2 | Project core and media import | approved, merged | #11 | yes |
| 3 | Timeline core | approved, merged | #12 | yes |
| 4 | Audio analysis and beat grid | merged | #13 | autonomous |
| 5 | Lyrics import and timing editor | merged (+ QA/layout fix) | #21, #27 | autonomous |
| 6 | Text renderer and presets | merged | #24 | autonomous |
| 7 | Whisper transcription | merged | #28 | autonomous |
| 8 | Pulse auto-assembly | merged | #22 | autonomous |
| 9 | Manual editing depth | merged | #23 | autonomous |
| 10 | Export | merged | #25 | autonomous |
| 11 | Production installer | config + release pipeline merged (signing/VM QA pending) | #32 | autonomous |
| 12 | In-app updates and release gating | updater integration merged (key + VM QA pending) | #32 | autonomous |
| 13 | Polish, performance and release candidate | nightly pass + wave 2–3 polish merged; clean-VM/signing/dist follow-ups open | #26, #29, #30, #31, #34–#41 | autonomous |

## Open items / external blockers

- [ ] Release signing: `TAURI_SIGNING_PRIVATE_KEY`, password, `TAURI_UPDATER_PUBKEY` (never commit private key).
- [ ] Bundle assets inputs: `LYREE_FFMPEG_LGPL_URL`/SHA256 (LGPL-only build, no GPL x264/x265), `LYREE_WHISPER_MODEL_URL`/SHA256.
- [ ] Authenticode certificate (optional) + timestamp.
- [ ] Clean Windows 10/11 VM QA per `docs/qa/install-clean-vm.md`.
- [ ] Confirm Whisper model license text before bundling (`small` vs `large-v3-turbo-q5`). Installer model dir alignment is done: `resource_dir()/models` (`%LOCALAPPDATA%\Lyree X\models`) + app local data + legacy/env fallbacks in `src-tauri/src/lib.rs`, docs updated (`docs/WHISPER.md`, `docs/RELEASE.md`).
- [ ] Remaining non-blocking polish backlog: dead CSS/raw-hex/radii consolidation, timeline dead strip / resizable height, zoom transition perf spikes, media rows not keyboard-focusable, full externalized RU dictionary (see `docs/qa/wave2-audit.md`).
- [ ] Whisper Vulkan feature + larger models (`small`, `large-v3-turbo-q5`) unmeasured; real-WebView2 integrated re-run of the WebCodecs export path after final merges still recommended (integrated #36 smoke used NVENC/FFmpeg path).
- [ ] `.lyrx` path passed on the command line is not opened yet (installer registers the association only).
- [ ] GitHub settings: 2FA, secret scanning + push protection, protected tags, branch protection strict check already enabled.

## How the agent updates this file

At every stage transition:

1. Change `Current` to the stage and state.
2. Fill branch and PR.
3. Add/update the row in `Stage history`.
4. Record blockers and decisions.
5. Link the stage report from the repo (`docs/reports/stage-NN.md`).
6. Do not mark a stage approved without explicit user approval (waived only for the 2027-01-02 autonomous run).
