# Lyree X

Windows desktop lyric-video editor: beat-synced auto-assembly (Pulse), an FL-style editing timeline, local lyric timing (manual or Whisper), styled text presets, and export to MP4/MOV.

> **Status: pre-1.0 release candidate (`0.0.1`).** Core Stages 0–13 are implemented and merged on `main` — see [`docs/reports/stage-13.md`](docs/reports/stage-13.md) and [`docs/planning/STATUS.md`](docs/planning/STATUS.md). Post-stage work merged in PRs #34–#41: hidden-by-default lyrics panel, bundle splitting, integrated QA, export/Whisper depth, transition ripple fix, packaging/OFL polish, audit-backlog closure and woff2-only fonts (see [`docs/reports/wave2-bundle.md`](docs/reports/wave2-bundle.md), [`docs/reports/wave3-fonts.md`](docs/reports/wave3-fonts.md) and [`CHANGELOG.md`](CHANGELOG.md)).
>
> **What remains is external to the codebase:**
> - release signing keys and GitHub Secrets/Variables ([`docs/RELEASE.md`](docs/RELEASE.md#required-github-secrets--variables));
> - clean Windows 10/11 VM install/update QA ([`docs/qa/install-clean-vm.md`](docs/qa/install-clean-vm.md));
> - Whisper model license confirmation and pinned LGPL FFmpeg/model release assets;
> - publishing a release, which is a manual maintainer action only after explicit approval. CI creates **draft** releases only.

## Features

### Media & timeline

- Import files and folders (video, audio, images) through native dialogs or drag & drop; background import queue with progress. FFprobe metadata, thumbnails, 3-frame filmstrips, 160-peak waveforms, 720p CFR H.264 proxies, VFR badge, scene detection, missing-file detection with relink, favorites/ban.
- Projects are local JSON files (`*.lyrx`) with autosave, atomic writes + `.bak` recovery, recents, and preservation of unsaved work on New/Open.
- FL-style timeline with Text, Video, Audio (music) and SFX tracks plus an FX lane; bars/beats ruler with editable BPM (40–300), beat offset and time signature; snap modes `Такт`, `1/2` … `1/32`, `Триоль`, `Кадр`, `Выкл` with Alt bypass; zoom 8–240 px/s (`Ctrl`+wheel) and horizontal pan (`Shift`+wheel); 100-step undo/redo; markers; play/pause, frame step, follow and loop; per-track mute/solo/lock/hide and resizable track heights (36–160 px, double-click resets).
- Move/trim with magnetic snapping, blade, split at playhead, duplicate, marquee/multi-select, copy/cut/paste, per-clip locks and context menus. Styled text is previewed live on the preview canvas; video/image compositing, transitions, FX overlays and the full audio mix are evaluated by the export engines.
- Minimum window is 1440×900 (1440×800 height); 1280-wide layouts are not a product target.

### Audio analysis

- Rust DSP (`crates/lyree-audio`): BPM, beats, downbeats, onsets, energy bands, spectral flux, sections and confidence. FFmpeg decodes audio; results are cached by file fingerprint and persisted with the project.
- Tempo popover: tap tempo, ÷2 / ×2, offset in seconds, time signature, metronome click, confidence warnings. The grid, ruler and snapping respect the offset; the audio lane shows section bands and an energy curve.
- Measured on synthetic test tracks: BPM within ±0.2 BPM (90/110/128/140), 3-minute track analyzed in ~4.7 s in a dev build. Analysis targets the first/selected audio clip; automatic switching between multiple audio clips is not implemented.

### Lyrics & Whisper

- Canonical lyrics timing model (`TimelineDoc.lyrics`, millisecond precision, lines and words). The lyrics/timing panel under the preview is **hidden by default**; toggle it with the Timeline «Тайминги» pill (or open it from the rail «Тайминги»).
- Editor with Lines and Table views: quick word entry, playhead buttons, nudge ±10/±100 ms, snap to analysis onsets, split/merge lines, shift-all, validation (overlap, zero-duration, empty text), tap sync for words/lines (armed `T` hotkey), keyboard grid navigation, linked text clips (drag/trim sync, split/copy unlink), one undo step per edit.
- Import JSON (canonical schema and aliases), CSV (delimiter/header detection with column-role mapping preview), LRC and SRT; export LRC, SRT, JSON and CSV. Samples: [`docs/samples/`](docs/samples/).
- Local Whisper via `whisper-rs 0.16` / whisper.cpp (CPU default; optional `vulkan` feature is unverified; deterministic `mock` feature for tests). FFmpeg decodes to 16 kHz mono; language auto-detect or explicit code; token-level word timings; lyric alignment with Needleman–Wunsch matching, confidence/source badges (`aligned`, `substituted`, `interpolated`), cooperative cancel and progress; raw-transcript cache keyed by media + model + language; review dialog with Merge/Replace and Restore previous timings (one undo step, linked clips sync). Applying Whisper results does not auto-create new text clips — use «Связать» in the lyrics panel.
- Limits: up to **2 loaded Whisper model contexts** are cached in memory (LRU; a `small` context is ~0.5–1 GB); FFmpeg decode and model load are not interruptible mid-call; Whisper review is read-only (edit after Apply). Only `ggml-tiny.bin` was benchmarked (~20× realtime, 3-min track in ~8.8 s CPU); `small`, `large-v3-turbo-q5` and Vulkan are unmeasured. No model is bundled in the repository — see [Whisper model setup](#whisper-model-setup).

### Text & presets

- Canvas2D vector renderer at 1920×1080 with fill/gradient/stroke/shadow/glow, position, rotation, auto-fit, word wrap, per-word overrides and lead-in/lead-out. Animations: `none`, `fade`, `slide`, `pop`, `typewriter`, `karaoke`, `bounce`, `glitch`; karaoke modes `wipe`/`fill`; reduced-motion support.
- 8 built-in presets: **Kinetic Stack**, **Neon Karaoke**, **Editorial Serif**, **Broadcast Glitch**, **Karaoke**, **Clean Caption**, **Handwritten**, **Mono Typewriter**. Custom presets are stored in project state and import/export as `*.lyree-text.json` (`kind: "lyree-x.text-preset"`, version 1).
- Six bundled OFL-1.1 font families with Cyrillic + Latin coverage: IBM Plex Sans, IBM Plex Mono, Unbounded, Oswald, Caveat, Playfair Display. Shipped as **54 woff2-only faces** (27 weights × 2 subsets, no `.woff`, no italic faces — italic uses synthetic oblique). `latin-ext`, `cyrillic-ext`, Greek and Vietnamese fall back to system fonts. Custom fonts can be imported (copied to `%LOCALAPPDATA%\com.lyreex.app\fonts`, 24 MB limit) and read over IPC to satisfy the production CSP.
- Text inspector edits a lyric line, a timeline text clip, or the demo line; live preview runs in a rAF loop (renderer cost ~0.14–0.25 ms per 1080p frame). Project resolution/aspect comes from optional project `sequence` (default 1920×1080, 16:9).

### Pulse auto-assembly

- Deterministic, seeded generator (`src/features/pulse/`) with three presets — Calm / Balanced / Hype (ids `calm`/`balanced`/`hype`; UI labels «Спокойно / Баланс / Энергия») — and an energy-tied intensity curve derived from audio analysis.
- Cut planner snaps cuts to grid/onsets/sections/lyric boundaries, avoids mid-word cuts, enforces min/max shot length, and fills gaps; scene mode (`media.scenes`) or beat-slice mode (auto resolves scenes → beat-slice); variants, reroll, fill gaps, regenerate selection and per-clip locks. Every action is one timeline undo step; generated clips are ordinary editable clips and the Pulse curve appears on its own lane.
- Shot metadata (motion/brightness/color) is heuristic from media fields, not decoded-frame analysis. Existing text clips and Stage 6 styles are preserved (Pulse fills missing lyric clips but does not restyle existing ones).

### Editing

- Tools: select (`V`), blade (`B`), slip (`Y`), ripple trim (`U` or `Shift`+trim handle). Slip, ripple delete (`Shift+Delete`), groups (`Ctrl+G` / `Ctrl+Shift+G`), quantize to grid (`Q`), fit to section (`F`), align left/right/playhead.
- Clip inspector: transform (X/Y/scale/rotation), opacity, blend mode, speed (0.25–4×), reverse, color basics, audio volume (0–2), transition to the next clip. Live sliders commit as one undo step.
- Transitions on video/image clips: `crossfade`, `dip-black`, `dip-white`, `glitch`, `slide`, `zoom`, `whip`; overlap changes ripple contiguous unlocked downstream clips on the same track and shift linked lyric lines. Text clip transitions are not rendered; chains of 3+ simultaneously overlapping clips resolve the first active pair.
- FX lane with timed overlay blocks (`grain`/«Зерно», `light-leak`/«Засвет», `vhs`, `glitch`/«Глитч»), SFX audio lane, markers, in/out points (`I`/`O`), loop region (`R`), per-track heights, shortcut help (`?`). Dev stress fixture: `?timelineStress=N` (max 300, dev only).
- Preview playback uses a single audio element with clip speed and volume clamped to 0–1; audio reverse, multi-clip mix, video transforms/transitions and FX overlays are rendered during export.

### Export

- Export dialog from top-bar «Экспорт» or «Файл → Экспорт…» with preset/engine selectors, live capability checks, whole-project or custom timecode range, audio toggle, output path, background sequential queue with progress/cancel and open-folder, and ffprobe validation of every output (streams, duration, fps, frames, A/V sync within one frame).
- Presets (16:9 only): 1080p30 H.264, 1080p60 H.264, 4K30 H.264 (experimental), 4K30 HEVC NVENC (experimental), 1080p30 ProRes 422 HQ MOV (experimental, CPU `prores_ks`). Project aspect/resolution is not yet persisted; exports default to 1920×1080 16:9.
- **WebCodecs + mediabunny path** (WYSIWYG): Canvas2D compositor + Stage 6 text renderer (presets, animations, karaoke), clip opacity/transform/blend/color basics/speed/reverse/volume, video transitions, FX-lane overlays, audio mix with volume/speed/reverse; H.264 WebCodecs → mediabunny MP4 → FFmpeg AAC mux (`+faststart`); frame-accurate mediabunny video decoding.
- **FFmpeg/NVENC fallback path**: NVENC H.264/HEVC, or `prores_ks` for ProRes; libass text with line-level fade (no Stage 6 presets/animations); applies opacity, fit and audio gain/speed/reverse. It does **not** apply video transform/color/blend/video speed/reverse, transitions or FX overlays — the job result lists explicit notes. CPU fallback (`libx264`/`libx265`) is only used when NVENC is unavailable and allowed; the shipped LGPL FFmpeg omits GPL codecs, so NVENC or a clear error is expected.
- Subtitles: SRT and LRC export from canonical lyrics (fallback to text clips); transparent ProRes 4444 text-only overlay (`yuva444p10le` via FFmpeg/libass).
- Limits: WebCodecs 1080p export is slower than NVENC in debug builds (~18 s for 4 s 1080p30); long 4K WebCodecs exports are not benchmarked; embedded audio of video clips is not mixed (only audio/SFX clips contribute); the FFmpeg path is the faster fallback, not WYSIWYG.

### Updates & installer

- Tauri 2 NSIS packaging: per-user install to `%LOCALAPPDATA%\Lyree X` (no admin), offline WebView2 installer, bundled VC++ runtime, `.lyrx` file association, Russian/English installer languages, AGPL license page, notices and OFL font license texts under `notices\`, `allowDowngrades: false`, updater artifacts enabled.
- Two configs: `src-tauri/tauri.conf.json` builds the **app-only update package** (no FFmpeg, no model); `src-tauri/tauri.full.conf.json` adds LGPL-only `ffmpeg.exe`/`ffprobe.exe`, `models/ggml-small.bin` and the FFmpeg license text. `release-preflight.mjs` and `check-licenses.mjs` reject model/FFmpeg resources in the app-only config, so updates never replace the model or FFmpeg. The installed app prepends its bundled `ffmpeg\` folder to `PATH`.
- In-app updater (`tauri-plugin-updater` 2.14.1): signed manifest at `https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json`; checks on launch (after 3 s), every 6 hours, and manually in Settings; non-blocking banner and dialog with version, Russian release notes, size, progress, signature-verification stage and Russian errors; `requireSignedVersion: true`; quiet NSIS install and restart; checks and installs are deferred while an export/render is active. Projects, settings and the model in `%LOCALAPPDATA%\Lyree X\models` survive app-only updates.
- The repository config keeps a placeholder updater public key: such builds report «Обновления не настроены в этой сборке» and make no network request. The real key is injected at release time from GitHub Secrets/Variables.
- Limits: real signing keys, a published release and clean-VM install/update QA are still pending; `.lyrx` files registered by the installer are not yet opened from command-line arguments.

## Quick start

### Prerequisites (Windows 10/11 x64)

- Node.js 26+ and npm (in PowerShell, use `npm.cmd` — execution policy may block `npm.ps1`).
- Rust stable MSVC toolchain with `rustfmt` and `clippy`.
- Visual Studio Build Tools 2022 with the "Desktop development with C++" workload (MSVC, Windows SDK, CMake).
- WebView2 Runtime (preinstalled on Windows 11; bundled offline by the full installer).
- FFmpeg and ffprobe on `PATH` for development and native export (NVENC-capable LGPL build recommended; local dev builds may use another build). The full installer bundles LGPL FFmpeg.
- For building `lyree-whisper`'s native backend (`whisper-rs-sys`): CMake (ships with Build Tools) and LLVM/libclang for bindgen (`LIBCLANG_PATH` pointing at the folder with `libclang.dll`). `scripts\cargo-env.cmd` and `scripts\tauri.cmd` auto-detect Build Tools CMake and libclang in `C:\Users\Kirill\bin\libclang\clang\native` or `C:\Program Files\LLVM\bin`.
- Optional: Vulkan SDK (`VULKAN_SDK`) for the `vulkan` feature; the `mock` feature builds tests without a whisper backend.

On the reference machine, Rust and FFmpeg live outside the default `PATH`:

```powershell
$env:PATH = "D:\.cargo\bin;C:\Users\Kirill\bin;$env:PATH"
```

`scripts\cargo-env.cmd` and `scripts\tauri.cmd` also default `VCVARS=D:\BuildTools\VC\Auxiliary\Build\vcvars64.bat`, `RUSTUP_HOME=D:\.rustup`, `CARGO_HOME=D:\.cargo`; override those environment variables on other machines. See [`docs/DEV_ENV.md`](docs/DEV_ENV.md) for the verified toolchain versions.

### Run

```powershell
npm.cmd install
scripts\tauri.cmd dev        # loads MSVC/Rust/CMake/libclang env, then `tauri dev`
```

Equivalent manual path after loading the MSVC environment yourself: `npm.cmd run tauri dev`. Frontend-only dev server: `npm.cmd run dev` (Vite on `http://localhost:1420`).

### Build

```powershell
npx.cmd tauri build
# local unsigned bundle (never ship this):
npx.cmd tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

The full installer needs staged resources (`scripts/stage-release-resources.mjs`) and signing configuration; see [`docs/RELEASE.md`](docs/RELEASE.md) for exact commands and local dry runs.

### Checks

```powershell
npm.cmd run lint             # tsc --noEmit
npm.cmd run typecheck        # tsc --noEmit
npm.cmd run test             # Vitest (src/**/*.test.ts[x])
npm.cmd run build            # typecheck + Vite production build
npm.cmd run check:bundle     # initial JS/CSS budgets + lazy-chunk guard (needs build)
npm.cmd run check:fonts      # 54 woff2 faces, unicode-range, font budget (needs build)
npm.cmd run check:licenses   # license/CSP/capabilities/notices policy checks

node scripts/release-preflight.mjs
node --test scripts/release-scripts.test.mjs

scripts\cargo-env.cmd fmt --all --check
scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings
scripts\cargo-env.cmd test --workspace
```

Bundle budgets: initial JS ≤ 600 kB raw / 180 kB gzip (about 534 kB / 161 kB after the font pass), entry CSS ≤ 160 kB / 30 kB; export engine, dialogs, Generate/Text/Whisper/Updater features are lazy-loaded. Fonts: 54 woff2 faces ≤ 1,200 kB (about 1,086 kB). CI runs all of the above plus the release config job, dependency/license policy, npm audit and gitleaks.

### QA scripts

Browser probes run headless Edge against the production build (`npm.cmd run build` first) with mocked Tauri IPC and the exact production CSP; real-app scripts attach to a running Tauri dev window over WebView2 CDP (usually `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`). See [`docs/QA.md`](docs/QA.md) and [`docs/QA_INDEX.md`](docs/QA_INDEX.md) for reports and the full script list.

| Script | Purpose |
|---|---|
| `scripts/polish-a11y-check.mjs` | Headless Edge production-CSP probe: Tab/focus rings, Escape-cancel, dialog focus traps/return, rail switching, layout, contrast, menus, localization, typography, lyrics-panel toggle; writes `docs/qa/polish-a11y-results.json` + screenshots. Set `POLISH_AUDIT_PORT` if the default port is busy. |
| `scripts/qa-integrated.mjs` | Real Tauri WebView2 cross-stage smoke over CDP (analysis → lyrics import → text preset → Whisper dialog → Pulse draft → clip inspector/tools → NVENC export + cancel → reload persistence); requires an isolated dev instance as described in [`docs/qa/integrated-nightly.md`](docs/qa/integrated-nightly.md). |
| `scripts/qa-stage3-bugs.mjs`, `scripts/qa-stage3-context.mjs` | Legacy Stage 3 timeline bug and context-menu checks (kept for reference; selectors may lag current Russian labels). |
| `scripts/qa-stage4-analysis.mjs` | Real Tauri CDP QA for audio analysis and the tempo grid (BPM/confidence/offset, tempo menu, sections/energy, undo/redo, persistence). |
| `scripts/qa-stage5-lyrics.mjs`, `scripts/qa-stage5-layout.mjs` | Lyrics import/edit/tap/table/linked-clip QA in the Tauri app; layout probe for the lyrics panel at 1440×900. |
| `scripts/qa-stage6-text.mjs` | Headless Edge (Vite dev server, `LYREE_URL`, default `http://127.0.0.1:1431/`) QA for text renderer, presets, fonts, animations and lyrics integration; writes `docs/qa/stage-6-*`. |
| `scripts/qa-stage7-whisper.mjs`, `scripts/qa-stage7-cancel.mjs` | Real Tauri CDP + real whisper.cpp QA: extract/review/merge apply/restore and cancellation on long audio (`LYREE_WHISPER_AUDIO` / `LYREE_WHISPER_LONG_AUDIO` required). |
| `scripts/qa-stage10-export.mjs` | Real Tauri CDP export QA (WebCodecs 1080p30/60, NVENC 30 s, HEVC 4K, ProRes, cancel cleanup, transparent overlay, ffprobe); needs fixture media under `QA_ROOT` (default `%TEMP%\opencode\lyree-stage10`) and CDP on port 9230. |
| `scripts/audit-ui.mjs` | Historical Stage 4 UI/a11y/performance audit baseline (headless Edge, production CSP, mocked IPC); writes `docs/qa/audit-ui-results.json` and `audit-*.png`. |
| `scripts/font-probe.mjs` | Headless Edge font probe: every built-in family/weight in Cyrillic and Latin, loaded faces, no `.woff` requests, canvas fallback check; writes `docs/qa/font-probe-results.json`. |

Older stage-specific drivers (`qa-blade-*.mjs`, `qa-hotkeys-drag.mjs`, `qa-review-*.mjs`, `test-*.mjs`, `capture-stage-2c.mjs`, `screenshot-shell.mjs`, `spike-webview.mjs`) are listed in [`docs/QA_INDEX.md`](docs/QA_INDEX.md).

## Whisper model setup

No Whisper model binary is committed or bundled in the repository (`ggml-*.bin` is gitignored).

Place a whisper.cpp `ggml-*.bin` model file (for example `ggml-small.bin` ~466 MB, `ggml-large-v3-turbo-q5_0.bin` ~1.09 GB, or `ggml-tiny.bin` ~78 MB for quick tests) in any discovered model directory, or pick it explicitly:

1. UI picker in the Whisper dialog (explicit `modelPath` / model id wins over everything).
2. `LYREE_WHISPER_MODEL` — full path to a `.bin` file.
3. `LYREE_MODELS_DIR` — optional `;`-separated list of model directories (highest-priority directory override).
4. `%LOCALAPPDATA%\com.lyreex.app\models` — Tauri app local data dir (dev/QA location).
5. `<resource_dir>\models` — on Windows this is the executable directory; in the installed full build that is `%LOCALAPPDATA%\Lyree X\models` (the full installer places `ggml-small.bin` there).
6. Legacy/installer fallbacks: `%LOCALAPPDATA%\Lyree X\models`, `%LOCALAPPDATA%\LyreeX\models`.

Catalog order inside model directories: `ggml-small.bin`, then `ggml-large-v3-turbo-q5_0.bin`, then any other `ggml-*.bin`. Files smaller than 1 MB are ignored. The app-only update package contains no `models/` folder, so in-app updates never replace or delete the model. See [`docs/WHISPER.md`](docs/WHISPER.md) for the full pipeline, cache and JSON contract.

## Architecture & repository map

- **Shell:** Tauri 2; **UI:** React 19 + TypeScript + Vite; **Core:** Rust workspace (`lyree-core`, `lyree-media`, `lyree-audio`, `lyree-whisper`, app crate `lyree-x`); **Video export:** WebCodecs + `mediabunny` with FFmpeg/NVENC fallback; **Whisper:** local `whisper-rs`/whisper.cpp.

```
src/
  App.tsx                 App shell: topbar, project lifecycle, rail, lazy feature mounting
  features/
    media/                Media pool, import queue, thumbnails/proxies/waveforms/relink
    timeline/             Timeline UI, TimelineDoc types, pure operations, ClipInspector
    lyrics/               Canonical LyricsDoc model, JSON/CSV/LRC/SRT parse/export, LyricsPanel, import dialog
    text/                 Canvas2D renderer, layout/animations, presets, fonts, TextPreview, TextInspector
    whisper/              WhisperDialog/Panel and conversion/merge adapter to canonical lyrics
    pulse/                Seeded Pulse generator, presets, metadata, curve; generator.ts is lazy-loaded
    generate/             Lazy GeneratePanel (Pulse UI)
    export/               Export plan/presets, compositor, WebCodecs/mediabunny, audio mix, transitions, overlays, FFmpeg bridge, queue, ExportDialog
    updates/              Updater service/state/controller/presentation + UpdateBanner/Dialog
    settings/             SettingsPanel (version, update check, unconfigured notice)
    shell/                Context-panel views for rail sections
    spike/                Dev-only spike panel (?spike=auto)
  lib/                    Tauri bridge, projectStore/autosave, keyboard/focus helpers, time/plural, renderActivity, lazy fallbacks
  styles/                 app.css (design tokens + UI) and fonts.css (54 woff2 @font-face rules)
src-tauri/                Tauri app crate: commands (projects, media, analysis, whisper, export, fonts, updater), capabilities, NSIS/updater configs, full-installer overlay config
crates/
  lyree-core/             Project, timing and generation model
  lyree-media/            FFmpeg helpers (probe, thumbnails, proxies, scenes, decode) and native export/ffprobe plan + args
  lyree-audio/            Rust DSP beat/tempo/section/energy analysis
  lyree-whisper/          whisper.cpp backend, model discovery/cache, alignment, mock backend
scripts/                  Release preflight/staging/manifest + Node tests; cargo/tauri env wrappers; QA and guard scripts
docs/                     Planning, stage reports, QA evidence/scripts index, operational docs (DEV_ENV/WHISPER/RELEASE/UPDATE/QA/LICENSING), licenses
.github/                  CI, CodeQL, draft-only release workflow, issue/PR templates, Dependabot
```

**Data flow (brief).** The frontend keeps project state in a JSON `state` object whose `timeline` is a `TimelineDoc` (tracks, clips, lyrics, analysis, Pulse, FX blocks, effects, in/out, loop region, markers, settings). Changes commit through timeline history and are autosaved via Tauri commands to `%LOCALAPPDATA%\com.lyreex.app\projects` (or explicitly saved as `.lyrx`). Tauri IPC exposes project/file/media/font/export/Whisper/analysis commands; FFmpeg handles probe/decode/thumbnails/proxies/scenes and native export, and imported media is served to the WebView through the scoped Tauri asset protocol. Analysis runs in Rust from FFmpeg-decoded PCM and is cached on disk; Whisper runs in Rust (`spawn_blocking`) with progress events and a raw-transcript cache in `%LOCALAPPDATA%\com.lyreex.app\whisper`. Export plans are built in TypeScript (WYSIWYG WebCodecs compositor path) or passed as a native plan to Rust (`lyree-media::export`) and validated with ffprobe. Heavy UI features are code-split so the initial bundle stays shell + preview + timeline + lyrics.

## Keyboard shortcuts

Timeline shortcuts use physical key codes plus a letter fallback, so they work on a Russian keyboard layout. They are ignored while typing in inputs, while a dialog is open, or while a menu owns the keyboard. Press `?` for the in-app shortcuts help.

| Keys | Action |
|---|---|
| `Space` | Play / pause |
| `←` / `→` | Step one frame back / forward |
| `Home` / `End` | Jump to start / end |
| `V` | Select tool |
| `B` | Blade tool |
| `Y` | Slip tool |
| `U` | Ripple-trim tool |
| `Shift` + trim handle | Ripple trim without switching tool |
| `S` | Split at playhead |
| `M` | Add marker |
| `Delete` / `Backspace` | Delete selected clips |
| `Shift` + `Delete` | Ripple delete |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| `Ctrl+A` | Select all |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste |
| `Ctrl+D` | Duplicate |
| `Ctrl+G` / `Ctrl+Shift+G` | Group / ungroup |
| `I` / `O` | Set in / out point at playhead |
| `Shift+I` / `Shift+O` | Clear in / out points |
| `R` / `Shift+R` | Set loop region from in/out or selection / clear loop region |
| `Q` | Quantize selection to grid |
| `F` | Fit selection to section |
| `Alt` while dragging, cutting or scrubbing | Bypass snapping |
| `Ctrl` + wheel | Zoom timeline |
| `Shift` + wheel | Pan timeline horizontally |
| `Esc` | Clear selection / close menu or dialog / cancel field drafts |
| `?` | Open shortcuts dialog |

Lyrics panel: `Enter` submits quick word entry; when tap sync is armed, `T` taps the next word/line; the Table view supports arrow keys, `Enter`/`Shift+Enter`, `Tab`/`Shift+Tab` and `Esc`.

## Release & updates

- [`docs/RELEASE.md`](docs/RELEASE.md) — installer configs (full vs app-only), signing key setup, GitHub Secrets/Variables, release gate, assets, rollback and key rotation.
- [`docs/UPDATE.md`](docs/UPDATE.md) — updater architecture, `latest.json` format, export/render deferral, rollback and pending clean-VM matrix.
- [`docs/qa/install-clean-vm.md`](docs/qa/install-clean-vm.md) — clean Windows 10/11 VM checklist template (not yet run).

Required GitHub configuration (see [`docs/RELEASE.md`](docs/RELEASE.md#required-github-secrets--variables)):

| Name | Type | Purpose |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | secret | Updater minisign private key content |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | Password of that key |
| `TAURI_UPDATER_PUBKEY` | variable or secret | Public key injected into release builds |
| `LYREE_FFMPEG_LGPL_URL`, `LYREE_FFMPEG_LGPL_SHA256` | variables | Pinned LGPL-only FFmpeg zip + SHA-256 |
| `LYREE_WHISPER_MODEL_URL`, `LYREE_WHISPER_MODEL_SHA256` | variables | Pinned `ggml-small.bin` + SHA-256 |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | optional secrets | Authenticode PFX + password |

Flow: bump versions in `package.json`, `Cargo.toml` and `src-tauri/tauri.conf.json`; ensure `CHANGELOG.md` has `## [X.Y.Z]`; push tag `vX.Y.Z`. `release.yml` runs preflight, stages checksum-pinned resources, builds the full installer and app-only update package, signs both + `latest.json`, writes `SHA256SUMS.txt`, and creates a **draft** GitHub Release only. After clean-VM QA and explicit maintainer approval, the draft is published manually; `releases/latest/download/latest.json` then becomes visible to installed apps. Drafts and pre-releases are invisible; tags are never rewritten.

## Repository workflow

- `main` is protected and always releasable. Branch from up-to-date `main` using `feat/`, `fix/`, `perf/`, `refactor/`, `design/`, `docs/`, `test/` or `chore/`; open a PR; squash merge with linear history after green CI; never push directly to `main` or merge red CI.
- Conventional Commits; one feature/fix per PR; include test plan, risk/rollback and UI screenshots where relevant. See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`docs/planning/RELEASE.md`](docs/planning/RELEASE.md).
- CI: frontend (lint/typecheck/test/build/check:bundle/check:fonts), Rust (fmt/clippy/test), release config (preflight + release-script tests), Tauri compile, dependency/license policy (`cargo deny`, `cargo audit`, `check-licenses.mjs`), production `npm audit`, gitleaks secret scan; CodeQL runs on `main` pushes and weekly.
- Never commit secrets, binaries, models, installers or staged resources. Planning and stage history live in [`docs/planning/`](docs/planning/) and [`docs/reports/`](docs/reports/); status in [`docs/planning/STATUS.md`](docs/planning/STATUS.md).

## License & security

- **License:** AGPL-3.0-or-later — see [`LICENSE`](LICENSE). Third-party notices and the FFmpeg LGPL source offer: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), [`docs/LICENSING.md`](docs/LICENSING.md), [`docs/licenses/README.md`](docs/licenses/README.md).
- FFmpeg/ffprobe ship as separate **LGPL-only** sidecars (no GPL x264/x265); bundled fonts are OFL-1.1 with license texts in `notices\fonts\`; `mediabunny` is MPL-2.0; whisper.cpp/whisper-rs are MIT/Unlicense. The Whisper model weights license notice must be confirmed before bundling into a release.
- **Security:** local-first, no telemetry; strict production CSP + `devCsp`, `freezePrototype`, minimal capabilities, scoped asset protocol, dependency/license/secret scanning in CI, signed updates over HTTPS. See [`SECURITY.md`](SECURITY.md) and [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md). Report vulnerabilities privately via GitHub security advisories, not a public issue.
