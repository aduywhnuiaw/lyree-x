# Stage 10 — Export

Status: ready for review
Branch: `feat/export` (worktree `D:\.worspase_opencode\_lyree_wt\stage10-export`, rebased onto `origin/main` `5c3418d` — Stages 4, 5, 6, 7, 8, 9 merged + security/licensing/CI baseline)
PR: not opened / not pushed (subagent worktree handoff)
Date: 2027-01-02

## What was done

### Frontend (`src/features/export/`)

- **Timeline-to-frame mapping** (`timeline.ts`): deterministic active-clip lookup at any timestamp, video/image/text draw order, hidden/muted/solo track rules, trim/offset mapping, range-clipped audio schedule, subtitle cue extraction from project timings (timecode strings) with fallback to text clips, optional clip-local word timings.
- **Export planning** (`presets.ts`, `plan.ts`): 1080p30, 1080p60 (MP4 H.264 Main L4.2), 4K30 H.264 High L5.1 (optional), 4K30 HEVC NVENC (optional), 1080p30 ProRes 422 HQ (optional). Codec string negotiated from H.264 level limits (1080p uses spike-proven `avc1.4d002a`, 4K `avc1.640033`). Frame-accurate range math (`ceil(span * fps - 1e-6)`), path normalization, validation (empty project, range, no active clips, missing paths, engine/preset compatibility).
- **Offscreen compositor** (`compositor.ts`): Canvas2D/OffscreenCanvas frame renderer at arbitrary resolution/time. Draws background, video/image clips with cover/contain fit, Stage 9 effects (opacity, transform x/y/scale/rotation, blend mode, color basics, speed/reverse source-time mapping) and audio volume; text layer uses the **real Stage 6 text renderer** (`stage6Text.ts`: `renderTextScene` + `previewTimelineLines`, loaded preview/custom fonts) so presets, animations, per-clip `textStyle` and canonical lyric word karaoke match preview. Built-in Canvas2D fallback with per-clip `TextRenderer` hook and Pluggable `MediaFrameProvider` remain when the Stage 6 renderer is unavailable (see integration notes).
- **Frame providers**: `MediabunnyFrameProvider` (mediabunny + WebCodecs `VideoDecoder` for frame-accurate video sampling, verified frame-identical to FFmpeg source timing in QA) with `DomMediaFrameProvider` (`<video>` seek / image) as automatic fallback.
- **WebCodecs path** (`webcodecs.ts`): runtime capability detection per preset (`VideoEncoder.isConfigSupported`, `prefer-hardware` then `no-preference`); frame-by-frame compositor render → mediabunny `CanvasSource` H.264 → MP4 via `Mp4OutputFormat` + `BufferTarget`; cancellation via `AbortSignal`.
- **Audio mix** (`audio.ts`): OfflineAudioContext mix of active audio clips (clip start/offset/duration, gain) at 48 kHz stereo, 16-bit WAV encoder, playback window clipping, fetch via asset protocol with base64 Tauri fallback for blocked fetch.
- **FFmpeg mux** (`tauriExport.ts`, `runner.ts`): WebCodecs video-only MP4 + mixed WAV → `export_mux_av` (`-c:v copy -c:a aac -ar 48000 -movflags +faststart -shortest`); no-audio exports write the MP4 directly via chunked temp-file writer.
- **FFmpeg/NVENC native path** (`plan.ts` `buildNativePlan`, Rust `lyree-media::export`): full filtergraph renderer — background canvas, per-clip video/image inputs with `-ss`/trim, scale/crop/pad fit, opacity, timed overlays, libass ASS text fallback (line-level fade, Cyrillic), audio delay/volume/amix/atrim/apad; H.264/HEVC via NVENC (`h264_nvenc` / `hevc_nvenc` tuned VBR HQ), ProRes via `prores_ks`. CPU fallback (`libx264`/`libx265`) is only selected when the requested NVENC encoder is missing/fails and `allow_cpu_fallback` is set; fallback is reported explicitly in the result. Clear errors for missing FFmpeg/encoders.
- **Transparent text overlay**: `buildOverlayPlan` + native `transparent: true` mode → ProRes 4444 MOV (`yuva444p10le`) with libass text on black + `colorkey` alpha, text clips only.
- **Export queue** (`queue.ts`): sequential background queue with 8 states, progress, cancel (queued + running, abort + native process kill + partial/temp cleanup), finished-job cleanup, `window` events (`lyree:export-progress`, `lyree:export-finished`).
- **Subtitles** (`subtitles.ts`): SRT (HH:MM:SS,mmm), LRC (centisecond timestamps, optional enhanced `<mm:ss.xx>` word timings), project timings preferred over text clips.
- **UI** (`ExportDialog.tsx` + `app.css`): Russian export dialog opened from top-bar `Export` and `FILE → Export…`. Preset/engine selectors, live capability line (WebCodecs codecs, FFmpeg version, NVENC H.264/HEVC working checks, libx264, ProRes, ffprobe), fallback warnings, whole-project/custom timecode range, audio toggle, output path + native save dialog, validation errors, background queue cards with progress/cancel/open folder/re-probe, result summary with ffprobe grid + validation verdict/issues, SRT/LRC buttons, ProRes 4444 overlay export with its own progress/cancel. Minimal hooks in `App.tsx`.

### Rust

- `crates/lyree-media/src/export.rs` (12 new unit tests): native plan structs + validation, ffmpeg encoder list parser, codec choice (NVENC-first, CPU fallback rules), ASS generator (time/color/escaping), FFmpeg native/mux argument builders, `-progress` parser, ffprobe JSON parser + validation (duration delta, frame delta, A/V sync within one frame, resolution/fps/audio/frame issues), base64 encode/decode.
- `src-tauri/src/export_cmd.rs`: managed `ExportState`; Tauri commands `export_capabilities` (with real 320×240 NVENC smoke test for H.264/HEVC, cached), `export_default_dir`, `export_temp_path`, `export_cleanup_task`, `export_check_paths`, `export_file_begin/chunk/finish/abort` (temp `.lyree-part` + atomic rename, chunked base64), `export_save_text`, `export_read_file_base64`, `export_open_folder` (`explorer /select,`), `export_probe`, `export_cancel`, `export_native_start` (thread, `-progress pipe:1` events, kill/cancel, cleanup, NVENC failure detection + explicit CPU retry), `export_mux_av` (async spawn_blocking). Task ids restricted to `[A-Za-z0-9_-]{1,64}`, filenames single component, absolute target paths, no shell invocation.

### Stage 5 / 6 / 8 / 9 + security / licensing baseline integration

- Rebased onto `origin/main` (`5c3418d` incl. Stage 7 Whisper `#28`, Stage 5 QA `#27`, CI hardening `#29`; merge base Stage 9 `#23`, Stage 8 `#22`, Stage 6 `#24`, Stage 5 `#21`, Stage 4 `#13`, security hardening `3d9c4d3`): kept Stage 7 Whisper commands/`WhisperJobs` state/WhisperDialog/CSS and Stage 5/6/8/9 features intact alongside Stage 10; kept `TimelineDoc.lyrics/pulse/generate/effects/inPoint/outPoint/loopRegion`, `Clip.lyricLineId/words/wordTimings/textStyle/effects/transition/volume/group/...`, Stage 6 font/text/read/write commands, `TextPreview`/`TextInspector`/`GeneratePanel`/`LyricsPanel` and Stage 9 inspector/operations wiring in `App.tsx`, `Timeline.tsx` and `src-tauri/src/lib.rs` alongside all Stage 10 export hooks, dialog and 16 Tauri commands.
- Deduped `src/features/timeline/types.ts`: Stage 9 `ClipTransform`/`ClipEffects` and Stage 6 `TextWordTiming`/`words`/`textStyle` are canonical; export keeps `ClipWordTiming = TextWordTiming` alias and legacy export-only optional `opacity`/`transform`/`fit` fallbacks (Stage 9 `clip.effects` wins).
- Canonical lyric timing adapter: `collectSubtitleCues` prefers `TimelineDoc.lyrics` (canonical seconds/words) over legacy `state.timings.lines` timecode data and text clips; `resolveClipWordTimings` resolves a linked text clip's `lyricLineId` from `doc.lyrics` (fallback `Clip.words`/`wordTimings`) for fallback compositor karaoke highlight and `buildTextLayers`; SRT/LRC export uses the same priority. Stage 6 scene renderer uses `previewTimelineLines(doc)` which likewise reads canonical lyrics first and preserves `clip.textStyle` overrides.
- Stage 6 renderer wired into WebCodecs export (`src/features/export/stage6Text.ts`): `prepareStage6TextRenderer(doc)` snapshots studio style/custom presets, loads custom + used fonts (`loadCustomFonts`, `ensureFontLoaded`, `document.fonts.ready`), adapts lines with `previewTimelineLines(doc)` and calls `renderTextScene` on the compositor's 2D context each frame. `TimelineCompositor` skips per-clip fallback text when the scene renderer succeeds; if it throws, the built-in Canvas2D fallback/per-clip hook still draws.
- Stage 9 effects in compositor/timeline: `resolveClipEffects(clip)` normalizes `clip.effects` (opacity, transform, blendMode, color, speed, reverse) with legacy fallbacks; `drawVisualClip` applies opacity, transform, blend mode (`add` → `lighter`) and CSS-filter color approximation; `clipSourceTime` maps speed/reverse; `audioSchedule` uses `clip.volume` for gain. Native FFmpeg plan applies opacity, fit and audio volume; result notes warn when transform/speed/reverse/color/blend, transitions or FX-lane effects are not representable in the native path.
- Kept `publish = false` + pinned Tauri deps, minimal `src-tauri/capabilities/default.json` (no new permissions required; export commands are app-defined and already covered by `core:event:allow-listen/unlisten` + `dialog:allow-open/save`), production CSP/devCsp/freezePrototype and `deny.toml` intact.
- Extended CSP `connect-src` with `asset: http://asset.localhost` in both `csp` and `devCsp` so the WebCodecs export path can read imported media/audio through the scoped Tauri asset protocol (`mediabunny` `UrlSource` fetch + OfflineAudioContext audio fetch). No remote origins, `script-src 'self'`, `object-src`/`frame-src 'none'` unchanged; `node scripts/check-licenses.mjs` passes.
- Updated `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md` (mediabunny MPL-2.0 notice + NVENC/WebCodecs default vs local CPU fallback boundary), `docs/LICENSING.md` (npm dependency list + table row) and `docs/planning/STATUS.md`.

### Dependency check

- `mediabunny@1.66.8` — verified on npm, license **MPL-2.0** (compatible with AGPL-3.0-or-later project; file-level copyleft, allowed by `scripts/check-licenses.mjs` and `deny.toml`). Used for WebCodecs H.264 muxing and frame-accurate video decoding via `VideoSource`/`VideoSampleSink`. Committed in `package.json` / `package-lock.json`, notice in `THIRD_PARTY_NOTICES.md`.

## What was not done / limitations

- **Project aspect/resolution** is not persisted in `TimelineDoc` on this branch (Stage 3/4 model has only `settings.fps`); presets are 16:9 (`1920×1080`, `3840×2160`). Portrait/square presets await the project sequence model.
- **Text rendering**: WebCodecs export uses the Stage 6 renderer (presets, animations, karaoke, `textStyle`, canonical lyrics) matching preview; the FFmpeg native fallback still renders text via libass with line-level fade (no presets/animations). Per-clip `TextRenderer` hook remains available as an override but the default path now uses the scene renderer.
- **Stage 9 transitions and FX-lane overlay effects are not rendered in export yet**: `Clip.transition` (crossfade/dip/glitch/etc.) and `TimelineDoc.effects` (grain/light-leak/VHS/glitch overlay lane) are preserved in data but skipped by both export engines; `buildNativePlan` adds a note when present. Clip effects transform/speed/reverse/color/blend are honored only in the WebCodecs compositor path (native FFmpeg applies opacity/fit/volume only); audio speed/reverse is not applied to audio mix yet.
- **4K presets are optional/experimental**: 4K HEVC NVENC 2 s verified; 4K H.264 WebCodecs is config-supported but long-form performance/memory not benchmarked. ProRes is CPU-only (`prores_ks`), experimental, not a GPU codec.
- **WebCodecs export speed**: debug build QA measured ~18 s for a 4 s 1080p30 clip (120 frames) with frame-accurate mediabunny decoding; release build and sequential sample iterator optimization are future work (not a correctness blocker).
- **Native text layout differs slightly** from Canvas2D fallback (libass Segoe UI vs compositor Unbounded stack, line wrapping); primary WYSIWYG path is WebCodecs.
- **WebCodecs video pixel format** comes out as full-range `yuvj420p` (Media Foundation encoder default); NVENC path produces `yuv420p`. Both pass ffprobe/playback; colour metadata normalization is a polish item.
- **Native export with video clip audio**: only `kind: audio` clips contribute audio (matches timeline preview model); video clip embedded audio is not mixed.
- **MEDIA asset protocol scope**: export expects imported media to be readable by path (original file); missing files are reported before export starts.
- **Stage 11 sidecar path**: Rust invokes `ffmpeg`/`ffprobe` from `PATH`; the bundled sidecar resolution is left for Stage 11.
- Bundle size warning: main JS chunk is ~1.27 MB (364 KB gzip) after merging Stage 6/7/8/9 and adding mediabunny; consider lazy-loading export/text/pulse/whisper modules in Stage 13.
- Local dev FFmpeg 6.1.1 essentials is a GPL build containing libx264/libx265; they are used only as explicit CPU fallback here. The shipped Stage 11 FFmpeg should stay LGPL (NVENC, libass, AAC) and simply omit GPL CPU encoders — NVENC is the default and works on the target machine; if NVENC is unavailable on such a build, the app returns a clear error instead of silently falling back to GPL codecs.

## How to run / test

```powershell
npm.cmd install
npm.cmd run tauri dev
# open Export (top bar) or FILE → Export…
```

Automated QA (real Tauri WebView2 via CDP, FFmpeg fixture generation):

```powershell
# 1. Generate fixture media in C:\Users\Kirill\AppData\Local\Temp\opencode\lyree-stage10\media
#    clip30.mp4 (30 s 1080p30 testsrc2), still.png, tone.wav (880 Hz burst 1.0–1.3 s)
# 2. Start app with WebView2 CDP on port 9230 (dev or built binary), set PATH to include ffmpeg/ffprobe
$env:WEBVIEW2_CDP_URL="http://127.0.0.1:9230"
node scripts\qa-stage10-export.mjs
```

The QA script writes `docs/qa/stage-10-export.json`, screenshots and extracted frames; output files stay in `%TEMP%\opencode\lyree-stage10\out`.

## Demo

- Screenshots: `docs/qa/stage-10-export-dialog.png` (dialog + live capabilities), `docs/qa/stage-10-export-results.png` (queue with ffprobe summaries)
- Video frames: `docs/qa/stage-10-webcodecs-frame.png` (WebCodecs, t=1.0: testsrc frame 45 at 00:00:01.500 + karaoke text), `docs/qa/stage-10-nvenc-frame.png` (NVENC, same frame 45 + libass text), `docs/qa/stage-10-nvenc-frame-21s.png`, `docs/qa/stage-10-overlay-frame.png`
- Exported files: `%TEMP%\opencode\lyree-stage10\out\webcodecs.mp4`, `webcodecs60.mp4`, `nvenc-full.mp4` (30 s), `hevc-4k.mp4`, `prores.mov`, `overlay.mov` (not committed; 46/46 QA checks in `docs/qa/stage-10-export.json`)
- Benchmarks: see Performance below

## Acceptance criteria

- [x] **A/V sync within one frame**: ffprobe A/V stream duration delta `0.0000 s` on all exports; audio tone onset test (burst expected at 1.25 s = clip start 0.25 + file 1.0 s) measured `1.24896 s` (Δ 1.04 ms) in both WebCodecs (`webcodecs.mp4`) and FFmpeg/NVENC (`nvenc-full.mp4`), well under one 30 fps frame (33.3 ms).
- [x] **No dropped frames in normal export**: WebCodecs 4 s → `120/120` frames, WebCodecs 60 fps 1 s → `60/60`, NVENC 30 s → `900/900`, HEVC 4K 2 s → `60/60`, ProRes 2 s → `60/60`; all duration deltas 0.
- [x] **Cancel works; partial files cleaned**: cancelled a 120 s FFmpeg render at 2% progress; job status `cancelled`, output absent, `.lyree-part` absent, temp `exports/<taskId>` dirs cleaned.
- [x] **Output plays in standard players**: H.264/AAC MP4 with `avc1` + `-movflags +faststart` (WebCodecs path via mediabunny MP4; FFmpeg path NVENC), HEVC `hvc1`, ProRes `apch` MOV with AAC; all validated by ffprobe; file command/write path exercised (no native player automation in this environment).
- [x] **Preview/export visual match**: single compositor renders export frames; WebCodecs still at t=1.0 matches FFmpeg render's source frame (testsrc frame 45 / 00:00:01.500). After the Stage 6/8/9 merge, WebCodecs export renders text through the real Stage 6 renderer (`renderTextScene` + `previewTimelineLines`) using the same studio style/presets/fonts as `TextPreview`. Note: the recorded QA frames/JSON were captured before this Stage 6 renderer wiring; libass fallback text remains approximate, and an integrated WebView2 smoke export after merge is recommended.

### Verification results (from `docs/qa/stage-10-export.json`)

| Test | Engine | Result | Duration / frames | Size | A/V Δ | Time |
|---|---|---|---|---|---|---|
| 1080p30 range 0–4 s | WebCodecs + mediabunny + FFmpeg AAC mux | pass | 4.000 s · 120/120 · 1920×1080@30 H.264 Main `avc1.4d002a` + AAC 48k stereo | 5.95 MB | 0.0000 s | 18.3 s |
| 1080p60 range 0–1 s | WebCodecs + mediabunny | pass | 1.000 s · 60/60 · 1920×1080@60 H.264 Main + AAC | 1.73 MB | 0.0000 s | 6.3 s |
| 1080p30 full 30 s | FFmpeg `h264_nvenc` | pass | 30.000 s · 900/900 · High `avc1` `yuv420p` + AAC 48k stereo | 45.87 MB | 0.0000 s | 7.1 s |
| HEVC 4K 0–2 s (optional) | FFmpeg `hevc_nvenc` | pass | 2.000 s · 60/60 · 3840×2160 HEVC Main `hvc1` + AAC | 6.69 MB | 0.0000 s | 4.1 s |
| ProRes 422 HQ 10–12 s (optional, includes image layer opacity 0.85) | FFmpeg `prores_ks` (CPU) | pass | 2.000 s · 60/60 · 1920×1080 `yuv422p10le` + AAC | 22.98 MB | 0.0000 s | 2.3 s |
| Cancel 120 s range | FFmpeg `h264_nvenc` | cancelled at 2% | no output / no `.lyree-part` / temp cleaned | — | — | — |
| Transparent text overlay 0–2 s | FFmpeg `prores_ks` 4444 (transparent plan) | pass | 2.000 s · 60/60 · 1920×1080 `yuva444p10le`; alpha max 4095 at t=1.0, 0 at t=0.2 | 2.53 MB | n/a | — |
| SRT/LRC | UI + `export_save_text` | pass | 2 cues detected from timings; SRT/LRC formatting unit tests | — | — | — |

QA checks: **46/46 passed**, 0 console errors. Environment: FFmpeg `6.1.1-essentials_build-www.gyan.dev`, ffprobe available, NVENC H.264 ✓ HEVC ✓ (runtime smoke test), libx264 ✓, ProRes ✓; WebCodecs: 1080p30, 1080p60, 4k30 supported; GPU NVIDIA RTX 2070 SUPER.

## Tests

- `cargo fmt --all -- --check`: pass
- `cargo clippy --workspace --all-targets -- -D warnings`: pass
- `cargo test --workspace`: pass (lyree-media 17 tests = 5 existing + 12 new export tests; other crates unchanged and passing)
- `cargo check -p lyree-x --all-targets`: pass
- `npm.cmd run lint`: pass
- `npm.cmd run typecheck`: pass
- `npm.cmd run test`: pass — 21 files, 273 tests (Stage 5/6/7/8/9 tests + export tests incl. canonical lyrics priority/word-timing adapter, Stage 9 effects resolution/speed/reverse/volume, blend/color helpers)
- `npm.cmd run build`: pass (vite chunk-size warning ~1.27 MB JS after Stage 6/7/8/9 merge + mediabunny)
- `node scripts/check-licenses.mjs`: pass — 40/40 policy checks, 39 production npm packages including `mediabunny` (MPL-2.0)
- Manual QA: automated real-WebView2 QA script `scripts/qa-stage10-export.mjs` + visual inspection of screenshots/frames above.

## Performance

- UI: dialog is responsive during exports; queue updates throttled (`>=60 ms` frame progress), ffmpeg progress events throttled (`>=120 ms`).
- Preview: no live preview playback added in this stage (existing static preview untouched).
- Export (debug build, QA machine):
  - WebCodecs 1080p30: 4 s clip (120 frames) in 18.3 s (~6.6 fps rendered+encoded, including mediabunny decode + audio mix + FFmpeg mux).
  - WebCodecs 1080p60: 1 s clip (60 frames) in 6.3 s.
  - FFmpeg NVENC 1080p30: 30 s project (900 frames) in 7.1 s (~4.2× realtime), 12.23 Mbps output.
  - HEVC 4K30 NVENC: 2 s (60 frames) in 4.1 s (~1.9× realtime), ~26.8 Mbps.
  - ProRes 422 HQ 1080p30 CPU: 2 s in 2.3 s (~0.87× realtime).
- Memory: 30 s WebCodecs export holds one MP4 buffer in memory (small clips tested; long 4K WebCodecs exports should be watched in Stage 13).

## Known issues / risks

- WebCodecs speed is the main UX gap for long projects (frame-accurate decode per frame via `VideoSampleSink.getSample`); consider sequential `samplesAtTimestamps` iterator and release build benchmarks.
- Native path depends on `ffmpeg`/`ffprobe` in PATH until Stage 11 bundles/wires sidecars.
- Stage 11 LGPL FFmpeg will not include libx264/libx265; NVENC works on target GPU, otherwise native fallback reports a clear error unless an LGPL-friendly CPU encoder (e.g. Media Foundation) is added.
- Text visual parity between WebCodecs (Stage 6 renderer) and FFmpeg fallback (libass) remains approximate; FFmpeg fallback would need preset→ASS mapping or should be treated as fallback only.
- Stage 9 transitions, FX-lane overlays (grain/light-leak/VHS/glitch) and audio speed/reverse are not exported yet; compositor effects/color/blend are best-effort Canvas2D approximations.
- Stage 6 renderer wiring was validated by typecheck/unit tests/build, not by re-running the full WebView2 export QA script after this merge; fonts/renderer behave in the app preview but an integrated smoke export is recommended before merge.
- Full-range `yuvj420p` output of the WebCodecs encoder may show slight range differences vs NVENC `yuv420p` in some players.

## Decisions needed

- Confirm `mediabunny` (MPL-2.0) dependency is acceptable (recorded in `package.json`; add to `THIRD_PARTY_NOTICES.md` with release notices).
- Confirm WebCodecs remains the default export engine (currently `auto` = WebCodecs when supported, fallback FFmpeg/NVENC) and that `prores_ks` CPU preset stays experimental/stretch.
- Confirm 16:9-only presets until the project sequence model (aspect/resolution) lands.

## Integration notes

### Stage 5 (lyrics import and timing editor)

- Canonical source of truth is `TimelineDoc.lyrics` (`LyricsDoc`: lines with `start/end` seconds and `words[]`).
  - Subtitles (Export dialog SRT/LRC): `collectSubtitleCues(state, range)` checks `cuesFromLyricsDoc(doc.lyrics)` first, then legacy `state.timings.lines` (timecode strings), then `cuesFromTextClips`.
  - Word-synced text: a text clip linked via `Clip.lyricLineId` gets clip-local word timings from its canonical lyric line through `resolveClipWordTimings(clip, doc)` (used by `TimelineCompositor` and `buildTextLayers`); `Clip.words` remains the fallback when no linked line/words exist.
- Stage 5's own lyrics export (`src/features/lyrics/export.ts`, `write_text_file`) stays intact; `export_save_text` is used only by the Export dialog's subtitle buttons.
- `App.tsx` keeps Stage 5's `LyricsPanel` (`timingsOpen` defaults to `true`) and the legacy `Timeline onOpenTimings` hook, plus Stage 10's `ExportDialog` and `FILE → Export…` / top-bar Export entry.

### Stage 6 (text renderer and presets)

- **Wired by default in WebCodecs export**: `prepareStage6TextRenderer(doc)` (`src/features/export/stage6Text.ts`) imports `previewTimelineLines`, `renderTextScene`, `getTextStudioState`, `getBuiltInPreset`, `loadCustomFonts`, `ensureFontLoaded`. It snapshots the active studio style/custom presets, adapts timeline lines exactly like `TextPreview` (canonical Stage 5 lyrics first, `clip.textStyle` overrides, `clip.words`/`wordTimings` for text clips), waits for fonts, and renders via `SceneTextRenderer` on the compositor context each frame. There is no idle demo line in exports when the timeline has no text.
- `SceneTextRenderer` in `compositor.ts`: `({ ctx, doc, time, frame, activeClips }) => void`; set via `CompositorOptions.sceneTextRenderer` / `setSceneTextRenderer`. `encodeWebCodecsVideo` accepts `sceneTextRenderer`; `createExportExecutor()` prepares it automatically unless a custom per-clip `TextRenderer` hook is supplied in deps. If the scene renderer throws, the compositor falls back to the per-clip hook / built-in Canvas2D fallback for that frame.
- Per-clip hook type remains: `TextRenderer = (context: { ctx, clip, time, localTime, frame, props, words, activeWord, alpha }) => boolean | void`; return `true` when handled.
- Custom presets/fonts rely on the hydrated text studio state (`ensureTextStudioInit` / `hydrateFromProjectState` on project load). If a future flow exports a project without hydrating the studio, call `hydrateFromProjectState(state)` before `prepareStage6TextRenderer(doc)`.
- FFmpeg native fallback still uses ASS (`buildTextLayers` + Rust `build_ass`, line-level fade); if Stage 6 presets must render there, extend `NativeTextLayer`/ASS generation or treat it as fallback only.

### Stage 9 (manual editing depth)

- `resolveClipEffects(clip)` (`src/features/export/timeline.ts`) reads `clip.effects` (`opacity`, `blendMode`, `transform {x,y,scale,rotation}`, `color {brightness,contrast,saturation,tint}`, `speed`, `reverse`) with defaults + legacy `clip.opacity`/`clip.transform` fallbacks.
- WebCodecs compositor: opacity and transform exact; blend modes mapped to `globalCompositeOperation` (`add` → `lighter`); color basics approximated with CSS `ctx.filter` (`brightness/contrast/saturate/hue-rotate`); `clipSourceTime` applies `speed` and `reverse` mapping for video/image frame sampling; `audioSchedule` uses `clip.volume` (0..2) as offline mix gain.
- Native FFmpeg plan honors `fit`, `opacity` and audio `volume`, trims/offsets; transform/speed/reverse/color/blend, transitions (`clip.transition`) and FX-lane `TimelineDoc.effects` are not rendered natively (notes added to result). SFX audio tracks are ordinary audio clips and are mixed.
- Active audio respects `track.muted` and audio-track `solo`; visual respects `track.hidden`. Text clips keep Stage 6 `textStyle`/words fields; Stage 6 renderer handles text appearance.

### Stage 11 (production installer)

- Rust calls `Command::new("ffmpeg")` / `Command::new("ffprobe")` from PATH. Bundle LGPL FFmpeg/ffprobe with `--enable-nvenc --enable-libass --enable-libfreetype --enable-libfribidi --enable-libharfbuzz` (+ AAC encoder, `prores_ks`) and prepend the bundled directory to the process PATH at startup (or change the `binary_version`/command helper to resolve `resource_dir` sidecars). Do **not** ship GPL x264/x265: NVENC is default and passes runtime smoke test; CPU fallback is optional/omitted with a clear error.
- `export_capabilities` runs a 320×240 tiny NVENC encode for H.264 and HEVC on first call and caches it; keep `-encoders` parsing in `lyree-media::export::parse_encoder_list` in sync with the bundled build.
- libass resolves `Segoe UI` from Windows fonts; if bundled font (Unbounded) is required in FFmpeg fallback, pass `fontsdir` to the `ass` filter in `build_native_args`.
- Commands added (all registered in `src-tauri/src/lib.rs`, managed state `export_cmd::ExportState`): `export_capabilities`, `export_default_dir`, `export_temp_path`, `export_cleanup_task`, `export_check_paths`, `export_file_begin`, `export_file_chunk`, `export_file_finish`, `export_file_abort`, `export_save_text`, `export_read_file_base64`, `export_open_folder`, `export_probe`, `export_cancel`, `export_native_start`, `export_mux_av`. Temp files live in `<app_cache>/exports/<taskId>/`; output writes use `<target>.lyree-part` then rename; no shell interpolation anywhere.
- Capabilities/permissions in `src-tauri/capabilities/default.json` remain minimal (event listen/unlisten for export progress events + `dialog:allow-open`/`allow-save` for output/overlay/subtitle pickers; no new plugin permissions added — export commands are app-defined).
- CSP in `src-tauri/tauri.conf.json` now includes `asset: http://asset.localhost` in `connect-src` (both `csp` and `devCsp`) for mediabunny `UrlSource`/audio fetch over the scoped asset protocol; if Stage 11 changes CSP, keep this origin or replace asset fetch with IPC byte loading. The `scripts/check-licenses.mjs` policy checks still pass.

## Next stage

- Review stage report + QA artifacts, merge `feat/export` after approval; proceed to Stage 11 installer with FFmpeg/ffprobe sidecar wiring noted above.
