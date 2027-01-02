# Integrated QA — cross-stage smoke on current `main` (Stages 1–12)

Date: 2027-01-02
Branch: `test/integrated-qa` (QA on `main` `dad7a56`, after all merges incl. Stage 13 docs)
Platform: Windows, Tauri 2 dev app, WebView2 over CDP, viewport 1440×900 @ DPR 1.
Automation: `node scripts/qa-integrated.mjs` — repeatable functional smoke in the real Tauri window (Playwright over CDP, `playwright-core`).

Result:
- **45/45 checks passed, 0 failed, 0 console errors, 0 page errors, 0 CSP violations, baseline restored, exit code 0.**
- **No integrated regressions found** after all merges: launch/Settings/Tab focus, Stage 4 analysis → Stage 5 lyrics import/edit → Stage 6 text preview/style → Stage 7 Whisper dialog → Stage 8 Pulse draft + undo/redo → Stage 9 Clip inspector + tools/loop → Stage 10 export (real NVENC export + cancel cleanup) → persistence/roundtrip/reload.
- **1 finding (minor, pre-existing Stage 9 behavior, not a merge regression):** setting a transition with overlap on a generated draft moves only the next clip earlier and leaves a 0.3 s gap after it on the Video lane — see [Finding INT-1](#finding-int-1-minor--stage-9-transition-overlap-leaves-a-gap-after-the-overlapped-in-clip).
- 10 screenshots saved: `docs/qa/integrated-*.png`.

## Method

- **Isolated dev instance.** To avoid touching any other worktree's app state or occupied ports, the QA worktree ran `scripts\tauri.cmd dev --config %TEMP%\opencode\integrated-qa\tauri.dev-override.json` with:
  - `identifier = com.lyreex.app.qaintegrated` → isolated data dir `C:\Users\Kirill\AppData\Local\com.lyreex.app.qaintegrated`;
  - `build.beforeDevCommand = npm.cmd run dev -- --port 1430 --strictPort`, `devUrl = http://localhost:1430`, dev CSP extended for `1430/1431`;
  - `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` → CDP `http://127.0.0.1:9222` (override with `LYREE_QA_CDP`);
  - `LYREE_MODELS_DIR=%LOCALAPPDATA%\com.lyreex.app\models` → read-only reuse of the existing `ggml-tiny.bin` (78 MB) from earlier QA; **no model download**;
  - `PATH` prefixed with `D:\.cargo\bin;C:\Users\Kirill\bin` (Rust + FFmpeg 6.1.1 / ffprobe 4.0.2).
  - Rust dev build from a fresh target took 5m 12s; the override file lives in temp, not in the repo.
- **Media fixtures** (temp, not committed): `%TEMP%\opencode\integrated-qa\integrated-test.mp4` — synthetic 10 s 1280×720@30 `testsrc2` + 440 Hz `sine`, encoded with `h264_nvenc` + `aac` (script regenerates it with NVENC, falling back to `libx264`, if missing); audio track `%TEMP%\opencode\stage4-qa\tracks\electronic-128.wav` (30 s, 22.05 kHz mono synthetic 128 BPM track from Stage 4 QA; script synthesizes an equivalent 128 BPM click track if missing).
- **Setup pattern.** `import_media([video, audio])` → `save_project_state` with a synthetic project (Video clip `clip-qa-video` 0–10 s on Video lane, Audio clip `clip-qa-audio` 0–30 s on Audio lane, tracks Text/Video/Audio/SFX, zoom 36, snap off, 30 fps, BPM 120, no lyrics) → page reload → wait for clips/lyrics panel.
- **Baseline.** The app's initial project state was saved to `…\com.lyreex.app.qaintegrated\projects\Integrated QA Baseline.lyrx` (empty: media 0, clips 0, timeline present) and restored in `finally`; verified and baseline file removed.
- **DOM interaction.** Real clicks/drags/keyboard via Playwright (`setInputFiles` for the lyrics JSON sample `docs/samples/stage5-lyrics.json`); range sliders driven via native value setter + `input`/`change` + `pointerup`/`keyup` events so the app's live-edit `begin/end` handlers commit exactly one undo step. Independent `ffprobe` run from Node on the exported file.
- **Full result JSON** (all observed values, checks, errors, CSP events) is written to `%QA_ROOT%\integrated-qa-result.json` (`QA_ROOT` defaults to `%TEMP%\opencode\integrated-qa`); it is a run artifact, not committed.

## Checklist results

| # | Item | Status | Evidence (observed) |
|---|---|---|---|
| 1 | Launch under CSP, shell loads, Settings rail → `SettingsPanel` v0.0.1 + updater unconfigured, Tab focus probe | **PASS** | App at `http://localhost:1430/`, `app_info.version = "0.0.1"`, Tauri internals present. Shell `.app-shell` + topbar + rail (7 items) + preview + timeline + inspector + lyrics panel all present. 0 console errors, 0 page errors, 0 `securitypolicyviolation` events across initial reload + 4 further reloads. Settings rail: heading «Настройки», version `v0.0.1`, badge `Stable`, status «Обновления не настроены в этой сборке.», reason note, «Проверить обновления» disabled; `updater_info` → `{configured:false, currentVersion:"0.0.1", endpoint:"https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json", reason:"В эту сборку не встроен публичный ключ подписи обновлений (plugins.updater.pubkey)."}`. Tab probe: 8 Tab presses → 8 unique focus stops, all in viewport, all with `outline: solid 2px` focus ring. Baseline saved (`isolatedDataDir: true`, hadState: empty). |
| 2 | Synthetic project: 10 s test video + 30 s `electronic-128.wav` on Video/Audio lanes | **PASS** | `import_media` → video `integrated-test.mp4` 1280×720@30, 10 s, thumbnail + 3 filmstrip frames (id `media-12cb023bb15a1314`); audio `electronic-128.wav` 30 s, 160 waveform points (id `media-1b77fb73c4a94cbf`). After reload: Video clip `clip-qa-video` 0–10 s and Audio clip `clip-qa-audio` 0–30 s rendered (1 video, 1 audio), media pool size 2. |
| 3 | Stage 4: «Анализ» → BPM ≈ 128, good confidence, section bands/energy curve, Tempo menu portal + offset field | **PASS** | Analysis finished in 1104 ms cold (300 ms warm cached in final run): BPM `128.00037`, confidence `0.9450` (95%, class `good`), offset `0.149`, beatsPerBar 4, 64 beats, 128 onsets, 645 energy frames, 1 section (`verse` 0–30 s, energy 0.498), `analysisClipId = clip-qa-audio`. Tempo menu rendered as portal on `body`: 262×220 at (1170,582)–(1432,801) inside viewport; head «Темп и сетка · 95%», confidence `good`, offset input `"0.149"`, meter `4`, buttons TAP / ÷2 / ×2 / Метроном выкл / Сбросить офсет. `.bpm-input` = `128`, `.tempo-pill` active + confidence dot. Audio lane section band «Куплет · 50% энергии» (1080×55) and energy curve SVG path (7675 chars). Escape closes the menu. |
| 4 | Stage 5: import `stage5-lyrics.json` → lines + linked clips; layout no clipping; collapse clickable; word table ≥ 64 px; edit word timing | **PASS** | Import dialog: badge `JSON`, counts `Строк: 3 · Слов: 9`, 3 preview lines, apply enabled; apply 122 ms → 3 lines / 9 words (ids `qa-line-1..3`, `qa-w-*` preserved; timings 1.25 / 4.125 / 8.001–9.999); 3 linked text clips on Text lane (1.25+1.25, 4.125+2.25, 8.001+1.998). Layout 1440×900: panel 726×256 at (374,274), preview bottom 264, timeline y 540–890; `.lyr-head` 724/724 (scrollWidth == clientWidth), all 8 header buttons inside panel (`Extract timings`, `Импорт`, `Клипы`, LRC, SRT, JSON, CSV, collapse); collapse 24×24 at x 1068–1092, center (1080,292) hit-test = chevron SVG inside button; **real mouse click collapses**, Timeline «Тайминги» reopens. Word table 386×110, scroll area 87 px (content 87), all 3 word rows fully visible; action row 22 px, quick form 24 px, side 170×208. Word edit: «хочу» end `00:02.500 → 00:02.512` → line 1 end 2.512, word 1.86–2.512, linked clip duration 1.262, DOM `00:02.512`, chip `OK`, no issues. |
| 5 | Stage 6: Text preview canvas non-blank with lyrics; Text rail controls; no overlap with timeline/lyrics | **PASS** | Rail «Текст» → TextContextPanel heading «Текст», eyebrow `Text`, 8 presets (Kinetic Stack, Neon Karaoke, Editorial Serif, Broadcast Glitch, Karaoke, Clean Caption, Handwritten, Mono Typewriter), font `Unbounded`, size 150; button «Открыть инспектор текста»; `.text-inspector` present. Selected `ref-neon` (Neon Karaoke) + size `132` → state `text.presetId = "ref-neon"`, style `fontSize 132` (`animation: "karaoke"`), inspector preset `ref-neon`. Seek ruler → `00:02.000`; canvas 1920×1080 CSS 248.9×140, `dataset.mode = "timeline"`, pixel sample (step 2 px): **28,113 ink samples (27,944 colored)**, ink bbox 1002×138 at x 460–1462, y 484–622; footer `00:02.000 / 00:30.000`, meta «Такт 1 · Куплет» (not «Демо»). Layout: preview 58–264, lyrics panel 274–530, timeline 540–890, context panel w 280, inspector w 320, document 1440×900 (scrollWidth 1440) — no overlap/overflow. |
| 6 | Stage 7: Whisper dialog from LyricsPanel «Extract timings», focus trap + focus return, `whisper_status` engine/model, usable/close | **PASS** | Button label in UI is English `Extract timings` (`.lyr-head-actions .whisper-lyr-trigger`). Dialog 1180×751 at (130,74)–(1310,826) inside viewport; title `Extract timings`; status line «whisper.cpp via whisper-rs», sub `whisper-rs · cpu`, engine badge `CPU` (`ready`); `whisper_status` → `available: true, engine: "whisper-rs", device: "cpu", backend: "whisper.cpp via whisper-rs", vulkan: false`; models: small (absent), large-v3-turbo-q5 (absent), **`custom:ggml-tiny` ggml-tiny.bin present 78 MB** (discovered read-only via `LYREE_MODELS_DIR` = `C:\Users\Kirill\AppData\Local\com.lyreex.app\models`; selected id `custom:ggml-tiny`); model select options `ggml-tiny.bin · ~78 МБ`; lyrics textarea prefilled `Я так хочу\nБегать по краю\nИ снова тишина`; no alert. Tab ×10 → all focus stops inside dialog (10 unique). Escape closes dialog and **focus returns to `.lyr-head-actions .whisper-lyr-trigger`**. |
| 7 | Stage 8: Generate panel → Balanced draft with video media → clips appear with 0 gaps; undo restores one step | **PASS** | Generate panel heading «Генерация», presets `Calm / Balanced / Hype` (Balanced selected), draft button enabled, 4 variants (51 shot bars), seed 4821, context note «beat-slice · 128 BPM · 1 секция · 13 шотов · 00:00–00:30». Click «Собрать черновик» → 839 ms; `timeline.generate = {seed:4821, preset:"balanced", intensity:0.58, mode:"auto", minShot:1.2, maxShot:3.5}`; `timeline.pulse = {preset:"balanced", intensity:0.58, timeBase:"media", points:216}`; **13 video clips `pulse-v-3px-*` covering 0→30.000 s, contiguous (0 gaps, 0 overlaps)**; 3 linked text clips preserved (line 1 clip duration 1.262, start 1.25; line 2 4.125/2.25; line 3 8.001/1.998); audio clip preserved; DOM 17 clips (3 text / 13 video / 1 audio; 3 linked); pulse lane row 40 px + label «Pulse · Balanced · 58%»; message «Черновик применён · один шаг отмены». Layout: timeline 500–890 (390 px), lyrics panel 265–490 (225 px), preview 58–255, document 1440×900 no overflow. **Undo once → 126 ms → 1 video clip `clip-qa-video` (0–10 s), pulse removed**; Redo → 13 video clips with identical IDs, pulse 216 points, contiguous 0→30. |
| 8 | Stage 9: select clip → Clip inspector (double-click), opacity/transition sliders save; timeline fits 1440×900; tools/loop smoke | **PASS** (1 minor finding) | First generated video clip `pulse-v-3px-0-0` selected + double-click → `.tl-inspector` 292×347 at (1137,542)–(1429,889); eyebrow `Clip · video`, name `integrated-test.mp4`; sections Transform (X/Y/Scale/Rotation), Compositing (Opacity/Blend), Time (Speed/Reverse), Color (Brightness/Contrast/Saturation/Tint), Transition → next clip (Type options `none, crossfade, dip-black, dip-white, glitch, slide, zoom, whip`; Duration, Overlap range 0–2.412). Opacity → 0.62: model `clip.effects.opacity = 0.62`, DOM display `62%`. Transition Crossfade + Overlap 0.3 s + Duration 0.25 s: model `{type:"crossfade", duration:0.25, overlap:0.3}`, next clip start 2.512 → 2.212, 1 `.tl-transition` block on the timeline, «Убрать» button present. Timeline 1420×390 at (10,500)–(1430,890), inspector inside viewport, document 1440×900 no overflow. Smoke: `tool-slip` → `tool-ripple` → `tool-select` classes switch; Loop toggle → state `loop: true` (`aria-pressed=true`) → off (`loop:false`); Edit menu opens with 15 items (incl. «Скрыть инспектор клипа», Ripple-удаление, Группировка, Квантовать, Выровнять, Вписать в секцию, I/O, регион цикла, Горячие клавиши) and Escape closes it. **Finding INT-1:** overlap 0.3 s leaves a 0.3 s gap after clip 2 (see below). |
| 9 | Stage 10: Export dialog presets/options; short real export + ffprobe; cancel cleanly | **PASS** | Topbar «Экспорт» → `.export-dialog` 1220×792 at (110,54)–(1330,846); title «Экспорт видео»; chip `1920×1080 · 30 fps`; **5 presets** (`h264-1080p30` default, `h264-1080p60`, `h264-4k30`, `hevc-4k30`, `prores-1080p30`), **3 engines** (`auto`, `webcodecs`, `ffmpeg`); capabilities: `WebCodecs: 1080p30, 1080p60, 4k30` and `FFmpeg: ffmpeg version 6.1.1-essentials_build-www.gyan.dev · NVENC H.264 ✓ · NVENC HEVC ✓ · libx264 ✓ · ProRes ✓`; no warnings; range buttons «Весь проект (00:30.000)» / «Свой диапазон», hint `0.000 – 30.000 с · 900 кадров`; audio AAC checked; SRT (3) and LRC (3) enabled; default output path `C:\Users\Kirill\Videos\Lyree X\Без_названия_h264-1080p30.mp4` (overridden to temp); submit enabled, no validation errors; Tab ×6 all trapped in dialog. **Real export** (h264-1080p30, engine `ffmpeg`, custom range `00:00.000–00:02.000`, temp path `…\integrated-qa\integrated-export.mp4`): progress samples `0% Подготовка проекта…` → `0% FFmpeg/NVENC: рендер…` → `FFmpeg 0%` → `5% · 0.117x` → `99% · 1.05x` → **done in 2735 ms**; meta `FFmpeg · h264_nvenc · 60 кадров · 2.5 с`; verdict `ffprobe: проверка пройдена` (A/V Δ 0.0000 с · длит. Δ 0.0000 с); probe rows: 2.000 с, 2.89 МБ, 12.13 Мбит/с, H264 1920×1080 30.00 fps yuv420p, 60/60 кадров Δ 0, AAC 48000 Гц 2 кан. 2.000 с, синхронизация в пределах кадра. File exists **3,031,424 bytes**; independent `ffprobe`: format `mov,mp4,m4a,3gp,3g2,mj2`, duration 2.0, video h264 1920×1080 `30/1` 60 frames 2.0 s, audio aac 48000 Hz 2 ch 2.0 s. Job notes: FFmpeg path renders text via libass (line fade); «Переходы Stage 9 не переносятся в FFmpeg-путь (доступны в WebCodecs-пути после подключения transitions)». **Cancel smoke:** range `00:00.000–02:00.000` → rendering at 2% (`FFmpeg 0%`) → «Отменить» → card `cancelled`, output file absent, `.lyree-part` absent, export cache dir `…\com.lyreex.app.qaintegrated\exports` empty. Escape closes dialog, focus returns to `.top-actions` trigger. |
| 10 | Persistence: save/reload; lyrics, text/style, analysis, generated clips effects persist | **PASS** | Pre-reload state: 17 clips (13 video), 3 lyric lines (line 1 end 2.512), analysis BPM 128.00037 / confidence 0.9450 / 128 onsets / 1 section, pulse 216 pts, generate balanced seed 4821, text `ref-neon` / 132 px, edited clip `pulse-v-3px-0-0` opacity 0.62 + transition crossfade 0.3/0.25. `save_project_to` → `load_project_from` roundtrip equal for lyrics/clips/analysis/pulse/text/effects. After page reload: state identical (lyrics, analysis, pulse, generate, text, clip effects); DOM: 17 clips (3 linked text, 13 video, 1 audio), pulse lane row + label «Pulse · Balanced · 58%», 1 section band, energy curve 7675 chars, lyrics panel 3 lines / «Я так хочу» / words «Я 00:01.250–00:01.500, так 00:01.500–00:01.860, хочу 00:01.860–00:02.512», chip `OK`, no issues; collapse chevron hit ok, word table 386×79 (≥ 64 px), panel header 724/724; rail «Текст» shows preset `ref-neon`, size 132 px; seek 2.0 s → canvas mode `timeline`, 28,113 ink samples; layout preview 58–255 / lyrics 265–490 (225 px) / timeline 500–890 (390 px), document 1440×900 no overflow. |
| 11 | Screenshots of key states | **PASS** | `integrated-settings.png`, `integrated-analysis.png`, `integrated-lyrics.png`, `integrated-shell.png`, `integrated-whisper.png`, `integrated-pulse.png`, `integrated-inspector.png`, `integrated-export.png`, `integrated-export-done.png`, `integrated-reloaded.png` (all 1440×900 full-window captures). |
| 12 | Restore baseline; stop started processes | **PASS** | Baseline state rewritten (`metrics: hasTimeline true, media 0, clips 0, lyrics 0`) and compared equal to saved baseline; baseline `.lyrx`/`.bak` removed; page reloaded on restored state and verified. QA Tauri dev instance (lyree-x.exe, Vite 1430, WebView2 CDP 9222) stopped; ports 1420/1430/1431/9222 free. |

## Finding INT-1 (Minor) — Stage 9: transition overlap leaves a gap after the overlapped-in clip

- **Scope:** Stage 9 manual editing (`updateClipTransition` in `src/features/timeline/operations.ts`, surfaced through `ClipInspector` → `Timeline.tsx`). **Pre-existing Stage 9 behavior, not a merge regression**; application source was not modified (QA-only).
- **Symptom:** With a gap-free generated draft (13 video clips covering 0–30.000 s), setting a transition with overlap on clip 1 moves clip 2 earlier by the overlap but does **not** shift clips 3+, so clip 2 ends `overlap` seconds earlier than before and a same-size gap opens between clip 2 and clip 3 on the Video lane.
- **Repro (on `dad7a56`):**
  1. Synthetic project: 10 s video + 30 s audio + 3 imported lyric lines (`docs/samples/stage5-lyrics.json`) → «Анализ» → Generate → Balanced → «Собрать черновик» (13 contiguous video clips, 0–30 s).
  2. Double-click clip 1 (`pulse-v-3px-0-0`) → Clip inspector → Transition type = Crossfade (creates transition; clip 2 start moves 2.512 → 2.012 with default overlap 0.5).
  3. Set Overlap slider to `0.3` s and Duration to `0.25` s.
- **Expected:** clip 1 and clip 2 overlap by 0.3 s while the Video lane stays gap-free after clip 2 (either following clips shift with the move, or overlap is handled without shortening coverage); at minimum the user should be warned/ripple applied.
- **Observed:** clip 1 `0–2.512`, clip 2 `2.212–4.950`, clip 3 starts `5.250` → **gap 0.300 s** at 4.950–5.250 (`coverageAfterTransition: {count: 13, start: 0, end: 30, gaps: [{after: "pulse-v-3px-1-1xs", before: "pulse-v-3px-2-41u", gap: 0.3}], overlaps: [{after: "pulse-v-3px-0-0", before: "pulse-v-3px-1-1xs", overlap: 0.3}], contiguous: false}`). The state persists through reload and reload UI (clip 2 renders at 2.212, gap before 5.250). Export job notes also state Stage 9 transitions are not yet rendered on the FFmpeg path («Переходы Stage 9 не переносятся в FFmpeg-путь…»), so this gap would not be hidden by a transition effect there.
- **Severity:** Minor (medium if WYSIWYG/WebCodecs export is used on tracks with transitions — produces a short background gap). Data model is consistent; purely a ripple/overlap semantics decision for Stage 9.
- **Evidence:** `%QA_ROOT%\integrated-qa-result.json` → `observed.stage9.transition.coverageAfterTransition`; `docs/qa/integrated-inspector.png` (Clip inspector transition section with overlap 0.3 s / duration 0.25 s over the Video lane); `docs/qa/integrated-reloaded.png` (persisted gap between clip 2 and clip 3 after reload).
- **Suggested direction (not applied):** in `updateClipTransition`, when the next clip moves by `delta`, ripple subsequent clips on the same track by the same `delta` (unless locked), or implement overlap as a trim/split of the outgoing clip instead of moving the incoming clip's start.

## Observations (not defects)

- **Whisper trigger/dialog titles are English** (`Extract timings`) inside an otherwise Russian UI; `whisper_status.engine` is `whisper-rs` with backend `whisper.cpp via whisper-rs`, device `cpu` (not `engine: "whisper.cpp"`). This matches the known localization backlog (Stage 13 report).
- **FFmpeg export path** renders text via libass (line fade) and does not carry Stage 6 animations/presets or Stage 9 transitions (shown in the export job notes by design); WebCodecs path is the WYSIWYG route. Integrated export test used the FFmpeg/NVENC path for speed and verified a real 2 s/60-frame file.
- **`app_info.stage`** still reports `"2 — media import"` (cosmetic/stale metadata).
- **Export dialog default output path** is `C:\Users\Kirill\Videos\Lyree X\Без_названия_h264-1080p30.mp4` (user's Videos folder) even for the isolated identifier; QA overrode the path to temp and wrote nothing there. Worth considering an isolated default for QA builds.
- **CSP header** is not readable from `fetch(location.href)` inside WebView2 (`cspHeader: null`, no meta tag duplicate), so CSP was verified behaviorally: `document.addEventListener("securitypolicyviolation")` injected before every reload → 0 violations across 5 document loads, plus 0 console errors under the strict dev CSP (no `unsafe-eval`, `script-src 'self'`).
- **Pulse lane width** `.tl-pulse-row` is 2160 px at zoom 36 (60 s minimum scrollable timeline width from `contentDuration`) and scrolls inside `.tl-scroll`; the document itself stays 1440×900 with no horizontal overflow. Not a bug.
- **With Pulse lane visible**, the timeline row grows to 390 px and the lyrics panel shrinks from 256 → 225 px; word table remains 79 px (≥ 64 px), all 3 rows visible, collapse chevron still hit-testable (verified after reload).

## Screenshots

- `docs/qa/integrated-settings.png` — rail «Настройки»: version `v0.0.1` Stable, updater «Обновления не настроены в этой сборке.», disabled check button, reason note.
- `docs/qa/integrated-analysis.png` — Stage 4 analysis: Tempo menu portal (95% good, offset 0.149, 4/4), section band «Куплет» + energy curve on Audio lane, video/audio tracks.
- `docs/qa/integrated-lyrics.png` — Stage 5: imported 3 lines / 9 words, line «Я так хочу», word table (3 rows, «хочу» end `00:02.512`), linked clips on Text lane, rail «Тайминги» context.
- `docs/qa/integrated-shell.png` — main shell with imported lyrics, Neon Karaoke preset (132 px) rendering «Я ТАК ХОЧУ» in the Text preview canvas, Text rail + inspector, Text/Video/Audio/SFX tracks and linked clips.
- `docs/qa/integrated-whisper.png` — Stage 7 Whisper dialog: engine CPU `whisper.cpp via whisper-rs`, model `ggml-tiny.bin · ~78 МБ`, prefilled lyrics, focus ring on `Extract timings`.
- `docs/qa/integrated-pulse.png` — Stage 8: Balanced draft — Pulse automation lane («Pulse Balanced · 58%»), 13 generated video clips 0–30 s, 3 linked text clips, Generate panel variants.
- `docs/qa/integrated-inspector.png` — Stage 9: Clip inspector for `integrated-test.mp4`, Transition → next clip = Crossfade, Duration 0.25, Overlap 0.3 s, timeline fit within 1440×900.
- `docs/qa/integrated-export.png` — Stage 10: Export dialog with 5 presets, 3 engines, capabilities (WebCodecs 1080p30/1080p60/4k30; FFmpeg NVENC H.264/HEVC ✓, libx264, ProRes), range and file path, SRT/LRC (3).
- `docs/qa/integrated-export-done.png` — Export completed: job card «ГОТОВО», `FFmpeg · h264_nvenc · 60 кадров · 2.5 с`, ffprobe verdict «проверка пройдена», probe grid 2.000 s / 60 frames / H.264 1920×1080 / AAC 48 kHz stereo, notes on FFmpeg path.
- `docs/qa/integrated-reloaded.png` — after page reload: Neon Karaoke 132 px, preview text, lyrics with edited word `00:02.512`, Pulse lane, 13 video clips, transition persisting on clip 1.

## Artifacts

- `scripts/qa-integrated.mjs` — repeatable integrated smoke (45 checks, writes full result JSON to `%QA_ROOT%\integrated-qa-result.json`, restores baseline in `finally`, exit 0 only when all checks pass with 0 console/CSP errors).
- `docs/qa/integrated-nightly.md` (this report) + `docs/qa/integrated-*.png` (10 screenshots).
- Temp-only (not committed): `%TEMP%\opencode\integrated-qa\{integrated-test.mp4, integrated-export.mp4, tauri.dev-override.json, tauri-dev.log, integrated-qa-result.json}`, isolated app data `%LOCALAPPDATA%\com.lyreex.app.qaintegrated` (baseline empty state left in place).

## How to repeat

```powershell
$env:PATH="D:\.cargo\bin;C:\Users\Kirill\bin;$env:PATH"
npm.cmd install
# 1. Launch an isolated Tauri dev instance (temp override config = identifier com.lyreex.app.qaintegrated,
#    devUrl http://localhost:1430, dev CSP with 1430/1431, Vite --port 1430 --strictPort):
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
$env:LYREE_MODELS_DIR="$env:LOCALAPPDATA\com.lyreex.app\models"   # read-only tiny model, no download
scripts\tauri.cmd dev --config "$env:TEMP\opencode\integrated-qa\tauri.dev-override.json"
# 2. In a second terminal, with the app running:
node scripts/qa-integrated.mjs
```

The override JSON (temp, not in repo):

```json
{
  "identifier": "com.lyreex.app.qaintegrated",
  "build": {
    "beforeDevCommand": "npm.cmd run dev -- --port 1430 --strictPort",
    "devUrl": "http://localhost:1430"
  },
  "app": {
    "security": {
      "devCsp": "…same directives as src-tauri/tauri.conf.json devCsp with 1430/1431 instead of 1420/1421…"
    }
  }
}
```

## Follow-ups landed after this run

- **INT-1 fixed** in PR #38 (`029d5c8`): transition overlap changes now ripple contiguous downstream clips on the same track (preserving intentional gaps and locked clips), with linked lyric lines shifted and +8 unit tests.
- **UI follow-ups**: PR #34 hides the lyrics panel by default and toggles it from the Timeline «Тайминги» pill (`aria-expanded`/active), preview grows 206→472 px; PR #35 code-splits heavy features (initial JS 1312→530 kB raw); PR #37 adds export FX/transitions, audio speed/reverse and Whisper model cache; PR #39 aligns Whisper model discovery (`resource_dir()/models`), bundles OFL font notices and adds updater view-model tests.
- Observations from this run addressed in the wave2 audit-backlog PR: Whisper trigger/dialog localized to «Извлечь тайминги», Clip inspector / Pulse presets / Lyrics labels translated, `app_info.stage` → `"13 — release candidate"`. `qa-integrated.mjs` now opens the hidden lyrics panel from the Timeline button and accepts both English/Russian preset/whisper labels.

## Script output summary (final run)

- `qa-integrated.mjs`: **45 passed, 0 failed**, `consoleErrors: 0`, `cspViolations: 0`, `fatal: false`, `allPassed: true`, exit code 0.
- Baseline restored and verified (media 0, clips 0, lyrics 0); QA dev instance stopped; ports 1420/1430/1431/9222 free.
