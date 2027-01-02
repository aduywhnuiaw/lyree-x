# Lyree X — Wave 2 audit polish (backlog closure)

Date: 2027-01-02
Worktree: `D:\.worspase_opencode\_lyree_wt\wave2-audit`
Branch: `fix/audit-backlog` (rebased onto `origin/main` `72d10df`, which
includes PR #34 hidden-by-default lyrics panel, PR #35 bundle split, PR #37
export/Whisper depth, PR #38 transition ripple fix and PR #39 packaging/OFL/
updater view-model polish; original commit `b1b9e96` was based on `dad7a56`)
Scope: remaining actionable items from `docs/qa/audit-main.md` and
`docs/qa/polish-a11y.md`: localization completion, menu/dialog focus,
`FadingName` ResizeObserver, dead-code cleanup, live regions, sub-10 px
typography and the repeatable polish probe. No broad refactors, no push/merge.

Repeatable check (run after `npm.cmd run build`; use a unique port if busy):

```powershell
$env:POLISH_AUDIT_PORT = "4216"
node scripts/polish-a11y-check.mjs
```

Updated evidence: `docs/qa/polish-a11y-results.json` (includes both
`checks.lyricsToggle` from PR #34 and `checks.wave2`), refreshed screenshots
`docs/qa/polish-a11y-1440x900.png`, `docs/qa/polish-a11y-1440x800.png`,
`docs/qa/polish-a11y-1280x800.png`. `docs/qa/audit-main.md`,
`docs/qa/audit-ui-results.json` and `docs/qa/polish-a11y.md` are kept as
historical baselines.

## Integration with origin/main 72d10df

- Rebased `5097204` (previously on `1074a47`) onto `72d10df` (adds PR #38
  transition ripple fix and PR #39 packaging/OFL/updater view-model polish).
- Kept lazy `Suspense`/`lazy` wrappers and mount-on-demand logic for
  ExportDialog, GeneratePanel, TextInspector, WhisperDialog,
  LyricsImportDialog, UpdateDialog and SpikePanel; kept lazy Pulse apply in
  Timeline; kept the Lyrics panel hidden by default (`timingsOpen=false`) and
  the Timeline «Тайминги» toggle (`active`, `aria-expanded`,
  `aria-controls="lyrics-panel"`, chevron collapse); kept `id="lyrics-panel"`
  and lazy dialog mount state in LyricsPanel.
- Preserved all wave2 fixes on top: FadingName ResizeObserver, File/Project
  menu helpers + ArrowDown open, Timeline roving focus/markers/shortcuts trap,
  localization, live regions and typography CSS.
- Resolved the single rebase conflict in `src/features/settings/SettingsPanel.tsx`:
  kept PR #39's `describeSettingsView(updater, onOpenUpdate)` view-model
  refactor (`view.versionLabel`, `view.status`, `view.checkAction`, etc.) and
  the wave2 localized channel badge `Стабильная`; `UpdateDialog`,
  `UpdateBanner` and `updatePresentation.test.ts` remain untouched from PR #39.
- `ContextPanels.tsx` duplicate `SettingsContextPanel` removal merged cleanly
  (both branches removed it); kept wave2 localized panel eyebrows.
- Merged `scripts/polish-a11y-check.mjs`: PR #34's `lyricsToggle` block and
  open-panel clicks in sections 1/4 stay intact; wave2 section 7b/7c opens
  the panel from the Timeline pill before `.lyr-` interactions/header
  measurement, and all lazy dialogs are awaited via `waitForSelector`.
  `scripts/audit-ui.mjs` static list drops the removed `TimingsDialog`.
- Combined docs: `docs/WHISPER.md` keeps PR #37/#39 model-cache &
  packaging docs and the wave2 removal/label note; `CHANGELOG.md` adds the
  wave2 polish entry beside PR #34's UI-polish and PR #39 packaging sections.

---

## Before / after

| # | Area | Before | After / evidence |
|---|---|---|---|
| 1 | Localization: Clip inspector | English headings/fields (`Inspector`, `Transform`, `Compositing`, `Time`, `Color`, `Audio`, `Transition → next clip`, `Blend`, `Reverse`, `Type`, `None`, `Next`, `Overlap`), English blend/transition option labels. | Russian UI labels and options while values/ids stay stable: `Трансформация`, `Композитинг`, `Время`, `Цвет`, `Звук`, `Переход → следующий клип`, `Наложение`, `Реверс`, `Тип`, `Нет`, `Следующий`, `Перекрытие`, `исходник … с`; eyebrow `Клип · Видео`; blend options `Обычный … Сложение`; transition options `Нет, Кроссфейд, Затемнение в чёрный, Затемнение в белый, Глитч, Сдвиг, Приближение, Резкая панорама`. Probe `clipInspector` + `clipEnglish` (empty). |
| 1 | Localization: Whisper / Lyrics / Pulse | `Extract timings` trigger, dialog title, Review eyebrow, empty-state copy and action button in English; LyricsPanel eyebrow `Lyrics` and placeholders `word/start/end`; Pulse presets `Calm/Balanced/Hype`; Generate `Beat-slice`; Settings badge `Stable`; Export eyebrow `Stage 10 · Export`; ContextPanels eyebrows `Lyrics/Text/Presets/Effects`; Text animation `Pop`; FX labels `Grain/Leak/Glitch`; timeline shortcut labels mixed English. | Trigger/title/action `Извлечь тайминги`, eyebrow `Проверка`, model filter `Модель Whisper`, `Переменная: …`; LyricsPanel eyebrow `Лирика`, placeholders `слово/начало/конец`; Pulse labels `Спокойно/Баланс/Энергия` (ids `calm/balanced/hype`, unit-tested); Generate `Бит-слайс` and `сид`; badge `Стабильная`; eyebrow `Экспорт`; eyebrows `Лирика/Текст/Пресеты/Эффекты`; animation `Скачок`; FX labels `Зерно/Засвет/VHS/Глитч`; shortcut labels cleaned. Probe `translatedStrings` pass; English scan of default screen, Whisper dialog and clip inspector: `{texts: [], attrs: []}` outside technical allowlist (`BPM`, `fps`, `VFR`, `OK`, `LRC/SRT/JSON/CSV`, `IN/OUT`, codec/pro app tokens, `OFL`, filenames/paths/user data). |
| 2 | Menu roving focus & return | File/Project menus had roving focus; Timeline edit/context/marker menus and marker list opened without focusing items; `?` shortcuts dialog did not trap Tab or restore focus; media context menu had no roving focus. | Shared pure/DOM helpers in `src/lib/focusNavigation.ts` (+ `focusNavigation.test.ts`): ArrowUp/Down/Home/End, wraps, skips disabled/`aria-disabled`/hidden items, native Enter/Space activation, Escape closes. Timeline edit menu, clip/lane/marker context menus, marker list, MediaPanel asset menu and File/Project menus use them; triggers support ArrowDown; Escape restores trigger/return target (timeline section/media panel fallback, never BODY); `?` dialog focuses close button, traps Tab/Shift+Tab and restores the opener. Probe `menus` & `shortcuts` pass (edit skips 11 disabled items; marker list Space jumps to `00:08.000` and returns focus; 6 trap stops inside shortcuts; all roles `menu`/`menuitem`/`dialog` preserved). |
| 3 | `FadingName` resize/title | Measured overflow only on text change and `document.fonts.ready`; window resize/layout changes could leave stale `.is-faded`. | `useLayoutEffect` attaches `ResizeObserver` to the name span (window `resize` fallback) with cleanup; still re-measures on `text` change and font ready. Probe: long project title sets `.is-faded` after open; widening the chip to 900 px clears `.is-faded` via ResizeObserver (`clientWidth 787`, `overflow false`). |
| 4 | Dead code cleanup | Unused legacy `src/features/timings/TimingsDialog.tsx`; unused `SettingsContextPanel` export in `ContextPanels.tsx`. | Removed both; `scripts/audit-ui.mjs` static file list updated; `docs/WHISPER.md` wording updated. No imports remained (`grep`). Dead legacy CSS was intentionally left untouched (optional and conflict-prone); see remaining backlog. |
| 5 | Live regions | `.lyr-status` / `.lyr-whisper-note` only had `role=status`; media import progress, Export notice and Whisper notice lacked explicit polite live region; media error/skipped already announced. | Added `aria-live="polite"` to `.lyr-status`, `.lyr-whisper-note`, Export notice, Whisper notice; MediaPanel `.import-progress` is `role="status" aria-live="polite"`. Probe verifies the visible LyricsPanel status `role=status`, `aria-live=polite` (`Текстовые клипы синхронизированы`). |
| 6 | Sub-10 px typography | Audit: 96 elements / 89 groups under 10 px (7 px ruler time, 7.5 px marker labels/track counts, 8 px track letters/badges, 8.5 px ruler bar/section chips, etc.). | Raised key visible text: ruler bar 8.5→10, ruler time 7→9 (9 px remains reserved for ruler ticks per `MASTER.md`), track M/S/L 9→10, track count 7.5→10, clip label 9→10, marker label 7.5→10, marker list/menu labels 9–10, marker jump time 8→10, section chip 8.5→10, media badge 8→10, media meta 8.5→10, media/badge/summary/file-menu labels 9.5→10, FX toggle 8→10, clip/transition/effect badges 7–8.5→9–10, lyrics chips/status/headers/meta/placeholders panel labels 8–9→9–10, clip inspector labels 8.5–9.5→10, text inspector mini/hex/font info/badges 8.5–9.5→10, whisper/export probe small labels 8.5–9.5→10, preview HUD 9.5→10. Probe font sizes: `rulerBar 10, rulerTime 9, trackButton 10, trackCount 10, clipLabel 10, markerLabel 10, sectionChip 10, mediaBadge 10, mediaMeta 10`; small-text ledger `4 groups / 40 nodes` (32 ruler ticks at 9 px, 4 mono 9.5, 2 mono 9, 2 zero-size). |
| 7 | Layout regression guard after typography/localization | 1440×900/1440×800 toolbar 40 px; 1280×800 wraps 61 px; lyrics header fits; PR #34 hides Lyrics by default (preview ~472 px closed, ~206 px open at 1440×900). | Unchanged: 1440×900 & 1440×800 toolbar 40 px, 1280×800 61 px, `scrollWidth == clientWidth` / no horizontal overflow at all three; status visible 15 px, snap select 60 px, HUD/SAFE overlap false; lyrics header overflow 0 at 1440 and 1280 with panel opened; track label controls stay inside their 56 px rows. Probe `lyricsToggle.ok=true` (initial hidden/display none/aria-expanded false → open → close → reopen → chevron collapse; preview height 472→206→472). |

---

## Verification run

Commands (PowerShell, worktree root):

```powershell
npm.cmd install --no-audit --no-fund
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
npm.cmd run check:bundle
node scripts/check-licenses.mjs
node --test scripts/release-scripts.test.mjs
$env:POLISH_AUDIT_PORT = "4217"
node scripts/polish-a11y-check.mjs
```

Results (rebased tree on `origin/main` `72d10df`):

- `npm.cmd run lint` — clean.
- `npm.cmd run typecheck` — clean.
- `npm.cmd run test` — **29 files / 383 tests passed** (PR #34/#35/#37/#38/#39 baseline incl. 12 `updatePresentation` tests and transition ripple tests, plus wave2 additions: `src/lib/focusNavigation.test.ts` and label guards in `presets.test.ts` / `timeline/types.test.ts`).
- `npm.cmd run build` — success; code-split output (`dist/assets/index-*.js` initial 538.50 kB, ExportDialog/WhisperDialog/GeneratePanel/TextInspector/generator/UpdateDialog/SpikePanel/LyricsImportDialog chunks lazy, no `.map`).
- `npm.cmd run check:bundle` — **PASS**; initial JS 538.50 kB raw / 162.29 kB gzip (budgets 600/180), entry CSS 128.07 kB / 21.30 kB gzip (budgets 160/30), all 9 heavy feature chunks lazy.
- `node scripts/check-licenses.mjs` — **89/89 checks passed** (incl. PR #39 OFL font notices/resources).
- `node --test scripts/release-scripts.test.mjs` — **14/14 release-script tests passed**.
- `POLISH_AUDIT_PORT=4217 node scripts/polish-a11y-check.mjs` — all existing checks pass plus new `checks.wave2.pass` all `true` and `checks.lyricsToggle.ok=true`:
  - `lyricsToggle`: hidden by default (`display: none`, `aria-expanded=false`, preview 472 px) → open (`aria-expanded=true`, preview 206 px) → close → reopen → chevron collapse; `ok: true`.
  - `fileMenu`, `projectMenu`, `editMenu`, `markerList`, `clipContext`, `laneContext`, `markerContext`, `mediaContext`, `shortcutsDialog` — pass.
  - `englishScan`, `translatedStrings` — pass (no English chrome outside allowlisted technical tokens/user data; default/whisper/clip scans all `{texts: [], attrs: []}`, Settings badge `Стабильная`).
  - `typographyFloor` — pass; `smallTextGroups 4`, `smallTextElements 40`; lyrics header overflow 0 when panel is opened.
  - `fadingName` — pass (title overflow fade + ResizeObserver recalculation clears `.is-faded` at 787 px client width).
  - `liveRegions` — pass.
  - 0 console errors / page errors / CSP violations across all probe contexts; 0 source maps; refreshed screenshots have the Lyrics panel hidden by default as on current main.

## Remaining backlog / non-goals

- **Deep dictionary extraction**: strings are translated in place, still not externalized to one shared RU dictionary; technical tokens (`BPM`, `fps`, `VFR`, `OK`, `LRC/SRT/JSON/CSV`, `IN/OUT`, codec/format names) remain intentionally bilingual, and the dev-only `?spike=auto` panel is untouched.
- **Dead CSS / token hygiene**: legacy static-shell CSS (~320 lines), raw hex/radii consolidation from audit #15/#16 are not removed/changed to avoid conflicts and risky selector loss.
- **Typography floor**: toolbar time/zoom/BPM values remain 9–9.5 px because the 1440 toolbar has zero horizontal slack; ruler time is 9 px by design; remaining sub-10 px nodes are tertiary/hidden or toolbar tokens.
- **Menus beyond scope**: menus do not close on Tab (Escape/action/outside click closes); media rows remain mouse/double-click targets (not tabbable) — separate accessibility enhancement.
- **Remaining non-goals**: dead timeline strip/resizable height, zoom transition perf spikes, font subsetting, clean-VM Tauri/WebView2 release QA (bundle splitting, export/Whisper depth, transition ripple fix and packaging/OFL/updater view-model work are now merged via #35/#37/#38/#39 and guarded by `check:bundle`, `check-licenses` and release-script tests).
