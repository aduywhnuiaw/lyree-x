# Lyree X — polish / accessibility pass (audit findings)

Branch: `fix/polish-accessibility`, rebased onto `origin/feat/export` `9cbe828`
(current main `f796ec6` + Stage 10 Export + Stage 7 Whisper + Stage 5 layout fix
+ audit docs).
Related audit: `docs/qa/audit-main.md`, `docs/qa/audit-ui-results.json` (Stage 4
baseline). `scripts/audit-ui.mjs` is that historical Stage 4 script; the
current-main repeatable probe for this pass is `scripts/polish-a11y-check.mjs`.

Repeatable check:

```
npm.cmd run build
node scripts/polish-a11y-check.mjs
```

Raw results: `docs/qa/polish-a11y-results.json`; screenshots:
`docs/qa/polish-a11y-1440x900.png`, `polish-a11y-1440x800.png`,
`polish-a11y-1280x800.png`. The probe serves `dist/` with the exact production
CSP from `src-tauri/tauri.conf.json` and mocked Tauri IPC (baseline + empty
projects). No application data is touched.

---

## Before / after

| # | Finding | Before (audit / pre-fix probe) | After (rebased current main) |
|---|---|---|---|
| 1 | Global `Tab` navigation | `App.tsx` and `Timeline.tsx` cancelled `Tab` on `window`; pointerdown blurred active element. Audit: 10×`Tab` / 3×`Shift+Tab` stayed on `BODY`, `tabMoved=false`. | Both global `Tab` overrides removed. 14×`Tab` produced 14 distinct stops (`Файл` → project chip → window controls → 7 rail sections → seed → …); `Shift+Tab` moves back; no `BODY` stops. |
| 2 | Focus indicators | Topbar FILE/project chip/window controls and snap select `outline:none`; inputs only 1 px border tint (1.91:1). | All 13 focus probes show `outline` (buttons/select/snap) or `box-shadow` (inputs/textarea); BPM pill gets `.bpm-pill:focus-within` + accent ring; mouse click yields `focusVisible=false`. Focus ring contrast: accent vs border **5.65:1**, steel vs border **7.39:1** (≥3:1). Whisper field focus rules aligned to the same accent ring. |
| 3 | Escape commits cancelled BPM/offset | BPM `200` + `Escape` left input/state `200`; offset `0.500` + `Escape` committed `0.5` and closed Tempo. | BPM: `200` + `Escape` → input `127.96`, state `127.96`; `Enter` with `140` still commits `140`. Offset: `0.500` + `Escape` → input `0.140`, state `0.14`, Tempo stays open; second `Escape` closes Tempo and returns focus to `Темп`. Also fixed same stale-closure cancel in Generate seed (`999` → `4821`), Text inspector textarea, Clip inspector number fields (`0.5` → `0`). |
| 4 | Rail navigation lied (5/7 items showed Generate) | Audit: Lyrics/Text/Effects/Presets/Settings highlighted but context stayed Generate; inspector tabs static. | All 7 rail buttons switch the context panel and match active highlight (`aria-current="page"`): Генерация → GeneratePanel; Медиа → MediaPanel; Тайминги → lyrics summary/launcher + opens the existing `LyricsPanel` under the preview; Текст → quick text style controls; Пресеты → built-in/custom preset list + font list; Эффекты / Настройки → honest placeholders. Inspector tabs `Текст / Эффекты / Настройки` switch content (`role=tablist/tab/tabpanel`). Export/Whisper additions in App/LyricsPanel preserved. |
| 5 | Dialog focus / Space behavior | Stage 4 `TimingsDialog` focused Close on open; `Space` closed it. Stage 5 replaced it with inline `LyricsPanel`; new Import/Whisper/Export Radix dialogs had no focus restore to trigger. | `Space` on focused Lyrics `Добавить строку` toggles playback (`Играть` → `Пауза`) and does **not** activate the button; typing `с л о` in quick-word input keeps text and does not split/delete clips or add markers. `LyricsImportDialog` traps 12 Tabs inside, accepts typing, closes on Escape and restores focus to `Импорт`. `WhisperDialog` traps 10 Tabs inside, Escape closes, focus returns to `Extract timings` trigger. `ExportDialog` (from topbar and from File → `Экспорт…`) traps 12 Tabs inside, Escape closes, focus returns to topbar `Экспорт`. Shared `useDialogReturnFocus` handles all three externally-controlled Radix dialogs. |
| 6 | Pluralization | Runtime: `1 words`, `0 assets`, `1 cuts`, `1 сцен`, hardcoded `секций`/`шотов`/`seed` forms. | Shared `pluralRu`/`pluralizeRu` (`src/lib/plural.ts`, tested for 0/1/2/5/11/21/22/25/101/111): `4 актива`, `1 сцена`, `5 секций`, `21 шот`, `0 активов`, `1 строка`, `1 слово`; no bad forms in baseline/empty probes (`badStrings=[]`). Legacy unused `TimingsDialog` strings also updated. |
| 6b | Core chrome localization (partial) | Topbar `FILE/EDIT…`, file menu, rail, preview HUD, Generate/Media chrome, timeline toolbar/context/edit/marker menus, track names and `Mute/Solo/Lock/Hide` aria labels in English. | Core shell/timeline/menus/track aria labels translated to Russian (`Файл`, `Правка`, `Экспорт`, `Генерация`, `Медиа`, `Тайминги`, `Пресеты`, `Настройки`, `Правка`, `Маркеры`, `Список маркеров`, `Звук/Соло/Блокировка/Видимость`, display mapping `Text/Video/Audio` → `Текст/Видео/Аудио`). Export/Whisper dialog labels remain Russian/new Stage 7 `Extract timings` left as landed. |
| 7 | Targets, contrast, inert controls | Track buttons 17×17; marker list height 22; media star 22×24. Contrast failures: preview footer 4.23, banned row name/meta 3.66/2.40, hidden track controls 2.84, input focus 1.91, `SAFE` 1.96; latent `--content` 4.33. Inert 16:9/topbar placeholders/preview buttons looked enabled. | Track buttons **24×24** (16 instances), marker list 24 high, media star 24×24, marker width 24. Contrast: preview footer **7.27**, banned row opacity 1 / name **7.49** (only thumbnail dimmed), hidden track label opacity 1 / name **7.49**, input ring **5.65**, `SAFE` alpha .5 (hidden on small previews), `--content` → `#9d84bd` (**5.32** on panel). Placeholder topbar menus and preview skip/volume/fullscreen are `disabled` with `«скоро»` titles; `16:9` remains disabled; `Экспорт` is wired to `ExportDialog` as Stage 10 requires. |
| 8 | Menus & states | File/project/context/marker menus had no roles or focus; marker list accessible name was `"2"`; `.tool-pill` had no hover/active; ghost/icon/play/rail/file-menu-item active == hover. | File/project/context/media/marker/edit menus are `role=menu` with `role=menuitem` items; file/project menus focus first item, Arrow/Home/End move, `Escape` restores trigger; marker button `aria-label="Список маркеров: N"`; Tempo popover focuses `TAP` and restores `Темп`. Interaction probes: tool-pill hover/active, ghost active, icon-button active, play active, rail active, file-menu-item active all change; disabled `opacity .45 / cursor not-allowed`. |
| 9 | Source map leaked | `vite.config.ts` `sourcemap: true`; Stage 10 build emits a large `.js.map`. | `sourcemap: false`; `dist/assets/*.map` count **0**. Build: JS 1,287.76 kB, CSS 121.72 kB (includes Stage 10 + Whisper). |
| 10 | Toolbar / preview overflow | Pre-fix current main at 1440×900: toolbar `1425/1418` (7 px overflow), snap select **24 px**; audit 1280: `1344/1258`, snap 24.1, Tempo/status clipped; HUD/SAFE overlapped. | 1440×900 and 1440×800: toolbar `1418/1418`, height **40**, all children inside, status 15 px single line, snap select **60 px**. 1280×800: toolbar wraps to **61 px**, `1258/1258`, no horizontal overflow, all children inside, status visible 15 px, snap 60 px. HUD/SAFE overlap `false` at all three; `SAFE` caption hidden when preview stage ≤200 px high. |

---

## Integration with Stage 10 Export / Stage 7 Whisper / Stage 5 layout

- Rebased `86a25d4` onto `origin/feat/export` `9cbe828`.
- `src/App.tsx`: sole conflict — kept Stage 10 `ExportDialog`, `exportOpen`,
  `Экспорт…` file-menu item and active `Экспорт` button, translated labels and
  added `role=menuitem`/`role=separator`; kept rail switching, context panels,
  inspector tabs, focus restoration. Added `exportButtonRef` as focus fallback.
- `src/styles/app.css`: auto-merged; Stage 5 `.lyr-panel` container layout,
  Whisper header compaction `@media (max-width:1599px)`, Whisper/Export dialog
  styles and the polish CSS/overflow rules all remain. Only conflict-adjacent
  change: Whisper select/textarea focus now uses accent border + 1 px ring.
- `src/features/lyrics/LyricsImportDialog.tsx`, `features/whisper/WhisperDialog.tsx`,
  `features/export/ExportDialog.tsx`: shared `useDialogReturnFocus` hook in
  `src/lib/dialogFocus.ts`; close auto-focus returns to the opener/fallback
  trigger. Export refresh icon got an explicit `aria-label`.
- `Timeline.tsx` / `types.ts` / `LyricsPanel.tsx`: auto-merged; Stage 7 Whisper
  trigger/dialog, Stage 10 clip fields and Stage 5 layout changes preserved.

---

## Verification

- `npm.cmd run lint` — clean
- `npm.cmd run typecheck` — clean
- `npm.cmd run test` — 23 files, 300 tests passed
- `npm.cmd run build` — success, 0 `.map` emitted
- `node scripts/polish-a11y-check.mjs` — all probes pass; 0 console/page/CSP
  errors across contexts:
  - Tab: `tabMoved=true`, 14 unique stops, Shift+Tab works
  - Focus rings: 13/13 probes have indicator; pointer click `focusVisible=false`
  - Escape cancel: BPM `127.96`, offset `0.140` (menu stays open), seed `4821`,
    inspector `Я ТАК ХОЧУ`, clip X `0`
  - Dialogs: Import 12 Tabs trapped / focus → `Импорт`; Whisper 10 Tabs trapped
    / focus → `Extract timings`; Export 12 Tabs trapped / focus → topbar
    `Экспорт` (both topbar and File menu open paths)
  - Rail: 7/7 headings + active highlight match; inspector tabs switch correctly
  - Layout: 1440×900/1440×800 toolbar 40 px, snap 60, status 15 px; 1280×800
    toolbar wraps 61 px, no overflow; HUD/SAFE overlap false
  - Contrast: footer 7.27, banned row 7.49, hidden track 7.49; plural `bad=[]`
  - States: ghost/tool-pill/icon/play/rail/menu active ≠ hover; disabled styled
- Artifacts: `docs/qa/polish-a11y-results.json`, `docs/qa/polish-a11y-*.png`.

---

## Remaining audit findings / risks not fully addressed

- **#6 Empty state / static preview:** demo lyric + static HUD/timecode and
  inspector stay populated on an empty project; preview play only toggles local
  icon.
- **#7 Deep localization:** Clip inspector, `Extract timings` Whisper trigger /
  title, some LyricsPanel placeholders, Pulse preset labels (`Calm`/`Balanced`/
  `Hype`), transition names and legacy `TimingsDialog` remain partly English;
  no single externalized dictionary.
- **#11 Typography floor:** sub-10 px text (7 px ruler times, 8 px track
  letters, 8.5 px chips) remains; only cheap hit-target fixes were done.
- **#12 Menu focus management partial:** Timeline context/edit/marker menus have
  roles/items but not full roving focus on open; shortcuts dialog not
  focus-trapped; media rows not keyboard-focusable; some async warnings lack
  live regions.
- **#13/#15/#16/#17:** full disabled token palette, raw hex/radii cleanup, dead
  CSS, timeline dead strip / resizable height untouched.
- **#18 fonts:** source map fixed; font subset pruning not done.
- **#19 performance:** `.tl-clip` zoom transitions and stress-200 spikes
  untouched.
- **#20:** `FadingName` ResizeObserver not added; live regions partial.
- **Stage 10 / Whisper runtime:** dialogs were exercised under mocked Tauri IPC
  in headless Edge, not real WebView2/NVENC/whisper.cpp; real export/whisper
  flows still rely on their Stage 7/10 QA scripts and clean-VM QA.
- **Layout at 1280×800** (below Tauri `minWidth: 1440`): toolbar wraps to two
  rows (61 px); at 1440 it stays single-row.
