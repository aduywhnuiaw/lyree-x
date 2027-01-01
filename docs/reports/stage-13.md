# Stage 13 — Polish, performance and nightly autonomous run report

Status: nightly pass complete (autonomous, user-requested continuous run 2027-01-02 until 07:00)
Branch: `main` via stage PRs; final docs via `docs/nightly-report`
PRs: #13, #20, #21, #24, #28, #22, #23, #25, #32, #27, #26, #29, #30, #31, final docs PR
Date: 2027-01-02

## What was done (nightly run summary)

The workspace was restored from GitHub after a machine-level file corruption incident on 2026-12-21 (`D:\.worspase_opencode\Lyree X` was replaced/mixed with foreign files, `.git` and Rust/FFmpeg paths damaged). Clean clone at `D:\.worspase_opencode\Lyree X recovered`; Rust 1.101 + cmake/libclang + FFmpeg 6.1.1 restored; backups on Desktop (`LyreeX-recovered-20270102.zip` / `.bundle`, final `LyreeX-final-20270102.*`).

Parallel subagent "studio" (separate worktrees/branches, coordinator integration, sequential PRs with CI):

- **Stage 4 — Audio analysis & beat grid** (#13): Rust DSP BPM/beats/downbeats/onsets/energy/sections/confidence, FFmpeg decode, cached Tauri command, tempo UI (tap/÷2/×2/offset/time signature/metronome), section bands + energy curve on audio lane, offset-aware grid/snap. QA found/fixed tempo menu clipping (portal). Benchmarks: 90/110/128/140 BPM within ±0.2 BPM; 3-min track 4.7 s.
- **Security baseline** (#20): strict CSP + devCsp, explicit capabilities, deny.toml, cargo-deny/audit/npm-audit/gitleaks/CodeQL CI, licensing docs/scripts, notices.
- **Stage 5 — Lyrics import & timing editor** (#21): canonical JSON/CSV/LRC/SRT import with mapping preview, panel under preview, slide/word tools, tap sync, table keyboard nav, linked text clips, undo, export LRC/SRT/JSON/CSV. Real-Tauri QA 95/95; found/fixed 2 layout bugs (header overflow, 1-row word table) in #27 with 1280/1440/1920 checks.
- **Stage 6 — Text renderer & presets** (#24): Canvas2D vector renderer (fill/gradient/stroke/shadow/glow/position/rotation/auto-fit/wrap), animations (fade/slide/pop/typewriter/karaoke/bounce/glitch), per-word overrides, 8 presets + import/export, bundled OFL fonts + custom font import, Text inspector, rAF preview with canonical lyrics; 0.14–0.25 ms/frame, ~69 fps.
- **Stage 7 — Whisper transcription** (#28): real local whisper.cpp (`whisper-rs 0.16`), mock/vulkan features, lyric alignment (Needleman–Wunsch, word confidence, interpolation), cache, progress + cooperative cancel, Whisper dialog in LyricsPanel, canonical Stage 5 apply (merge/replace/restore, undo, linked clip sync). QA with tiny model: RU 10.9 s → 2.31 s, cache 1–2 ms; 3-min cancel clean; CLI 180.6 s in 8.79 s.
- **Stage 8 — Pulse auto-assembly** (#22): deterministic seeded generator, Calm/Balanced/Hype, energy-tied curve, scene & beat-slice modes, lyric-aware no-mid-word cuts, locks, reroll, variants, fill gaps, automation lane, Generate panel; canonical lyrics + styled clip preservation.
- **Stage 9 — Manual editing depth** (#23): operations module (slip, ripple delete/trim, groups, transitions, clip effects/volume, FX/SFX lanes, track heights, markers, in/out + loop region, quantize/align/fit), ClipInspector, Edit menu + shortcuts, 200-clip stress fixture; coexists with Stage 5 lyric loop and Stage 8 Pulse lane.
- **Stage 10 — Export** (#25): offscreen compositor + WebCodecs/mediabunny + FFmpeg NVENC fallback, Stage 6 text renderer integration (`prepareStage6TextRenderer`), Stage 9 effects (opacity/transform/blend/color/speed/reverse/volume; native notes for unsupported), presets 1080p30/60, 4K HEVC, ProRes, transparent overlay, queue/cancel, ffprobe validation, SRT/LRC from canonical lyrics, Export dialog. Verified: 1080p30 120/120 frames, A/V Δ 0.0000, NVENC 30 s → 900/900 frames in 7.1 s, 4K HEVC, ProRes 4444 alpha, cancel cleanup.
- **Stage 11–12 — Installer/updater** (#32): NSIS per-user/offline WebView2/`.lyrx`/RU-EN/licenses/resources; `tauri.full.conf.json`; `tauri-plugin-updater 2.14.1` + minimal capabilities; version/check/6h heartbeat/update banner+dialog+Settings panel; render-activity guard wired into export queue + overlay; release preflight/build/manifest scripts + 13 tests; draft-only least-privilege release workflow; docs (RELEASE/UPDATE/QA/install VM template). No secrets/binaries committed.
- **UI/UX audit** (#26): 20 prioritized findings + repeatable headless audit script + screenshots.
- **CI speedup** (#29): CodeQL on `main` pushes + weekly schedule (not PRs); PR gate remains Frontend/Rust/Tauri compile.
- **Audio precision** (#30): window-center timestamps + sub-frame peak interpolation, MAD-clipped grid least squares, offset-aligned section detection with drumless-break labels, alignment confidence; offset errors 9–33 ms → ≤2.2 ms, BPM exact, multi-section track boundaries <1 ms, noise confidence 0.18; 23 audio tests.
- **Accessibility/UX polish** (#31): restored Tab navigation, focus-visible rings (5.65–7.39:1), Escape cancels drafts (BPM/offset/seed/inspector), truthful rail panel switching + inspector tabs, dialog focus trap/return (Import/Whisper/Export), pluralization + cheap localization, 24 px targets, contrast fixes, disabled placeholders, menu roles/arrow nav, sourcemaps off, 1280/1440 layout. 300 tests + custom probe (all pass).

## What was not done / still requires external input

- Real signed release builds (`TAURI_SIGNING_PRIVATE_KEY` etc.), published releases, `latest.json` signing.
- Clean Windows 10/11 VM install/update/uninstall QA (`docs/qa/install-clean-vm.md`).
- Windows 10 without WebView2 offline QA, DPI 125/150/RU-locale matrix.
- Full live update download → signature verify → silent NSIS install → restart path (unit-tested + UI demo only).
- Whisper Vulkan and `small`/`large-v3-turbo-q5` benchmarks; installer model dir alignment (`%LOCALAPPDATA%\Lyree X\models` works via legacy fallback).
- Remaining audit backlog: partial localization (Whisper trigger, Clip inspector, Pulse preset names), sub-10 px typography, dead CSS/raw hex consolidation, full roving focus on timeline menus, zoom perf spikes, JS chunk splitting/lazy-loading export/text/pulse/whisper, FadingName ResizeObserver, integrated WebView2 smoke re-run of export after final merges (previous QA before Stage 7/9 merges).
- `cargo deny`/`cargo audit` local run (CI dependency-policy runs it; metadata audit clean).
- FadingName, updater dialog focus test, full component tests.

## How to run / test

```powershell
$env:PATH="D:\.cargo\bin;C:\Users\Kirill\bin;$env:PATH"
npm.cmd install
npm.cmd run lint; npm.cmd run typecheck; npm.cmd run test; npm.cmd run build
node scripts/check-licenses.mjs; node scripts/release-preflight.mjs; node --test scripts/release-scripts.test.mjs
scripts\cargo-env.cmd fmt --all --check
scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings
scripts\cargo-env.cmd test --workspace
scripts\tauri.cmd dev
```

QA scripts: `scripts/qa-stage4-analysis.mjs`, `qa-stage5-lyrics.mjs`, `qa-stage5-layout.mjs`, `qa-stage6-text.mjs`, `qa-stage10-export.mjs`, `polish-a11y-check.mjs`, `audit-ui.mjs`. Reports in `docs/qa/`.

## Final verification (main after all merges)

- Frontend: `npm.cmd run lint`, `typecheck`, `test` (336 tests / 27 files), `build` — green (also verified by CI on PRs and local post-merge run at 70f2668 + CI on #32).
- Rust: 88 tests across workspace (audio 23, core 7, media 17, whisper 34, lyree-x updater/export etc.), fmt + clippy `-D warnings` — green.
- License/security: 40/40 policy checks; gitleaks/cargo-deny/npm-audit jobs passed in CI (#32 and prior).
- Release preflight + 13 release-script tests — green; `tauri build --debug --no-bundle` + WebView2 CSP smoke (post-polish) — green.
- QA evidence: Stage 4 31/31 (after menu fix), Stage 5 95/95 + layout findings 0, Stage 6 QA pass, Stage 7 real-engine QA, Stage 8 mock QA, Stage 9 54/54 + integrations, Stage 10 46/46 with ffprobe, Stage 12 real Tauri smoke, audit results JSON, polish probe all pass.

## Performance

- Audio: 3-min track ~4.6 s dev (decode 0.23 s); beat offsets ≤2.2 ms; sections exact.
- Preview: text renderer 0.14–0.25 ms/frame; ~69 fps headless; timeline 200 clips no long tasks (audit), idle ~172 fps in Stage 9 fixture.
- Export: WebCodecs 1080p30 ~4.6 fps-ish in debug (18.3 s for 4 s); NVENC 1080p30 30 s in 7.1 s (~4.2× realtime); 4K HEVC 2 s in 4.1 s.
- Whisper tiny CPU ~20× realtime; small/large unmeasured.
- Bundle: main JS ~1.27 MB (warning) — lazy-loading is the top Stage 13 follow-up.

## Known issues / risks

- Strict branch protection (`up-to-date`) required rebases + CI re-runs; some merges used rebase + fast CI. History was squash-merged per PR.
- CI runtime after #29: ~4–8 min per PR; CodeQL runs on main push (background) and weekly.
- Test/QA gaps listed above; real hardware/VM coverage remains before release.
- Workspace corruption incident (2026-12-21) cause unknown; keep backups/git remote current.

## Decisions needed

- Release signing keys + publication (requires explicit user approval per AGENTS.md Never-lists).
- Whisper model choice + license; FFmpeg LGPL bundle source/SHA; Authenticode cert.

## Next stage

- Finalize release secrets + clean-VM QA → tag `vX.Y.Z` → draft release → user-approved publication.
