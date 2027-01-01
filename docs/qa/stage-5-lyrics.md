# Stage 5 UI QA — lyrics import and timing editor

Date: 2027-01-02
Branch: `test/stage5-qa` (QA on `c62fa92`, Stage 5 merge)
Platform: Windows, Tauri 2 dev app, WebView2 over CDP, viewport 1440×900 @ DPR 1.
Automation:
- `node scripts/qa-stage5-lyrics.mjs` — functional UI QA in the real Tauri window (Playwright over CDP, `playwright-core`).
- `node scripts/qa-stage5-layout.mjs` — layout probe at 1440×900 (headless Edge against the same dev server, same DOM/CSS).

Result:
- Functional run: **95/95 checks passed, 0 console errors, 0 page errors, baseline restored, exit code 0.**
- Layout probe: **2 UI layout bugs found** (BUG-1 collapse chevron clipped; BUG-2 word table shows 1 word row). Application source was not modified.

> **Fix update (2027-01-02, `test/stage5-qa`):** both layout bugs below are fixed in `src/styles/app.css` (CSS-only) and re-verified — see [Fix verification](#fix-verification-ui-layout-fix-2027-01-02). The `Bugs found` section is kept as the original QA record; affected screenshots were regenerated and now show the fixed layout.

## Method

- **Isolated dev instance.** Another worktree's dev app (`_lyree_wt\stage7-whisper`) was running during QA and occupied ports `1420` / `9222` and the shared dev data dir `%LOCALAPPDATA%\com.lyreex.app`. To avoid collisions and touching another worktree's state, the QA worktree ran `scripts\tauri.cmd dev --config <temp override>` with:
  - `build.devUrl = http://localhost:1430`, Vite on `1430` (`npm.cmd run dev -- --port 1430 --strictPort`), dev CSP updated to `1430/1431`;
  - `identifier = com.lyreex.app.qastage5` → isolated data dir `C:\Users\Kirill\AppData\Local\com.lyreex.app.qastage5`;
  - WebView2 remote debugging on `127.0.0.1:9333`.
  - `node scripts/qa-stage5-lyrics.mjs` connects to CDP `http://127.0.0.1:9333` (override with `LYREE_QA_CDP`). The override file lives in `%TEMP%\opencode\stage5-qa\tauri.dev-override.json`, not in the repo.
- **Baseline.** The isolated instance's initial project state was saved to `…\com.lyreex.app.qastage5\projects\Stage 5 QA Baseline.lyrx`, replaced with a synthetic project (one `electronic-128.wav` clip on Audio at 0 with zoom 36, snap off, 30 fps, initial BPM 120), analyzed through the Stage 4 UI, and restored in `finally` (verified).
- **Import method.** Files were injected into the import dialog's real `<input type="file">` via Playwright `setInputFiles` (this triggers the dialog's `handleFile` → `file.text()` → format detection → preview). The native «Выбрать файл» OS dialog was not clicked. Pasting into the dialog textarea, the «Пример JSON» canonical sample button, and malformed-input paths were also exercised. Sample files: `docs/samples/stage5-lyrics.json`, `.csv`, `.lrc`, `.srt`.
- **Export method / native dialog limitation.** The native Windows save dialog cannot surface in this non-interactive session: a standalone WinForms `SaveFileDialog` control also produced no visible window here, and clicking an export button in Tauri leaves the status at «Сохранение timings.lrc…» while the OS dialog waits invisibly (the Tauri IPC `invoke` property is non-writable/non-configurable, so it cannot be shimmed). Therefore export was verified in three parts:
  1. Tauri toolbar: LRC/SRT/JSON/CSV buttons present, enabled, with titles `Экспорт LRC` … `Экспорт CSV`.
  2. Headless Edge in browser mode (`isTauri() === false`) against the same dev server: «Пример JSON» → «Применить» → click each export button → captured real downloads `timings.{lrc,srt,json,csv}` and compared byte-for-byte with independently generated expected strings (status «Экспортировано: timings.<ext>»).
  3. Real Tauri `write_text_file` command invoked with the exported payloads; files read back byte-identical.
  - `saveExport()`'s `saveDialog` + `write_text_file` composition inside Tauri was not completed end-to-end because of the invisible OS modal. Treat as pending manual QA in an interactive desktop session.
- **Undo/redo** was driven through the Timeline toolbar buttons `Отменить` / `Повторить`; edits were reverted to the canonical JSON base between test groups.

## Checklist results

| # | Item | Status | Evidence (observed) |
|---|---|---|---|
| 1 | Baseline saved, clean single-audio project, Stage 4 analysis | **PASS** | Baseline file written (`hadState: true`, `isolatedDataDir: true`). `import_media` returned `electronic-128.wav` (audio, 30 s, waveform present). After reload: 1 audio clip on Audio lane. «Анализ» finished in 112 ms (cached) / 935 ms (first run): BPM `128.0578`, confidence `0.9450`, 128 onsets, 1 section, `analysisClipId="audio-qa-electronic-128"`. |
| 2 | Import JSON / CSV / LRC / SRT from the UI dialog, auto-detect + mapping | **PASS** | See "Import" below. JSON 3 lines / 9 words with ids and ms timings; CSV semicolon + column mapping preview → 2 lines / 4 words; LRC `[mm:ss.xx]` → `1.250`; SRT tags stripped; each creates linked text clips; malformed JSON/CSV show errors and disable Apply. |
| 3 | Panel under preview: add line, quick entry, playhead buttons, nudge, snap, split/merge, shift all, delete, ms precision, undo/redo | **PASS** | Panel 726×256 at (374,334), directly under preview card (bottom 324), inside center stage (374–1100). All controls hit-testable. See "Panel editing" and "ms precision". |
| 4 | Tap sync (word + line mode), Space behaviour | **PASS** | Word mode taps set starts/ends from playhead; double tap finalizes end; line mode rescales lines/words; armed `T` hotkey works; Stop stops. Space starts/pauses playback without closing the panel; Space in quick-entry input types a space; Space inside import dialog stays in dialog and doesn't start playback. |
| 5 | Table view keyboard navigation, 500-word smoke | **PASS** | Navigation sequence `0:0 → 0:1 → 0:2 → 1:0 → 0:2 → 1:2 → 2:2 → 1:2 → 1:1 → 1:0` via arrows / Enter / Tab / Shift+Tab / caret-aware ArrowLeft; Esc reverts; invalid time reverts. 500 words: 500 rows, apply 428 ms, table switch 554 ms, edit commit 602 ms, 20×ArrowDown 564 ms. |
| 6 | Timeline linkage: drag/trim, selection sync, split/paste unlink, undo | **PASS** | Visual bounds match; selection sync both ways; drag +90 px = +2.500 s; trim +36 px → duration 2.25 → 3.25 s with proportional word rescale; split right copy unlinked; pasted copy unlinked; undo/redo restore. |
| 7 | Overlap validation + export LRC/SRT/JSON/CSV | **PASS** (export with dialog limitation) | Word/line overlap, zero-duration, empty-text messages and chips verified; undo clears. Export content verified via browser downloads + Tauri `write_text_file`; native save dialog not automatable here (see Method). |
| 8 | Save project, reload, lyrics + linked clips persist | **PASS** | Edits `2.512` / `4.900` autosaved to `autosave.json` (169,755 bytes, 3 linked clips); `save_project_to` + `load_project_from` roundtrip equal; page reload: lyrics & clip signatures identical, 3 lines / 9 words / 3 linked clips, DOM shows `00:02.512` and `00:04.900`, chip `OK`. |
| 9 | Console/page errors, screenshots | **PASS** | 0 console errors, 0 page errors (Tauri run and browser-mode run). Screenshots: `stage-5-lyrics.png`, `stage-5-import.png`, `stage-5-import-json.png`, `stage-5-table.png`, `stage-5-linked.png`, `stage-5-header-clipped.png`, `stage-5-word-table-1row.png`. |
| 10 | Restore baseline | **PASS** | Restored state equals baseline: media 0, clips 0, lyrics lines 0, `hasTimeline: true` on both; baseline `.lyrx`/`.bak` removed. QA processes stopped (ports 1430/9333 free). |

## Import (observed)

| Format | Dialog auto-detect | Preview | Apply result |
|---|---|---|---|
| JSON canonical (`stage5-lyrics.json`, 3 lines / 9 words) | Badge `JSON`, counts `Строк: 3 · Слов: 9`, no warnings, apply enabled, create-clips checked | `00:01.250 — 00:02.500 Я так хочу 3 сл.`, `00:04.125 — 00:06.375 Бегать по краю 3 сл.`, `00:08.001 — 00:09.999 И снова тишина 3 сл.` | 246 ms; ids `qa-line-1..3`, word ids preserved; timings exact (`1.25`, `4.125`, `8.001`, `9.999`); 3 linked text clips on Text lane at `1.25/1.25`, `4.125/2.25`, `8.001/1.998` (start/duration); status «Импортировано: строк 3, слов 9»; chip `OK`. |
| CSV (`stage5-lyrics.csv`, `;`, headers `group;token;from_ms;to_ms`) | Badge `CSV`, delimiter `«;»`, header detected `true` (aliases `group`/`token`), roles `line,word,ignore,ignore`, error «Не найдены колонки начала и окончания», apply disabled | Header off: labels `Колонка 1..4`, roles kept `line,word,ignore,ignore`, same error. Header on + map `from_ms→start`, `to_ms→end`: `Строк: 2 · Слов: 4`, sample table 4 rows, preview `00:00.500 — 00:01.250 Привет мир 2 сл.`, `00:01.500 — 00:02.100 Как дела 2 сл.` | 213 ms; lines `Привет мир` (0.5–1.25; Привет 0.5–0.82, мир 0.82–1.25), `Как дела` (1.5–2.1); 2 linked clips at 0.500/1.500; old clips replaced (2 text clips total). |
| LRC (`stage5-lyrics.lrc`) | Badge `LRC`, `Строк: 3 · Слов: 3` | `00:01.250 — 00:04.125` (2-digit fraction `.25` parsed as 250 ms), `00:04.125 — 00:08.001`, `00:08.001 — 00:10.001` (last +2 s) | 230 ms; 3 one-word lines with derived next-line ends `4.125 / 8.001 / 10.001`; 3 linked clips. |
| SRT (`stage5-lyrics.srt`, third block `<i>…</i>`) | Badge `SRT`, `Строк: 3 · Слов: 3` | `00:01.250 — 00:02.500`, `00:04.125 — 00:06.375`, `00:08.001 — 00:09.999`; tags stripped (`И снова тишина`) | 227 ms; times exact, 3 linked clips, chip `OK` (no issues). |
| Invalid input | JSON `{ "lines": [` → error «Некорректный JSON: Unexpected end of JSON input», apply disabled. CSV garbage → error «Не найдены колонки начала и окончания», apply disabled. | — | Cancel keeps existing lyrics unchanged. |

Re-importing canonical JSON restored the base 3 lines / 9 words / 3 linked clips (224 ms).

## Panel editing (observed)

- **Layout (1440×900):** `.lyr-panel` 726×256 at x=374 y=334; preview card bottom=324; center stage 374–1100. Quick word/add, tap, LRC export and +10 ms nudge all hit-test to themselves inside the panel. Panel collapses via chevron and reopens via Timeline `Timings` (Playwright; see BUG-1 for mouse reachability).
- **Add line:** creates «Новая строка» at `10.249–11.249` (lastEnd 9.999 + 0.250), one word, new linked clip start 10.249 duration 1.000, selects it, 4 line items, chip `OK`.
- **Quick entry:** `тест`, `0:10.500`, `0:10.750` + Enter → appended word at `10.500–10.750`, line text `Новая строка тест`, linked clip duration stays 1.0; after submit fields reset to word `""`, start `00:10.750` (prefilled), end `""`; new word selected. Errors: end < start → «Конец раньше начала»; start `abc` → «Неверное время начала»; no word added either time.
- **Playhead buttons (snap off, ruler clicks):**
  - Word «Бегать»: «Начало ← ПХ» at `00:04.500` → word `4.500–4.875`, line `4.500–6.375`, clip `4.500 / 1.875`. «Конец ← ПХ» for «краю» at `00:06.123` → word end `6.123` (3 decimals), line `4.500–6.123`, clip `4.500 / 1.623`.
  - Line «Я так хочу»: «Конец ← ПХ» at `00:03.000` → line `1.25–3.000`, words rescaled proportionally: Я `1.25–1.600`, так `1.600–2.104`, хочу `2.104–3.000`, clip `1.25 / 1.75`. Then «Строка ← ПХ» at `00:01.000` → line `1.000–2.750` (duration kept), words `1.000–1.350`, `1.350–1.854`, `1.854–2.750`, clip `1.000 / 1.750`.
- **Nudge:** «Бегать» start/end steps: `4.125–4.875 → +10 → 4.135–4.885 → +100 → 4.235–4.985 → -10 → 4.225–4.975 → -100 → 4.125–4.875`. Edge word «Я» −100 ms → `1.150–1.400`, line start `1.150`, clip `1.150 / 1.35`; +100 ms restores.
- **Snap to onsets (128 analysis onsets):** nearest onset to `1.250` is `1.300` → word «Я» `1.300–1.550` (duration 0.25 kept), line start/clip start `1.300`. Line 3 snap: `8.001 → 8.092` (+0.091): all words shifted exactly `+0.091` (`8.092–8.291`, `8.291–8.841`, `8.841–10.090`), line `8.092–10.090`, clip start `8.092`. Undo restores.
- **Split / merge:** split at selected word «так» → 4 lines: `Я` (`1.25–1.5`), new `так хочу` (`1.5–2.5`), `qa-line-2`, `qa-line-3`; 4 linked clips; new line/word selected. Merge with next → 3 lines; merged line `так хочу Бегать по краю` (`1.5–6.375`, 5 words); `qa-line-2` and its clip removed; 3 linked clips. Undo 2 steps restores base.
- **Shift all:** `+250 ms` → every line/word/clip +0.250 (line 1 `1.5–2.75`, line 3 start `8.251`). `−250 ms` → line 1 start `1.0`. `−60000 ms` clamps at 0 while keeping spacing: line 1 `0–1.25`, line 2 start `2.875`, line 3 `6.751–8.749`, linked clips follow. Undo restores.
- **Delete:** delete word «И» → line 3 «снова тишина» `8.200–9.999`, clip `8.200 / 1.799`; delete line → 2 lines, 2 linked clips. Undo restores.
- **ms precision:** edit «Начало Я» to `1.2346` → state `1.235`, DOM `00:01.235`, line start & clip start `1.235`. Undo → `1.250` / `00:01.250` (clip 1.250), redo → `1.235`, undo again → base. Redo button enabled after undo.

## Tap sync (observed)

- **Word mode** (playback from 0, tap clicks ~0.8–1.1 s apart; status timestamp / state after each tap):
  - `Тап: «Я» → 00:00.600`: Я `0.600–1.500` (start from playhead, end stays 1.5); line 1 start / clip start `0.600`; selection advances to «так».
  - `Тап: «так» → 00:01.741`: Я end `1.741`; так `1.741–1.860`; selection → «хочу».
  - `Тап: «хочу» → 00:02.753`: так end `2.753`; хочу start `2.753`, end extended to `3.393` (old end 2.5 was before the new start, duration 0.64 kept); line 1 end `3.393`; auto-advance moves selection to line 2 «Бегать» (`selectedLineIndex: 1`).
  - `Тап: «Бегать» → 00:03.761`: хочу end `3.761` (`2.753–3.761`); line 2 Бегать start `3.761` (end stays 4.875); line 2 start / clip start `3.761`; selection → «по». Final line 1: Я `0.600–1.741`, так `1.741–2.753`, хочу `2.753–3.761` (adjacent, no gaps/overlaps).
  - Double tap on last line word «тишина»: `Тап: «тишина» → 00:05.074` sets start `5.074` (end stays `9.999`; line 3 start/clip start `5.074`), then `Конец «тишина» → 00:05.909` finalizes end `5.909`; selection stays line 3 / «тишина».
  - Stop button stops playback (play label `Играть`), panel remains visible.
- **Line mode** (after Space starts playback): statuses / final state:
  - `Строка 1 → 00:00.425`: line 1 `0.425–1.675` (keeps 1.25 s), selects line 2.
  - `Строка 2 → 00:01.270`: line 1 end `1.270` (`0.425–1.270`), line 2 `1.270–3.520`, selects line 3.
  - `Строка 3 → 00:02.203`: line 2 end `2.203` (`1.270–2.203`), line 3 `2.203–4.201`, stays line 3.
  - `Конец строки → 00:03.176`: line 3 `2.203–3.176`.
  - Words in each line rescaled proportionally (checked against base ratios, tol 4 ms) and linked clips start at each line start (`0.425`, `1.270`, `2.203`).
- **Armed T hotkey:** `T вкл` (`aria-pressed=true`), playing at `00:03.913`, press `T` → `Тап: «Я» → 00:03.913`, Я `3.913–4.163`, selection → «так». Disarm → `T` ignored (status unchanged).
- **Space checks:** with panel open, Space starts playback (`playLabel: Пауза`, panel `display: flex`, not hidden); Space again pauses, panel visible. Space inside quick-entry input types `а б` and does not toggle playback. With import dialog open, Space in textarea types `x y`, dialog stays open, playback stays false, panel visible; «Отмена» closes dialog.

## Table view (observed)

- 9 rows; header stats `Строк: 3 · Слов: 9`; first row `Я | 00:01.250 | 00:01.500`; last row `тишина | 00:08.750 | 00:09.999`.
- Keyboard focus sequence: `0:0` (click) → End+ArrowRight `0:1` → Tab `0:2` → Tab `1:0` (wrap) → Shift+Tab `0:2` → Enter `1:2` (commit-down) → ArrowDown `2:2` → ArrowUp `1:2` → Home+ArrowLeft `1:1` → Home+ArrowLeft `1:0`.
- Esc after typing `99.000` in row 0 start: value reverts `00:01.250`, state unchanged, focus blurred.
- Edit row 0 start to `1.234` + Enter: state & clip start `1.234`, DOM `00:01.234`, focus moves to row 1 col 1. Invalid `zzz` in row 0 end: reverts to `00:01.500`, state end stays `1.5`. Undo: table cell shows `00:01.250`.
- **500-word dataset** (50 lines × 10 words, JSON 35,748 bytes, imported via dialog textarea):
  - parse preview `Строк: 50 · Слов: 500` in 34 ms (no warnings);
  - apply → state 500 words + 50 linked clips in 428 ms; DOM 50 text clips, all linked; panel lines 50;
  - switch to «Таблица» → 500 rows rendered in 554 ms; row height 26 px; stats `Строк: 50 · Слов: 500`;
  - edit cell row 250 start `900.123` + Enter → state updated in 602 ms, cell shows `15:00.123`;
  - 20×ArrowDown → 564 ms total, active cell ends at `20:0` (`Слово сл31`);
  - undo 2 steps (edit + import) restores base 3 lines / 9 words / 3 linked clips.

## Timeline linkage (observed)

- Linked text clips: 3 on Text lane at `left = start×36 px`, `width = duration×36 px` (`1.25 s → 45 px`, `2.25 s → 81 px`, `1.998 s → 71.928 px`), class `lyric-linked`, title «Связан со строкой текста».
- Selection sync: click panel line 2 → timeline selects clip for `qa-line-2` (`.selected.lyric-linked`, 1 selected). Click timeline clip for `qa-line-3` → panel selects line 3, editor title «И снова тишина».
- Drag line 3 clip +90 px (+2.500 s): clip/line `8.001–9.999 → 10.501–12.499`, words `10.501–10.700`, `10.700–11.250`, `11.250–12.499` (all +2.500), clip start 10.501, DOM `left: 378.036px` (10.501×36), line 2 untouched. Undo restores, redo reapplies, undo returns to base.
- Trim line 2 right handle +36 px (+1.000 s): clip duration `2.25 → 3.25` (`width: 117px`), line `4.125–7.375`, start unchanged `4.125`; words rescaled `Бегать 4.125–5.208`, `по 5.208–5.750`, `краю 5.750–7.375` (matches proportional formula ±1.5 ms). Undo restores.
- Split linked clip at playhead `00:05.250` (select clip, press `S`): left keeps id + `lyricLineId: qa-line-2` (`4.125`, duration `1.125`); right copy `5.250`, duration `1.125`, `lyricLineId: null`, no `.lyric-linked`; lyrics unchanged; 4 text clips, 3 linked.
- Copy linked left clip (`Ctrl+C`) + paste at `00:20.000` (`Ctrl+V`): new clip `start 20.000`, duration `1.125`, `lyricLineId: null`, `.lyric-linked` false; 5 text clips, 3 linked; lyrics unchanged. Undo 2 steps restores base.

## Validation (observed)

- Word overlap (word «так» start edited `1.500 → 1.400`): chip `Проблемы: 1`, card `Проверка · 1` with «Слова «Я» и «так» перекрываются», line 1 item `has-issue`, `OK` chip hidden.
- Line overlap (line 2 word «Бегать» start `4.125 → 2.000`): chip `Проблемы: 2`, active line card shows «Строки «Я так хочу» и «Бегать по краю» перекрываются»; line 1 and line 2 items marked `has-issue`; chip title lists both messages.
- Undo 2 steps → chip `OK`, no `has-issue` lines.
- Zero-duration: word «по» end set to its start `4.875` → «Слово «по» без длительности», chip `Проблемы: 1`.
- Empty text: word «Я» text cleared → «Пустой текст слова», chip `Проблемы: 1`; line text recomputed to `так хочу`. Undo restores.

## Export (observed)

- Tauri toolbar: 4 buttons `LRC,SRT,JSON,CSV`, enabled, titles `Экспорт LRC/SRT/JSON/CSV`.
- Browser-mode real UI (headless Edge, `isTauri() === false`, same dev server): «Пример JSON» → filename `файл не выбран`, badge `JSON`, `Строк: 2 · Слов: 6`, preview `00:12.480 — 00:14.020 Я так хочу`, `00:14.300 — 00:15.900 Бегать по краю`, apply → 2 lines, 6 words (`Я|00:12.480|00:12.640` … `хочу|00:13.100|00:14.020`), status «Импортировано: строк 2, слов 6».
- Downloads captured per format (suggested filename / status / bytes):
  - `timings.lrc` / «Экспортировано: timings.lrc» / 68 bytes — `[00:12.480]Я так хочу\n[00:14.300]Бегать по краю\n`
  - `timings.srt` / «Экспортировано: timings.srt» / 111 bytes — `1\n00:00:12,480 --> 00:00:14,020\n…`
  - `timings.json` / «Экспортировано: timings.json» / 880 bytes — canonical v1, `language: "ru"`, exact timings (`15.9`).
  - `timings.csv` / «Экспортировано: timings.csv» / 198 bytes — `line,word,start,end`, 6 word rows, `mm:ss.mmm`.
  - All four byte-identical to expected strings; 0 browser console/page errors.
- Tauri `write_text_file` invoked with those payloads: files read back byte-identical, sizes `68 / 111 / 880 / 198` bytes, no errors.
- Native save dialog: standalone WinForms `SaveFileDialog` also showed no visible window in this session; clicking export in Tauri leaves «Сохранение timings.lrc…» pending with no visible dialog (`#32770` absent from window enumeration). Not an app-code failure; environment cannot show native file dialogs non-interactively.

## Persistence (observed)

- Distinctive edits: line 1 word «хочу» end `2.500 → 2.512` (line end 2.512, clip duration 1.262); line 2 word «по» start `4.875 → 4.900` (line bounds unchanged 4.125–6.375); chip `OK`.
- `autosave.json` (169,755 bytes in isolated `projects` dir) contains identical lyrics and 3 linked clips.
- `save_project_to` → `load_project_from` roundtrip (`.lyrx` in temp): lyrics equal, 3 linked clips.
- Page reload: state `lyricsMatch: true`, `clipsMatch: true`, 3 lines / 9 words / 3 linked clips; DOM 4 clips total (3 text, 3 linked, 0 selected after reload); panel reopened by default, 3 lines, chip `OK`; line 1 words `Я 00:01.250–00:01.500`, `так 00:01.500–00:01.860`, `хочу 00:01.860–00:02.512`; line 2 `Бегать 00:04.125–00:04.875`, `по 00:04.900–00:05.250`, `краю 00:05.250–00:06.375`.

## Observed metrics

| Metric | Value |
|---|---|
| Panel geometry at 1440×900 | 726×256 at (374, 334); under preview (bottom 324); body 724×254; hit-tests for quick word/add/tap/LRC/export/nudge pass |
| Import apply (dialog click → state, 3 lines/9 words) | JSON 246 ms, base re-import 224 ms; CSV 213 ms (2 lines/4 words); LRC 230 ms; SRT 227 ms |
| Stage 4 analysis (cached / cold) | 112 ms / 935 ms; BPM 128.0578; 128 onsets |
| ms precision | model & DOM 3 decimals (`00:01.250`, `00:06.123`, `00:08.001`, `00:09.999`); `1.2346 → 1.235` (DOM `00:01.235`); playhead `00:06.123` stored as `6.123`; linked clip starts/durations equal rounded line bounds |
| 500-word import parse preview | 34 ms (dialog counts `Строк: 50 · Слов: 500`, 0 warnings) |
| 500-word apply (click → state 500 words + 50 linked clips) | 428 ms |
| 500-word table first render (tab click → 500 rows) | 554 ms; row height 26 px |
| 500-word cell edit commit (Enter → state, includes poll) | 602 ms; cell shows `15:00.123` |
| 500-word keyboard nav (20 × ArrowDown) | 564 ms (~28 ms/step incl. Playwright IPC); active cell row 20 col 0 |
| Drag linked clip | +90 px → +2.500 s exact; words shift +2.500 s; DOM left = start×36 |
| Trim linked clip | +36 px → +1.000 s; duration 2.25 → 3.25; words rescaled proportionally (Бегать → 5.208, по → 5.750, краю → 7.375) |
| Console / page errors | 0 / 0 (Tauri run, browser-mode export run) |

## Bugs found

### BUG-1 (Minor) — collapse chevron clipped outside panel header when lyrics are loaded — FIXED

- **Symptom:** At 1440×900 with lyrics loaded, the lyrics panel header shows `Тайминги | Строки Таблица | OK Импортировано: строк 3, сл… | Импорт Клипы LRC SRT JSON CSV` and the «Свернуть» chevron is pushed beyond the panel's right edge. Only a ~6–7 px sliver stays inside the clipped panel; the button center is at x=1104.5 while the panel ends at x=1100, `elementFromPoint` at the center returns `DIV.workspace`, and a real mouse click at the center does nothing. Empty-state layout is fine (button fully visible, hit-test ok).
- **Repro:** 1440×900 → «Импорт» → `docs/samples/stage5-lyrics.json` → «Применить». Inspect header right edge / try clicking the chevron. (Playwright's locator click still works because it scrolls the overflow-hidden panel programmatically; a real user cannot.)
- **Evidence:** `docs/qa/stage-5-header-clipped.png`; `scripts/qa-stage5-layout.mjs` output:
  - loaded: `panel.right=1100`, `head.clientWidth=724`, `head.scrollWidth=741`, `panelScroll scrollWidth=741`, `.lyr-collapse` rect `1092.5–1116.5` (24 px wide, `visibleWidthInsidePanel=7.5`), `centerInsidePanel=false`, `hitAtCenter="DIV.workspace"`, `manualCenterClickCollapsed=false`;
  - empty: collapse rect `1068–1092`, `visibleWidthInsidePanel=24`, hit ok.
  - Same overflow seen in the Tauri run (`panelGeometry.panelScroll`: clientWidth 724, scrollWidth 741).
- **Likely source:** `src/styles/app.css:3778-3789` (fixed-height panel with `overflow: hidden`), `:3795-3803` (`.lyr-head` nowrap flex row), `:3886-3892` (`.lyr-head-actions` no shrink constraint), `:3919-3923` (`.lyr-collapse`); `src/features/lyrics/LyricsPanel.tsx:771-856` (title + tabs + chip + status + 6 actions + collapse in one row). Fix direction (not applied): allow the status to truncate more aggressively / reduce gaps, or keep the collapse button pinned (e.g. `flex-shrink: 0` group with `min-width: 0` status and smaller export group), or move status out of the header row.

### BUG-2 (Major, usability) — word table shows only one word row at 1440×900; remaining words hidden in a 23 px scroll area — FIXED

- **Symptom:** For a 3-word line («Я так хочу»), the word timing table shows only the first word row («Я», 23 of 25 px visible). Rows «так» и «хочу» are completely outside the 23 px `.lyr-word-scroll` viewport (content 80 px) and require scrolling inside a 23 px-high area with overlay scrollbars (offsetWidth−clientWidth = 0). At the minimum window width 1440 px the editor column is only 326 px wide, so `.lyr-action-row` and `.lyr-word-tools` each wrap to two rows (47 px each), leaving 46 px for the whole word table (23 px header + 23 px body).
- **Repro:** 1440×900 → «Импорт» → `docs/samples/stage5-lyrics.json` → «Применить». Editor shows header «СЛОВО / НАЧАЛО / КОНЕЦ» and a single word row; scroll inside the word list to reach words 2–3. All functional tests still pass because Playwright scrolls rows into view and quick entry works.
- **Evidence:** `docs/qa/stage-5-word-table-1row.png`, `docs/qa/stage-5-lyrics.png`; `scripts/qa-stage5-layout.mjs`:
  - `wordScroll {height: 23, top: 523, bottom: 546}`, `scrollContentHeight: 80`, `scrollClientHeight: 23`, `scrollbarWidth: 0`, `overflowY: "auto"`;
  - rows: «Я» visibleHeight 23 (`visibleFraction 0.92`), «так» 0 (`0`), «хочу» 0 (`0`); `mostlyVisibleRows: 1`, `fullyVisibleRows: 0`;
  - editor 326×204; action row 47 px; word tools 47 px.
- **Likely source:** `src/styles/app.css:3778-3784` (panel height clamp 236–256 px), `:3961-3968` (`172px / minmax(0,1fr) / 194px` grid → 326 px editor), `:4061-4068` (`.lyr-editor overflow: hidden`), `:4094-4101` (wrapping action/word tool rows), `:4155-4164` (`.lyr-word-table flex: 1 1 auto; min-height: 42px`), `:4187-4191` (`.lyr-word-scroll overflow: auto`); `src/features/lyrics/LyricsPanel.tsx:951-1034` (two tool rows + word table + quick form stacked in one column). Fix direction (not applied): give the word table more vertical share (e.g. single-row compact toolbars or collapsible/overflow menu, raise panel height / collapse line list, or move quick entry into a row beside tools).

## Fix verification (UI layout fix, 2027-01-02)

Branch: `test/stage5-qa` (on top of `7abe9df`). Scope: CSS-only change in `src/styles/app.css`; no TSX, behavior, labels, tokens or palette changed.

### What changed

- **Panel height / container:** `.lyr-panel` height `clamp(236px, 29vh, 256px)` → `clamp(252px, 29vh, 256px)` and the panel is now an inline-size query container (`container-name: lyrics-panel`). At 1440×900 the panel stays **726×256**; at 1280×800 it gets 252 px instead of 232/236; at 1920×1080 it stays 256.
- **Header (BUG-1):** `.lyr-head-actions` is `flex: 0 0 auto` (never shrinks, so the collapse chevron is always pinned inside the panel), `.lyr-status` is the only flexible header item (`flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis`) and keeps the full text in its `title` tooltip; `.lyr-tabs` fixed; gap 7→6 px. At panel ≤660 px (1280 window, panel 566 px) the «Lyrics» eyebrow is hidden and tabs/chips/action buttons/export group use compact padding and font sizes so every header control fits at 566 px.
- **Editor columns (BUG-2):** `.lyr-lines-body` container queries: ≤900 px → `144px / minmax(0,1fr) / 170px`, gap 6, padding 6; ≤660 px → `126px / minmax(0,1fr) / 166px`, gap 5, padding 5. Editor column grows **326 → 386 px** at 1440×900 (**166 → 252 px** at 1280×800), so the word table fits its 4 columns and the toolbars fit in one line. Editor gap 4→3 px.
- **Toolbars:** `.lyr-action-row` / `.lyr-word-tools` are single-line `nowrap` rows (`overflow-x: auto`, 22 px high, thin 4 px styled scrollbar for classic-scrollbar environments); `.lyr-mini` is compact at ≤900 px (9 px font, 4 px horizontal padding, gap 2, nudge gap 1). At ≤707 px panel width they get a 14 px right-edge fade as horizontal-scroll affordance. At 1440×900 and 1920×1080 the controls fit with **zero overflow** (`scrollWidth === clientWidth`); at 1280×800 the rows scroll horizontally instead of wrapping into two rows and consuming the word table height.
- **Word table:** `.lyr-word-table` `min-height: 42px → 64px` (`flex: 1 1 auto`), `.lyr-word-scroll` keeps `flex: 1; min-height: 0; overflow: auto` and now measures **87 px** at 1440×900 (85 px at 1280×800) instead of 23 px.
- **Inputs:** `input.lyr-input` sets `min-height: 0; padding: 0 6px` (the global `input:not([type="range"]) { min-height: 30px }` had been forcing quick-entry inputs to 30 px and word-row inputs to 30 px inside 25 px rows). Quick-entry row is now 24 px, word-row inputs 21 px, shift input 22 px; the right column no longer overflows at 1440/1280.
- **Right column / empty state:** compact `.lyr-side` gap/padding/tap hint and single-line `.lyr-mini-row` (gap 1–2 px) at narrow panel widths so both cards including «Сдвиг всех» fit without scrolling at 1280 and 1440; empty-state buttons are `white-space: nowrap` and `.lyr-empty` wraps to two centered rows at 1280 instead of squeezing button text.

### BUG-1 before/after at 1440×900 (loaded, `Импортировано: строк 3, слов 9`)

| Metric | Before | After |
|---|---|---|
| Panel rect | 726×256 at (374, 334), right 1100 | 726×256 at (374, 334), right 1100 |
| `.lyr-head` clientWidth / scrollWidth | 724 / **741** (overflow 17 px) | 724 / **724** |
| Panel scrollWidth / clientWidth | 741 / 724 | 724 / 724 |
| `.lyr-collapse` rect | **1092.5–1116.5** (7.5 px inside panel) | **1068–1092** (24 px inside panel) |
| Collapse center inside panel / hit at center | `false` / `false` (`DIV.workspace`) | `true` / `true` (chevron SVG inside button) |
| Real mouse click at collapse center | did not collapse (unreachable) | **collapses** (`is-hidden=true`), reopens via Timeline `Timings` |
| `.lyr-status` rect | 666.1–814.6 (148.5 px, clipped) | 659.1–794.1 (135.1 px, ellipsis; full text in `title`) |
| `.lyr-head-actions` rect | 821.6–1092 with children overflowing to 1116.5 | 800.1–1092, all children inside |

### BUG-2 before/after at 1440×900 (loaded, words «Я / так / хочу»)

| Metric | Before | After |
|---|---|---|
| `.lyr-editor` | 326×204 | **386×208** |
| `.lyr-action-row` height | **47** (wrapped to 2 rows) | **22** (1 row) |
| `.lyr-word-tools` height | **47** (wrapped to 2 rows) | **22** (1 row) |
| `.lyr-word-table` height | 46 | 110 |
| `.lyr-word-scroll` rect | top 523–546, height **23** | top 468–555, height **87** |
| Word rows visible («Я», «так», «хочу») | 0.92 / 0 / 0 | **1 / 1 / 1** (25 px each = 75 px content) |
| `mostlyVisibleRows` / `fullyVisibleRows` | 1 / 0 | **3 / 3** |
| `.lyr-quick` height / quick input height | 30 / 30 | 24 / 24 |
| Word-row input height | 30 inside 25 px row | 21 inside 25 px row |

### Responsive check (headless Edge, same dev server, loaded sample)

| Viewport | Panel | Editor | `.lyr-word-scroll` | Visible rows | Head client/scrollWidth | Collapse hit / real click | Toolbar horizontal overflow | Side column scrollHeight/clientHeight |
|---|---|---|---|---|---|---|---|---|
| 1280×800 | 566×252 | 252×206 | 85 px | 3/3 (`1,1,1`) | 564 / 564 | yes / collapses | action 130 px, tools 44 px (22 px rows scroll + fade) | 206 / 206 (fits) |
| 1440×900 | 726×256 | 386×208 | 87 px | 3/3 (`1,1,1`) | 724 / 724 | yes / collapses | 0 / 0 | 208 / 208 (fits) |
| 1920×1080 | 1206×256 | 806×204 | 83 px | 3/3 (`1,1,1`) | 1204 / 1204 | yes / collapses | 0 / 0 | 204 / 204 (fits) |

At 1280×800 all header controls including the collapse chevron stay inside the panel (CSS-pixel rects verified, `elementFromPoint` at center returns the chevron, real mouse click collapses), all 3 word rows are fully visible, quick entry is 24 px, and both right-column cards fit. Empty state wraps its two action buttons onto a second row cleanly. At 1920×1080 all toolbars fit and 3 rows are visible with 8 px spare.

### Checks run (all exit 0)

- `npm.cmd run lint` — pass (`tsc --noEmit`).
- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — **9 files, 121 tests passed**.
- `npm.cmd run build` — pass (vite build; only the pre-existing >500 kB chunk warning).
- `node scripts/qa-stage5-layout.mjs` (isolated dev server `localhost:1430`, headless Edge 1440×900) — **findingsCount 0**, 0 console/page errors, empty + loaded collapse hit inside panel, regenerate evidence crops.
- `node scripts/qa-stage5-lyrics.mjs` (isolated Tauri dev, `com.lyreex.app.qastage5`, WebView2 CDP `127.0.0.1:9333`) — **95/95 checks passed, 0 failed, 0 console errors, 0 page errors**, baseline restored, exit code 0. `panelGeometry`: panel 726×256 at (374,334), head 724×34 (scrollWidth 724), editor 386×208, wordTable 386×110, quickForm 386×24, side 170×208; hit tests `quickWord`, `quickAdd`, `tapButton`, `exportLrc`, `nudge10` all `hitSelf: true, insidePanel: true, inViewport: true`, panel `scrollWidth=clientWidth=724`, `scrollHeight=clientHeight=254`. Collapse via chevron and reopen via Timeline `Timings` passed.

### Screenshots refreshed

- `docs/qa/stage-5-header-clipped.png` — rewritten by `qa-stage5-layout.mjs`; path kept for script compatibility, now shows the loaded header with all actions and the collapse chevron fully inside the panel.
- `docs/qa/stage-5-word-table-1row.png` — rewritten by `qa-stage5-layout.mjs`; path kept, now shows all 3 word rows and both single-line toolbars.
- `docs/qa/stage-5-lyrics.png`, `stage-5-import.png`, `stage-5-import-json.png`, `stage-5-table.png`, `stage-5-linked.png` — regenerated by the passing functional run (panel layout updated).
- `docs/qa/stage-5-lyrics-1280x800.png` — new: full 1280×800 window with loaded lyrics, 3 word rows visible, header and both side cards fitting.

### Remaining risks / notes

- Below ~707 px panel width (≤ ~1370 px window) toolbar rows scroll horizontally rather than wrap; at 1280×800 130 px (line actions) and 44 px (word tools) are reached by horizontal scroll, wheel/trackpad or Tab focus, with a right-edge fade as cue. All controls are usable and stay in the DOM; 1440×900 and 1920×1080 show every control with no scrolling.
- Panel height `clamp(252px, 29vh, 256px)` gives 1280×800 a 252 px panel (preview card 170 px vs 186 px before) and leaves 1440×900 / 1920×1080 at the original 256 px.
- Layout probe runs in headless Edge (browser mode); the real Tauri/WebView2 run confirms 1440×900 geometry and all functional checks. The original native save-dialog automation limitation is unchanged.

## Notes / limitations

- Native save dialog and native «Выбрать файл» OS dialogs are not automatable in this non-interactive desktop session; import used the real file input via `setInputFiles` (plus textarea paste/«Пример JSON»), export used browser-mode downloads + Tauri `write_text_file` + toolbar checks. Manual interactive-desktop QA of the save dialog flow remains pending (matches the Stage 5 report's "pending" note).
- Panel right column scrolls (`.lyr-side { overflow: auto }`); at 1440×900 after import the second card «Сдвиг всех» is still fully visible (bottom 583 vs panel content bottom 589), no clipping observed.
- CSV header toggle keeps column role assignments by index when switched off (labels become «Колонка N»); column controls worked as designed, no issue.
- When tapping a word at a playhead already past the line (armed `T` at 3.913 s on line 1 ending 2.5 s), the word is moved after its siblings and line bounds expand; validation only flags overlaps/zero-duration, not word order. Observation only, not counted as a defect.

## Screenshots

- `docs/qa/stage-5-lyrics.png` — main view: 3 lines imported, line 2 selected, linked text clip selected on Text lane, playhead 00:04.912, post-edit timings (00:02.512 / 00:04.900), OK chip.
- `docs/qa/stage-5-import.png` — import dialog with CSV mapping preview (semicolon, header, mapped columns, sample table, 2 lines / 4 words, preview lines).
- `docs/qa/stage-5-import-json.png` — import dialog with canonical JSON preview (3 lines / 9 words).
- `docs/qa/stage-5-table.png` — table view with 500 words (50 lines × 10), 500 rows, 50 linked clips on Text lane.
- `docs/qa/stage-5-linked.png` — linked clip after trim: rescaled words (Бегать 00:04.125–00:05.208), clip width 3.25 s, selected line 2.
- `docs/qa/stage-5-header-clipped.png`, `docs/qa/stage-5-word-table-1row.png` — original BUG-1 / BUG-2 evidence crops; regenerated after the fix (filenames kept for script compatibility) and now show the fixed header / 3-row word table.
- `docs/qa/stage-5-lyrics-1280x800.png` — 1280×800 responsive check: loaded lyrics panel with header, 3 word rows and both side cards inside the panel.

## Artifacts

- `scripts/qa-stage5-lyrics.mjs` — functional QA (95 checks, JSON summary on stdout).
- `scripts/qa-stage5-layout.mjs` — layout probe (2 findings, JSON summary on stdout).
- `docs/samples/stage5-lyrics.json`, `stage5-lyrics.csv`, `stage5-lyrics.lrc`, `stage5-lyrics.srt` — QA sample inputs.
- `docs/qa/stage-5-lyrics.md` (this report) + screenshots above.

## Script output summary (final run)

- `qa-stage5-lyrics.mjs`: **95 passed, 0 failed**, console errors 0, page errors 0, `allPassed: true`, exit code 0.
- `qa-stage5-layout.mjs`: **2 findings** (BUG-1, BUG-2), 0 console errors, evidence screenshots written.
- Baseline restored: media 0, clips 0, lyrics lines 0 (`hasTimeline: true` on baseline and restored state); baseline files removed; QA dev app stopped (ports 1430/9333 released).
