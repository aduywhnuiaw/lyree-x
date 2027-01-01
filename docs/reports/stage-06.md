# Stage 06 — Text renderer and presets

Status: ready for review
Branch: `feat/text-presets` (rebased onto `origin/feat/lyrics-timing` `1f0bdb9`: Stage 5 + security baseline)
PR: pending
Date: 2026-01-02

## What was done
- **Text model & types** (`src/features/text/types.ts`): full `TextStyle` (family, weight, italic, size in 1080p design px, uppercase, tracking, line height, fill + gradient, active karaoke fill, stroke, shadow, glow, alignment, X/Y anchor, max width, rotation, auto-fit, line wrap, animation, duration, lead-in, lead-out, karaoke mode, glitch seed, per-word overrides) and simple renderer input types `{ text, start, end, words?: { text, start, end }[] }` (`TextLineTiming`, `TextWordTiming`, absolute seconds).
- **Pure layout engine** (`layout.ts`): word tokenizer, paragraph/newline handling, greedy word wrap, binary-search auto-fit constrained by both width and the vertical budget around the anchor, injectable measurement so all logic is DOM-free and unit-tested.
- **Timing & animation math** (`timing.ts`, `animations.ts`): lead-in/out envelope, karaoke wipe/fill fractions + active-word pulse, typewriter character reveal, glitch entrance/word-start burst strength, deterministic hash/easings, and line/word animation states for `fade`, `slide`, `pop`, `typewriter`, `karaoke`, `bounce`, `glitch` (+ `none`), with reduced-motion fallbacks. Word-level animations run on word timings; typewriter reveals chars inside each word's own time window.
- **Canvas2D renderer** (`renderer.ts`): transparent 1920×1080 (project-resolution) overlay scaled by frame height; multiple crisp paint passes for gradient/solid fill, stroke, shadow and glow; per-word override color, active color, gradient, scale, weight and rotation; karaoke clip wipe/fill with active fill gradient and subtle active-word pulse; typewriter caret; glitch RGB-split additive ghosts + horizontal slice bands; multi-row blocks and stacking of simultaneous lines clamped to 5 % frame margins. Offscreen measurement with a 160-entry LRU layout cache keyed by font epoch (so fallback metrics are never reused after a webfont loads); invisible clips are skipped before layout.
- **Presets** (`presets.ts`): 8 built-ins — reference-inspired: **Kinetic Stack** (pop, Unbounded), **Neon Karaoke** (karaoke wipe + glow + gradient), **Editorial Serif** (Playfair Display, slide, vertical gradient), **Broadcast Glitch** (Oswald, glitch bursts); base: **Karaoke** (bottom wipe), **Clean Caption** (IBM Plex Sans, fade), **Handwritten** (Caveat, bounce, tilt), **Mono Typewriter** (IBM Plex Mono, typewriter + caret). Versioned JSON exchange format `{ kind: "lyree-x.text-preset", version: 1, exportedAt, preset }`; sanitizer clamps ranges, validates enums/colors, drops unknown fields; custom presets are saved in project state (`text.customPresets`), export/import write/read `.lyree-text.json` via native dialogs + shared `write_text_file` / `read_text_file` commands (browser fallback: Blob download / file input).
- **Fonts** (`fonts.ts`, `fontAssets.ts`): bundled OFL `@fontsource` families with Cyrillic + Latin — IBM Plex Sans, IBM Plex Mono, Unbounded plus content starter set Oswald, Caveat, Playfair Display (listed in `THIRD_PARTY_NOTICES.md`). Font manager lists category, weights, license and live "Яа" preview; custom font import copies a file into app data (`%LOCALAPPDATA%\com.lyreex.app\fonts` via Tauri; IndexedDB in the browser preview), registers a `FontFace` from raw IPC bytes (`read_custom_font` → `tauri::ipc::Response` → `ArrayBuffer`, since the production CSP restricts `font-src` to `'self' data:`), persists across reloads, and can be deleted. Cyrillic rendering verified for built-in and imported fonts.
- **Inspector Text tab** (`TextInspector.tsx`, Russian UI): preset picker with dirty badge, save-as / import / export / delete custom preset; text editor for a Stage 5 lyric line, a timeline text clip, or the demo line (committed on blur/Ctrl+Enter); word chips + per-word color/active color/scale override editor; font family, weight, size, tracking, line height, italic, uppercase; collapsible font manager; fill + gradient; active karaoke fill; stroke, shadow, glow with toggles and full sliders; alignment segmented control; X/Y, max width, rotation, auto-fit, wrap, safe zones; animation type, karaoke mode, duration, lead-in and lead-out.
- **Preview** (`TextPreview.tsx`): canvas layer inside the preview frame driven by a `requestAnimationFrame` loop reading a lightweight timeline bridge (`bridge.ts`) and studio refs — no React re-render per frame; adapted lines are cached per doc/external revision; footer timecode and bar/section label updated with `textContent`; safe-zone overlay toggle; idle demo line with per-animation posed frame when there are no lyrics or text clips; reduced-motion support; project resolution/aspect applied through CSS variables from optional project `sequence` (16:9 / 1920×1080 default).
- **Stage 5 integration (rebased branch)**:
  - Preview line precedence: explicit external lines (`setExternalLyricLines`) → canonical `TimelineDoc.lyrics` (Stage 5 `LyricsDoc`, absolute seconds via `lyricDocLines` / `previewTimelineLines`) → timeline text clips → idle demo line. No duplicate rendering logic: both sources become `TextLineTiming[]`.
  - Multi-token lyric words (e.g. «в ночь») are split proportionally into token timings; a lyric line linked to a text clip inherits `clip.textStyle` as its preset override (`previewTimelineLines`).
  - Inspector lists Stage 5 lyric lines («Строка lyrics») when lyrics exist and edits them through `lyree:lyric-line-update`: Timeline retimes the line's words proportionally within the existing line window (keeping word ids) via `withUpdatedLyricLineText`, applies it through `applyLyrics` as one undoable commit, and syncs linked text clips. Unlinked text clips still use `lyree:text-clip-update`; demo text falls back to the studio store.
  - Timeline edits from the inspector remain one undoable commit each; selecting/editing in the Stage 5 panel continues to update the preview live because lyrics live inside `TimelineDoc` and bump its revision.
- **Timeline integration** (additive): `Timeline` publishes doc, playhead and playing state through `bridge.ts`; `Clip` gained optional `words`, `wordTimings` (relative to `clip.start`) and `textStyle` fields alongside Stage 5's `lyricLineId`.
- **Rust commands** (`src-tauri/src/lib.rs`): Stage 5's `write_text_file` is kept once (shared by lyrics export and text presets, comment updated); added `read_text_file` (2 MB limit), `list_custom_fonts`, `import_custom_font` (extension allowlist, 24 MB limit, sanitized filename), `read_custom_font` (raw bytes), `delete_custom_font`, plus a unit test for font filename sanitization/path traversal/Cyrillic names. Duplicate `write_text_file`/handler entries from the cherry-pick were removed.
- **Tests**: 4 new Stage 6 suites (`presets.test.ts` 15, `timing.test.ts` 26, `layout.test.ts` 11, `adapter.test.ts` 17 = 69 tests) covering preset validation/serialization/round-trips, envelope/karaoke/typewriter/glitch math, layout wrap/auto-fit, clip/canonical/stored-timing/`LyricsDoc` adapters and preview precedence.
- **QA**: Playwright script `scripts/qa-stage6-text.mjs` + evidence under `docs/qa/stage-6-*` (screenshots, `stage-6-report.json`, exported preset JSON), now including a Stage 5 lyrics integration scenario.

## What was not done
- Manual QA inside the running Tauri desktop window (native font/preset dialogs) — browser QA uses the same frontend with file-input/download fallbacks; Rust side was checked by cargo, not clicked through in WebView2.
- A UI for changing project resolution/aspect — the store reads optional `state.sequence` and applies it, otherwise 1920×1080 / 16:9 is used.
- Inspector controls for override weight/rotation/gradient are not exposed (supported by the model, renderer and JSON import); per-word inspector exposes color, active color and scale.
- Per-line preset overrides are not stored inside the Stage 5 lyrics schema (no style field there yet); they are read from a linked clip's `textStyle` or the active studio style.
- Independent positioning for simultaneous stacked lines: lines sharing the same anchor are stacked around it; different anchors render at their own positions.
- Whisper (7), Pulse (8), export (10) — out of scope.

## How to run / test
- `npm.cmd install`
- `npm.cmd run lint`
- `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- `npm.cmd run check:licenses`
- `scripts\cargo-env.cmd fmt --check`
- `scripts\cargo-env.cmd clippy -p lyree-x --all-targets -- -D warnings`
- `scripts\cargo-env.cmd test -p lyree-x`
- Browser QA: `npm.cmd run dev -- --host 127.0.0.1 --port 1431`, then in another shell
  `$env:LYREE_URL="http://127.0.0.1:1431/"; node scripts\qa-stage6-text.mjs`

### Stage 5 integration notes
- Renderer input is `TextLineTiming` / `TextWordTiming` in `src/features/text/types.ts` (absolute seconds).
- Primary path (implemented): Stage 5 `TimelineDoc.lyrics.lines` (`{ id, text, start, end, words: [{ id, text, start, end }] }`) are mapped directly by `lyricDocLines()`; `previewTimelineLines(doc)` mirrors preview precedence and attaches `styleId` from a linked clip's `textStyle`.
- Fallback paths kept: timeline text clips (`clip.text` + optional `clip.words` / `clip.wordTimings` relative to `clip.start`, synthesized timings if absent) and explicit external lines (`setExternalLyricLines(lyricLinesFromCanonical(...))` / `lyricLinesFromStoredTimings(...)` for legacy `timings.lines` timecode strings).
- Inspector edits: `lyree:lyric-line-update` `{ lineId, text }` for lyric lines, `lyree:text-clip-update` `{ clipId, text?, textStyle? }` for clips; Timeline applies each as one undoable commit, and edits to a lyric line also sync its linked clip text/name/range.

## Demo
- Screenshots (in `docs/qa/`):
  - First screen / kinetic preset: `stage-6-kinetic.png`, `stage-6-final-shell.png`
  - Preset gallery (posed demo line): `stage-6-frame-kinetic.png`, `stage-6-frame-neon.png`, `stage-6-frame-editorial.png`, `stage-6-frame-broadcast.png`, `stage-6-frame-karaoke.png`, `stage-6-frame-clean.png`, `stage-6-frame-handwritten.png`, `stage-6-frame-typewriter.png`
  - Zoomed quality crops: `stage-6-karaoke-zoom.png`, `stage-6-neon-zoom.png`
  - Inspector / custom style: `stage-6-custom-style.png`, `stage-6-custom-frame.png`, `stage-6-word-override.png`, `stage-6-custom-preset-inspector.png`
  - Fonts: `stage-6-custom-font.png`, `stage-6-font-manager.png`
  - Timeline word sync: `stage-6-sync-karaoke-1.png`, `stage-6-sync-karaoke-2.png`, `stage-6-sync-karaoke-3.png`, `stage-6-sync-pop-1.png`, `stage-6-sync-pop-2.png`, `stage-6-sync-typewriter.png`, `stage-6-sync-glitch.png`
  - Stage 5 lyrics integration: `stage-6-lyrics-panel.png` (lyrics panel + linked clip + karaoke preview), `stage-6-lyrics-karaoke.png` (linked clip `textStyle` override), `stage-6-lyrics-pop.png` (active studio style on the second lyric line), `stage-6-lyrics-edited.png` (inspector text edit retimes the lyric line and syncs the linked clip)
  - Multi-line, wrap and auto-fit: `stage-6-multiline-stack.png`, `stage-6-wrap.png`, `stage-6-autofit-single.png`
  - Reduced motion: `stage-6-reduced-motion.png`
- Video: n/a for this stage (preview is interactive).
- Exported file: `docs/qa/stage-6-preset-export.json` (round-tripped through import in QA).
- QA log: `docs/qa/stage-6-report.json` (all assertions and measurements from the Playwright run).
- Benchmarks (see below).

## Acceptance criteria
- [x] Text crisp at 1080p — canvas backing store 1920×1080, direct vector fills; zoomed pixel crops (`stage-6-karaoke-zoom.png`, `stage-6-neon-zoom.png`).
- [x] Word animations sync to word timings — karaoke wipe, pop, typewriter and glitch frames captured at exact scrubbed times; same renderer consumes Stage 5 `LyricsDoc` word timings; pure timing/animation tests.
- [x] 60 fps preview — rAF loop + offscreen measurement + layout cache + cached clip/lyrics adaptation; renderer CPU 0.14–0.25 ms per 1080p frame; fresh-page playback 69.3 fps average / 78 fps best in headless Edge (RTX 2070 SUPER, uncapped rAF; the app is vsync-capped at 60).
- [x] Fonts render Cyrillic correctly — Unbounded, IBM Plex Sans/Mono, Oswald, Caveat, Playfair Display and an imported custom font render Russian text.
- [ ] User approves the text look — pending review.

## Tests
- `npm.cmd run lint`: passed
- `npm.cmd run typecheck`: passed
- `npm.cmd run test`: passed (120 tests in 9 files; 69 new Stage 6 tests; Stage 5 suites included)
- `npm.cmd run build`: passed
- `npm.cmd run check:licenses`: passed (40 policy checks, 39 npm production packages)
- `cargo fmt --all --check`: passed
- `cargo clippy -p lyree-x --all-targets -- -D warnings`: passed
- `cargo test -p lyree-x`: passed (1 Rust unit test: font path sanitization/Cyrillic; doc-tests 0)
- Manual QA: Playwright on Edge (1440×900) — see `docs/qa/stage-6-report.json`; no console/page errors.

## Performance
- UI: style/preset edits re-render the inspector and restart the preview loop; playback does not re-render the preview React tree.
- Preview: 1920×1080 canvas; per-frame work = one active line layout lookup (cached) + 1–2 words painting; adapted lines cached by doc/external revision (lyrics and clips); invisible lines skipped before layout; rAF loop skips redraw when time/fonts/style are unchanged.
- Renderer CPU benchmark (90 frames, 1920×1080, 7 words): Karaoke 0.20 ms/frame, Neon 0.25 ms/frame, Broadcast 0.18 ms/frame, Kinetic 0.14 ms/frame.
- Playback rAF (headless Edge, fresh page, 1440×900, RTX 2070 SUPER via ANGLE/D3D11): 78 / 70.2 / 59.7 fps over three 1.2 s windows while playing the neon karaoke line (avg 69.3 fps; uncapped headless rAF; concurrent cargo builds from parallel worktrees were running during QA, so numbers fluctuate; the desktop window is vsync-capped to 60).
- QA `playback-fps` in the long-lived page after screenshot/font churn measured lower due to test-browser state; the isolated fresh-page run is the representative number. Canvas-hidden baseline on a fresh page was not slower, i.e. the preview layer is not the bottleneck.
- Export: n/a.
- Memory: layout cache capped at 160 entries; no per-frame allocations beyond placements array for the active line.

## Known issues / risks
- The Stage 5 lyrics/timing panel opens by default and takes `clamp(236px, 29vh, 256px)` under the preview, which shrinks the 16:9 preview frame to ~355×200 CSS at 1440×900; collapsing it via its chevron restores the full ~708×400 preview. Stage 6 QA screenshots close the panel for gallery shots and include merged-shell shots with it open.
- The production CSP (`font-src 'self' data:`) blocks asset-protocol font URLs; custom fonts therefore load through the `read_custom_font` IPC command returning raw bytes (`tauri::ipc::Response`). This is intentional and keeps the security baseline unchanged.
- Custom fonts are referenced by their `LXCustom_*` family alias; opening a project on another machine without the font falls back to IBM Plex Sans until the font is imported.
- Custom font faces are registered with weight range `100 900`; static single-weight font files may be synthetically emboldened in WebView2.
- Headless rAF FPS depends on machine load (parallel cargo builds during QA); renderer CPU cost is well under one millisecond.
- Preview transport in the shell top preview card remains decorative; playback is controlled by the timeline transport (as after Stage 4).
- Text state autosave is debounced 220 ms; flushed on project switches, saves and window close, but a hard crash inside that window may lose the last style tweak.
- Project resolution/aspect comes from optional `state.sequence`; existing projects default to 1920×1080 / 16:9.
- Editing a linked lyric line's text from the Text inspector redistributes that line's word timings proportionally (word ids preserved where possible); it is intended for text fixes, while detailed timing edits belong in the Lyrics panel.

## Decisions needed
- Should user presets live only in the project (current) or also in a global app preset library (with export/import already supported)?
- Should the Stage 5 lyrics schema gain optional per-line style ids (current override comes from a linked clip's `textStyle`)?
- Confirm default 1920×1080 / 16:9 when `sequence` is absent, and where project aspect is edited later.

## Next stage
- Stage 6 visual approval; then Stage 7 Whisper / Stage 8 Pulse after approval. Stage 5 lyrics now drive the preview directly through `TimelineDoc.lyrics`.
