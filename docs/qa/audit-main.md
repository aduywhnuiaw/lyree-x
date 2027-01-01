# Lyree X — UI/UX, accessibility and performance audit (main / Stage 4)

Date: 2027-01-02
Branch: `docs/ui-audit` (based on `main` = `3d9c4d3`, Stage 4 final + security baseline)
Scope: current `main` only (no Stage 5+ work). Application source was **not** modified; only audit artifacts were added.
Method: production-like build (`npm.cmd run build`) served locally with the **exact production CSP** from `src-tauri/tauri.conf.json`; Edge (Chromium) headless via `playwright-core`; Tauri IPC mocked in-page (`window.__TAURI_INTERNALS__`) with deterministic fixtures (8 media items, 5 clips, 2 markers, full analysis; empty project; 200-clip stress project).
Repeatable script: `node scripts/audit-ui.mjs` (after `npm.cmd run build`). Raw data: `docs/qa/audit-ui-results.json`.

Limitations:
- Tauri IPC and `convertFileSrc` are mocked; Tauri's own runtime CSP injection, WebView2 media playback and real Rust commands were not exercised here (Stage 4 functional QA + clean-VM Stage 11/13 QA cover those).
- Headless Chromium reported a ~180 Hz rAF cadence (5.6 ms baseline frames); performance numbers are relative sanity data, not absolute 60 Hz FPS guarantees.
- `1280×800` is **not reachable in the packaged app** by design (`MASTER.md`: "No 1280 layout"; `tauri.conf.json` `minWidth: 1440`). It is still measured below because the audit checklist asks for it; the reachable minimums are `1440×900` and `1440×800`.

---

## 1. Prioritized findings

Severity key: **blocker** (release/data-loss/crash), **high** (breaks a core workflow or WCAG A/AA), **medium** (visible defect / compliance gap with workaround), **low** (polish), **nice-to-have**.

| # | Severity | Area | Finding | Evidence (file:line + measurement) | Concrete fix | Verification |
|---|---|---|---|---|---|---|
| 1 | **high** | Accessibility / keyboard | **Keyboard focus navigation is globally disabled.** `Tab` is cancelled on `window`; clicking anywhere blurs the active element. Only Radix dialogs remain tabbable. 10×`Tab`/3×`Shift+Tab` left `document.activeElement === BODY` every time; 89 focusable controls are unreachable from the keyboard. | `src/App.tsx:362-385` (Tab `preventDefault` + `blur`), `src/App.tsx:343-360` (pointerdown blur), `src/features/timeline/Timeline.tsx:1389-1392` (second Tab kill). Results: `a11y.tabMoved = false`. | Remove the global `Tab` suppression and the blanket pointerdown blur (keep `:focus-visible` styling so mouse users see no ring). If the topbar must stay mouse-first, use roving `tabindex` rather than removing Tab. Keep the Radix dialog as the only focus trap. | `scripts/audit-ui.mjs`: `tabMoved === true`, Tab reaches FILE → toolbar → timeline → inspector; Shift+Tab reverses. |
| 2 | **high** | Accessibility / focus visibility | **Focus indicator missing on key controls; inputs show only a 1 px border tint with 1.91:1 contrast change.** | `src/styles/app.css:81-90` sets `outline: none; box-shadow: none` for `.app-menu-item`, `.project-chip`, `.window-control` (even `:focus-visible`). `app.css:2598-2606` `.tl-snap select { outline: none }`; `app.css:3134-3157` `.bpm-input` outline none and no parent `:focus-within`; `app.css:667-672` inputs/selects/textarea switch border to `rgba(163,184,108,0.5)` (effective `#58633e` vs `#31353c` = **1.91:1**, below 3:1). Probe: FILE/chip/window control → `indicator: none`; snap select → `none`; BPM input / textarea / select → `border-color` only. | Use a 2 px `:focus-visible` ring (`--steel` or dual-ring with dark offset) on every interactive control including topbar buttons, project chip, window controls, `.tl-snap`, `.bpm-input` (`.bpm-pill:focus-within`), inputs/selects/textarea and `.word-row input`. Do not rely on border tint alone; ensure ≥3:1 change against adjacent colors. | Audit probe `indicator` is `outline`/`box-shadow` for all probes and focus border contrast ≥3:1; screenshot of keyboard-focused FILE button, BPM input and snap select. |
| 3 | **high** | Bug / number inputs | **`Escape` in BPM and grid-offset fields commits the cancelled value instead of reverting.** Typing `200` in BPM then `Escape` leaves input `200` and `timeline.settings.bpm = 200`. Typing `0.500` in offset then `Escape` leaves `offset = 0.5` **and** closes the Tempo popover. | `src/features/timeline/Timeline.tsx:2499-2506` + `613-624` (`commitBpm`), `2604-2611` + `626-637` (`commitOffset`), and Tempo menu Escape handler `390-394` (does not ignore inputs). Cause: `setDraft(...)` then `blur()` synchronously fires `onBlur` whose closure still sees the typed value. Results: `bugs.escapeInBpmInputCommitsValue = true`, `afterBpmEscape {inputValue:"200", stateBpm:200}`, `escapeInOffsetInput {tempoMenuStillOpen:false, stateOffset:0.5}`. | Hold a `cancelEditRef` (set before `blur()`) and skip `commitBpm`/`commitOffset` when set, or commit explicitly on Enter/blur only when not cancelled; read draft via ref. In the Tempo popover Escape handler, return early if `event.target` is an input/select; first Escape reverts the field, second closes the menu. | Script asserts: type 200 → Escape → input `127.96`, state bpm unchanged, offset Escape reverts to `0.140` and menu stays open. |
| 4 | **high** | Bug / Timings dialog keyboard | **Tap-sync `Space` closes the dialog instead of tapping a word.** On open, Radix focuses the header Close button (`aria-label="Закрыть"`); pressing `Space` activates it (dialog closes). The Space tap handler deliberately ignores `BUTTON` targets. | `src/features/timings/TimingsDialog.tsx:119-144` (ignores `BUTTON` at `133`), `387-407` (Close button near top of DOM), `528-535` (tap card). Results: `dialog.initialFocus = BUTTON "Закрыть"`, `spaceClosesDialog = true`, `openAfterSpace = false`. | Focus the dialog body or tap-sync control on open (`onOpenAutoFocus` on `Dialog.Content`), not the close button. In the Space handler, only skip text inputs/textareas/selects/contenteditable (and don't fire when modifiers held); `preventDefault()` before tapping. Add visual "armed" feedback when tapping. | Open dialog → activeElement inside `.timing-side` or dialog content; `Space` increments word timing and dialog stays open. |
| 5 | **high** | UX / navigation truth | **Rail navigation lies: 5 of 7 items show the Generate panel.** Clicking Lyrics / Text / Effects / Presets / Settings sets the active rail highlight but the panel keeps heading «Generate» / eyebrow «Pulse engine». Only Media and Generate switch views. Inspector tabs Text/Effects/Settings also never switch (`Text` stays active). | `src/App.tsx:55-63` (7 nav items), `598-605` (only two context views), `667-673` (static inspector tabs). Results `a11y.nav.navResults`; screenshot `docs/qa/audit-nav-settings-mismatch.png`. | Until panels exist, render only implemented sections (Generate, Media) or disable unimplemented rail items with a "скоро" tooltip. If placeholders must stay, show a real "Settings/Lyrics — soon" empty panel instead of Generate; make inspector tabs either functional or clearly disabled. | Script loops all rail items and asserts heading matches clicked section or item is disabled; inspector tab click changes content or is disabled. |
| 6 | **medium** | UX / placeholders | **Enabled-looking shell controls are inert.** Export, 16:9 aspect, topbar EDIT…HELP (`title="EDIT — placeholder"`), «Новый seed», Generate draft, preset rows, variants, inspector «Apply to all lines» all produce no observable change. On an empty project the preview still shows «Я ТАК ХОЧУ», «128 BPM», «Bar 7 · Chorus» and the inspector stays populated; Timings dialog header is hardcoded «128 BPM». | `src/App.tsx:499-510` (placeholder menus), `531-538` (Export/16:9), `607-662` (static preview HUD/footer), `666-753` (static inspector), `src/features/generate/GeneratePanel.tsx:8-64`, `src/features/timings/TimingsDialog.tsx:400-402`; empty-state screenshot `docs/qa/audit-empty-media.png`; `a11y.nav.inert` all `changed: false`. | Add `disabled` + tooltip («Появится в следующих этапах») to not-yet-wired controls, or hide the preview text/inspector body when the loaded project has no clips/timeline data. Drive preview HUD/BPM/footer from timeline settings/analysis/playhead once Stage 6 lands. | Visual check at empty project and default project; DOM test that inert controls are disabled or removed. |
| 7 | **medium** | Localization (RU UI) | **Mixed Russian/English UI: `lang="ru"` page with most chrome, menus, Timings dialog and several aria-labels in English.** Russian appears only in analysis popover, media context menu, notices/hints and a few aria-labels; everything else is English (inventory in §4). This also makes screen readers pronounce English labels with Russian phonetics. | `index.html:2`; `src/App.tsx:33-42, 419-445, 478-496, 506, 522, 536, 607-753`; `src/features/timeline/Timeline.tsx:230-236, 116-125, 145-151, 2453, 2461, 2511, 2533, 2575, 2698, 2710, 2756-2781, 2861, 2993-3064`; `src/features/media/MediaPanel.tsx:491-499, 542-553, 626-629`; `src/features/timings/TimingsDialog.tsx:390-396, 414-424, 460-471, 514-544, 550-596`; `src/features/generate/GeneratePanel.tsx:8-64`. Runtime scan: 47 visible English text nodes + 28 English `title`/`aria-label` attributes on the default screen alone; dialog and menus add ~35 more. | Make a product decision and enforce it: externalize all UI strings into one RU dictionary (and an EN dictionary for technical tokens such as BPM, fps, VFR, TAP, 16:9). Translate track names, context menus, marker menu, file menu, Timings dialog and `aria-label`s (`Mute Text` → «Выключить звук: Текст» etc.). Keep `lang="ru"` consistent with default locale. | Grep/DOM scan has no Latin-only visible strings outside the technical allowlist; `english.attrs` empty except tokens. |
| 8 | **medium** | Localization / pluralization | **Pluralization and grammar defects.** «1 words · 0.40 s», «Line 05 / 05 · 1 words», «0 assets · 00:00» / «8 assets», «1 CUTS» / «3 CUTS», tooltip «1 сцен» (should be «1 сцена», «2 сцены», «5 сцен»). | Runtime: `a11y.dialog.pluralization {editorHead:"1 words · 0.40 s", foot:"Line 05 / 05 · 1 words"}`; `src/features/timings/TimingsDialog.tsx:463, 589`; `src/features/media/MediaPanel.tsx:544, 629, 628`; empty project `POOL 0 assets · 00:00`. Timeline section helper `pluralSections` (`Timeline.tsx:238-248`) is correct, so pattern exists. | Add a shared `plural(n, one, few, many)` / `Intl.PluralRules` helper and use it everywhere (`секция/секции/секций`, `слово/слова/слов`, `актив/актива/активов`, `сцена/сцены/сцен`, `дубль/дубля/дублей`). Format `0.40 s` as `0,40 с` or `0.40 s` consistently. | Unit tests for 0/1/2/5/11/21/22/25; audit script asserts no `1 words`/`1 assets`/`1 сцен`. |
| 9 | **medium** | Layout / timeline toolbar | **Timeline toolbar has zero slack at the minimum 1440 width and breaks at 1280.** At `1440×900`/`1440×800` the toolbar content is `1418/1418 px`; with the analysis confidence dot the status block wraps to two lines (30 px high, «fps» alone on line 2). At `1280×800` content is `1344 px` in a `1258 px` toolbar: `overflow-x: auto; overflow-y: hidden` clips Tempo/status off the right edge and the snap select collapses from `78.6 px` to `24.1 px` (value «1/4» hidden; only the chevron remains). Adding any longer translated label will overflow at 1440 too. | `src/styles/app.css:1316-1325, 1356-1366, 2580-2584` (toolbar overflow), `src/features/timeline/Timeline.tsx:2339-2674`; measurements in `docs/qa/audit-ui-results.json.layouts`; screenshots `audit-1440x900-generate.png`, `audit-1280x800-media.png`. | Make the toolbar responsive: let the status `flex: 0 0 auto; white-space: nowrap`, give `.tl-snap select` a `min-width`, condense secondary toggles (Follow/Loop icons only or shorter RU labels), reduce gaps, and either allow a second toolbar row or deliberately collapse status (timecode) below 1600 px. Add scroll-edge fade/arrows if horizontal scroll is kept. | Layout check at 1440×900/800 and 1280×800: `scrollWidth <= clientWidth`, status height ≈ 15 px, snap select ≥ 60 px, no clipped toolbar children. |
| 10 | **medium** | Layout / preview overlay | **Preview HUD «128 BPM» overlaps the SAFE marker** at `1440×800` (overlap 3.4 px) and `1280×800` (12.6 px); at `1440×900` the gap is only 1.8 px. Visible as «SAF 128 BPM» in screenshots. | `src/styles/app.css:991-1001` (`.preview-hud`), `1040-1049` (`.safe-zone::before` top -16 px, right 0); runtime `previewHudOverlap` = true at 1440×800 and 1280×800; screenshots `audit-1440x800-media.png` («SAF 128 BPM»), `audit-1280x800-media.png` («S128 BPM»). | Move the `SAFE` label inside the safe-zone top edge (or left-align it) or render it only when frame height/width has room; keep HUD on its own row; reduce HUD text to «16:9 · 128 BPM» on narrow frames. | Overlap geometry check (`previewHudOverlap.overlaps === false`) at all four viewports; screenshots clean. |
| 11 | **medium** | Accessibility / hit targets & small text | **Tiny hit targets and sub-10 px text.** 12 track buttons are 17×17 px (8 px «M/S/L» glyphs; eye icon 11 px); marker flags are 17×33 px (2); marker-list button height 22 px; media favorite star is 22×24 px (`app.css:1975-1978`); word-nudge buttons 24 px high. Text under 10 px: 7 px ruler time (32 elements), 7.5 px marker labels/counts, 8 px track-btn, 8.5 px ruler bar/section chips, 9 px clip labels — **96 elements / 89 groups** on the default screen. | `src/styles/app.css:1428-1451` (`.track-btn` 17×17, font 8 px), `2761-2772` (`.tl-ruler-bar` 8.5 px, `.tl-ruler-time` 7 px, opacity .75), `2718-2721` (7.5 px), `3011-3021` (7.5 px), `3342-3354` (height 22), `3740-3756` (8.5 px), `1975-1978`; runtime `a11y.dom.tinyGroups`, `smallFonts`, layout `smallTextGroups: 89` / `smallTextElements: 96`. | Raise interactive hit areas to ≥24×24 px (WCAG 2.5.8) via transparent padding/pseudo-element around `.track-btn`, `.tl-marker`, `.tl-marker-list-button`, `.tl-marker-remove`, star button and nudge buttons. Set a readability floor: 9 px for ruler/tertiary, ≥10 px for track counts/labels/badges; remove duplicate 7 px time text under every bar or show it only at bar 1/4. | Measure visible buttons `<24 px` = 0 (except inline text links); computed font-size floor check. |
| 12 | **medium** | Accessibility / semantics | **Menus and popovers lack menu semantics and focus management.** `.file-menu`, `.project-menu`, `.tl-context-menu`, `.tl-marker-menu` have no `role="menu"`/`menuitem`; `aria-haspopup="dialog"` on FILE/project chip (should be `menu`). Context menu opens with focus still on BODY (no roving focus/arrow keys). Marker-list button has no `aria-label`, so its accessible name is just the count (`"2"`); `title` is ignored when text content exists. Tempo menu is `role="dialog"` without moving focus/trap. Error surfaces (`media-error`, `analysisError`, skipped warning) are not `role="alert"`/`aria-live`. After closing Timings dialog focus falls to BODY (not restored to trigger). No `<h1>` on the page. | `src/App.tsx:468-476, 478-496, 514-528`, `src/features/timeline/Timeline.tsx:2683-2737, 2978-3069`, `src/styles/app.css:250-265, 3361-3377, 3218-3230`; runtime `a11y.menus` (`role:null`, `itemRoles:[null…]`, `focused:"BODY."`), `a11y.dom.numericOnly`, `a11y.dom.headings` (only h2 Media/Generate), `a11y.dom.liveRegions: []`, `a11y.dialog.dialogAfterEscape.focus = BODY`. | Add `role="menu"`/`menuitem` (+ `aria-labelledby` / trigger `aria-haspopup="menu"` / `aria-controls`), focus first item on open, arrow-key roving, Escape returns focus to trigger. Give marker-list button `aria-label="Список маркеров: 2"`. Move focus into Tempo popover on open (or make it a non-modal disclosure) and restore on close. Add `role="alert"`/`aria-live="assertive"` to async error/warning blocks and `aria-live="polite"` for busy labels. Restore focus to the opener when dialogs close. Add one visually-hidden or visible `h1`. | DOM role assertions in `audit-ui.mjs`; keyboard-only open/arrow/enter/escape walkthrough; screen-reader name check for marker list. |
| 13 | **medium** | Motion / five states | **Missing interaction states on core buttons.** `.tool-pill` (Loop/Follow/Tempo/Analyze) has **no hover and no active** style (hover/active changes = [] for Loop). `.ghost`, `.icon-button`, `.play-button`, `.rail-item`, `.file-menu-item` have no distinct `:active` pressed state (active == hover). Disabled is only global `opacity: .45` (`button:disabled`) with per-component overrides (`.tl-menu-item:disabled` .35, `.analyze-pill:disabled` .6 + progress cursor); no dedicated disabled palette. Primary is the only control with full default/hover/active/focus(ring)/disabled coverage. | `src/styles/app.css:71-74` (global disabled), `525-612` (primary/ghost/tool-pill/icon-button), `1080-1094` (play), `702-738` (rail), `267-286` (file item), `3263-3266`, `3453-3456`; runtime `states` table (`tool-pill (Loop): hoverChanges []`, `ghost: activeChangesVsHover []`, etc.). | Add shared state tokens/classes: `:hover` (surface raise + border), `:active` (darker fill / 1 px inset or translateY(0.5px)), `:focus-visible` ring (see #2), `:disabled` (opacity .5 + desaturated text, `cursor: not-allowed`). Apply to `.tool-pill`, `.ghost`, `.icon-button`, `.play-button`, `.tl-snap`, `.rail-item`, `.file-menu-item`, `.tl-menu-item`, `.tl-tempo-*`, `.timing-*` buttons. | Re-run `states` probes: every control shows hover ≠ default, active ≠ hover, disabled opacity/cursor, focus ring. |
| 14 | **low** | Accessibility / contrast | **Contrast failures (actual usage):** preview footer `rgba(238,240,242,.46)` on dark = **4.23:1** (9.5 px, needs 4.5); `SAFE` label `rgba(255,255,255,.22)` = **1.96:1**; banned media row (`opacity:.42`) name **3.66:1**, meta **2.40:1**; hidden track label (`opacity:.5`) controls **2.84:1**; input focus border change **1.91:1** (see #2). Latent token risk: `--content #8e74ae` on `--panel` = **4.33:1** (currently only large lyric text on preview: 4.81–4.96:1 → passes 3:1 large-text). | `src/styles/app.css:1051-1060`, `1040-1049`, `1817-1819`, `2675-2677`, `667-672`; full table in `docs/qa/audit-ui-results.json.contrast.table`; failures in `.contrast.failures`. | Raise preview footer alpha to ≥.55; make SAFE label decorative-only (`aria-hidden`) or alpha ≥.5; use `.media-item.banned { opacity: .7 }` on the thumbnail only (keep text ≥4.5:1); for hidden tracks dim the eye icon/background, not the whole label to <4.5:1; fix focus ring; if `--content` ever becomes small text, bump to `#9d84bd`. | Re-run contrast table with thresholds; visual check. |
| 15 | **low** | Design tokens / consistency | **59 raw hex colors outside `:root` (118 occurrences) and inconsistent radii.** Radii: token `--radius-panel: 3px` used 14×, raw `2px` 30×, `4px` 6×, `5px` 2×, `6px` 1×, `0 0 4px 4px`, `999px` 5×, `50%` 5×, `1px` 5×. Warning amber is split: token `--warning: #c9a45e` vs raw `#d8b76a` for VFR badge/overlap/warning banner; blade blue `#5b9dff` is raw/un-tokenised. | `src/styles/app.css:1-26` tokens; raw hexes e.g. `1938-1942`, `2023-2031`, `2918-2936`; `3077` blade blue; SMALL `278-280`, `1126`. Static results `static.rawHexDistinct = 59`, `static.radii`. | Consolidate surface/border/overlay shades into tokens (`--surface-1/2/3`, `--line`, `--warning-vfr` or unify warning to one amber, `--blade`), and use `--radius-panel` (3 px) / `--radius-clip` (3 px) everywhere except circles/badges. | CSS lint/script: no raw hex outside `:root` except documented exceptions; radii values limited to token set. |
| 16 | **low** | Code hygiene / dead CSS | **~320 lines of dead CSS from the Stage 1 static shell** (~8.5% of the 3,775-line stylesheet): `.brand*` (380-408), `.lyrics-drawer/.lyrics-head/.lyrics-meta/.quick-entry/.quick-hint` (778, 1144-1207), old static timeline skeleton `.track-labels`, `.track-label`, `.track-color*`, `.ruler-spacer`, `.track-area`, `.ruler`, `.lane`, `.text-lane/.video-lane/.audio-lane`, `.clip`, `.text-clip`, `.clip-one/.clip-two`, `.video-clip`, `.waveform`, `.audio-label`, `.beat-lines`, `.playhead` (1376-1627; only `.track-btn` 1428-1451 is still used), `.media-head-actions` (1890-1899). No TODOs/FIXMEs in `src`. | `src/styles/app.css` line ranges above; static scan `static.unusedClasses` (26 groups); 65,891 bytes CSS. | Delete dead selectors after visual diff; add a CSS usage check or stylelint no-unused rule. | `npm.cmd run build`, screenshot diff, grep confirms no references. |
| 17 | **low** | Layout polish | **Timeline leaves a 46 px dead strip under the lanes** at every viewport: timeline row is fixed at 300 px (`app-shell` grid row 300), body is 250 px, ruler + 3 lanes = 202 px; the horizontal scrollbar sits at the bottom of the scroll box with empty space above it. DESIGN.md mentions a resizable timeline (40% height) which is not implemented. | `src/styles/app.css:125-132` (grid row 300px), `2648-2654`, `2728-2732`; runtime `layouts.*.generateView.emptyBelowLanes = 46`, `timeline clientH 288`, `tl-scroll clientH 248`; visible in `audit-1920x1080-media.png` and `audit-1440x900-media.png`. | Either shrink the timeline row to content height when only 3 lanes (≈ 242 px) or make the lane stack fill available height (`flex: 1` lanes / background continuation), and later let the user drag the timeline height divider. | Screenshot at 1440×900/1920×1080; lane bottom aligns with scrollbar or timeline height matches content. |
| 18 | **low** | Performance / packaging | **Production bundle ships a full source map (1.84 MB, 118 sources with `sourcesContent`, 1.19 M chars).** Total `dist` is 2.67 MB / 35 files, of which 69% is the `.map`. Also 30 font files (woff + woff2 for every declared face) are bundled. | `vite.config.ts:25-29` (`sourcemap: true`); `docs/qa/audit-ui-results.json.csp.sourcemapsShipped = ["index-C9__j807.js.map"]`; `npm run build` — JS 398.80 kB (map 1,839.84 kB), CSS 55.31 kB. | Set `build.sourcemap: false` (or `"hidden"` only for crash symbolication outside installer) for release profiles; import only the font weights actually used/needed per subset. | `dist/assets` contains no `.map`; installer/diff size check. |
| 19 | **low** | Performance / timeline | **Zooming 200 clips shows minor frame spikes**: p95 16.7 ms, max 27.9 ms, 1 frame > 25 ms during 10 Ctrl+wheel zoom steps; baseline p95 5.7 ms. Scroll p95 11.2 ms (vs 5.6), playback steady 5.5 ms, 0 long tasks. Cause: `.tl-clip` has 45 ms `left`/`width` transitions that all animate on every zoom step; lanes re-map all clips each render. | `src/styles/app.css:3048-3062` (`.tl-clip` transition, disabled only for `.dragging`), `Timeline.tsx:2201-2215` (`zoomBy`), `2340`, `2828-2851`; runtime `performance.stress200`. | Add a `.zooming` class (same as `.dragging`: `transition: none; animation: none`) during zoom, set via state around `zoomBy` with a short reset; memoize per-lane clip arrays (`useMemo` keyed by `doc.clips`/track) and consider `content-visibility` only if clip count grows beyond 300. | Re-run `performance.stress200`: zoom p95 ≤ 16.7 ms, zero frames > 25 ms on audit machine. |
| 20 | **nice-to-have** | Accessibility / empty state | No `aria-live` on save/analysis errors while `app-notice` has `role="status"`; `FadingName` measures overflow only on text change/font-ready, not on window resize; empty project shows static lyric/inspector data (covered in #6). | `src/App.tsx:69-89`, `568-580`; runtime `liveRegions: []`. | Observe `ResizeObserver` in `FadingName`; add live regions for error containers. | Resize test with long project name; error announcement in accessibility tree. |

### Additional code-level observations (no defect, worth knowing)
- `TimingsDialog` hint «Enter adds the next word; Tab moves through start/end.» is false: pressing Enter in a word input adds nothing (`enterAddsWord: false`, rows 1→1). Either implement Enter-to-add-word or change/remove the hint (`TimingsDialog.tsx:517-519`).
- `TimingsDialog` header chip «128 BPM» is hardcoded, not read from project (`TimingsDialog.tsx:400-402`).
- `stressDoc` max 300 clips via `?timelineStress=N` only works in dev (`import.meta.env.DEV`, `Timeline.tsx:1615-1628`) — acceptable for dev fixture.
- `tweaks`: `.tl-track-label.hidden` dims K/M/S/L/Eye buttons to ~2.8:1; dimming only the eye/track strip would be clearer.
- `toggleTrack` muting/soloing/hiding is persisted and committed (good); markers duplicate guard within 0.01 s silently ignores (minor UX, no feedback).

---

## 2. Layout results

| Viewport | Toolbar client/scroll | Status | Snap select | Preview letterbox (L/R/T/B) | HUD/SAFE overlap | Notes |
|---|---|---|---|---|---|---|
| **1440×900** (min design) | 1418 / 1418 px (0 slack) | 30 px high, wraps («fps» on line 2) because analysis dot is shown | 78.6 px | 8 / 8 / 41.9 / 41.9 px, aspect 1.800 | 1.8 px gap (no overlap) | Inspector scrolls 70 px (`scrollH 558` vs `clientH 488`); media list scrolls 23 px (last row half-visible); context panel fits; 46 px empty strip under lanes |
| **1440×800** (min height) | 1418 / 1418 | 30 px, wraps | 78.6 px | 36.7 / 36.7 / 8 / 8 px, aspect 1.800 | **overlap 3.4 px** («SAF 128 BPM») | Inspector needs 170 px scroll (Animation/Word override/Apply below fold); media list scrolls; no vertical overflow |
| **1280×800** (not supported by Tauri `minWidth:1440`) | 1258 / 1344 (**overflow**) | clipped off right (x 1206–1344) | **24.1 px** (value hidden) | 8 / 8 / 36.9 / 36.9 px | **overlap 12.6 px** («S128 BPM») | Toolbar horizontally scrollable via hidden scrollbar; topbar still fits; context/inspector scroll |
| **1920×1080** | 1898 / 1898 | 15 px single line | 80.8 px | 27.8 / 27.8 / 8 / 8 px, aspect 1.800 | no overlap | Inspector/media lists fit without scroll; 46 px empty strip under lanes remains |

Pass items (layout):
- 16:9 preview letterboxing is mathematically exact (1.800 aspect), centered, with 8 px stage padding; no cropping or overflow at any tested viewport.
- No horizontal page overflow (`html scrollWidth == clientWidth` at all sizes); topbar elements never overlap each other at 1280–1920.
- Context panel and inspector never collapse; workspace grid stays 64 / 280 / 1fr / 320; panel scrolling works (`overflow: auto`).
- Timeline height stays inside the 300 px shell row; lanes are 56 px, ruler 34 px, track labels 156 px as specified.
- Empty project: media pool empty state, timeline hint and file-menu empty state all render correctly (text localization/pluralization noted separately).

---

## 3. Accessibility results

### 3.1 Keyboard & focus (fail)
- `Tab`/`Shift+Tab`: 10 and 3 presses → active element stays `BODY` every time (`a11y.tabMoved = false`). 89 focusable elements exist in DOM (`a11y.dom.counts.focusable = 89`).
- Focus probes:
  - `outline` ring (pass): rail item, primary Export, ghost 16:9, timeline icon-button, timeline tool-pill, timeline play, Timings button, transport play/icon, range input.
  - `none` (fail): FILE menu button, project chip, window controls, snap select.
  - `border-color` only (weak, 1.91:1): BPM input, inspector textarea, inspector select, all generic inputs per CSS.
- Inside the Timings dialog: Radix focus trap works — 14 Tab stops all inside the dialog (`tabTrapAllInside = true`), `role="dialog"`, `aria-labelledby="Lyrics & Timings"`, `aria-describedby` set; Escape closes. Initial focus is the Close button (`×`), which causes the Space bug (#4); focus after close returns to `BODY`, not the Timings trigger.

### 3.2 Accessible names & semantics
- 0 visible buttons/inputs without an accessible name (`unnamedCount = 0`, `iconOnly = []`); icon-only buttons (transport, zoom, markers, close, window controls, star, seed) all have `aria-label`.
- One numeric-only name: `.tl-marker-list-button` → accessible name `"2"` (the marker count), no `aria-label`, `aria-expanded` present (`true` when open).
- `aria-haspopup="dialog"` on FILE and project chip while panels are menus; menus have no roles (`menus.*.role = null`, item roles `null`).
- No `<h1>`; visible headings are `<h2>Media</h2>` and `<h2>Generate</h2>` (both present in DOM, one hidden).
- Live regions: only `app-notice` (`role="status" aria-live="polite"`, rendered on notice); media errors, skipped-import warnings and analysis errors have no `role="alert"`/`aria-live`.
- Media rows (`MediaPanel.tsx:562-576`) are `<div>` with pointer/double-click/context-menu handlers only — not keyboard focusable/activatable; the only visible row action is the star button.
- `aria-modal` is not set on the Radix dialog (Radix hides outside content via `aria-hidden`); acceptable but worth confirming with a screen reader.

### 3.3 Contrast (WCAG 2.x, computed with alpha compositing)

Main token pairs — **all pass AA**:
| Pair | Ratio | Result |
|---|---|---|
| `--text #eceef0` on `--bg #111316` / `--panel #181b1f` / `--panel-soft #0c0e10` | 16.0 / 14.85 / 16.63 | PASS |
| `--muted #a6abb3` on `--bg` / `--panel` / `--panel-raised` / `--panel-soft` / lane `#141619` / menu `#1a1c20` | 8.06 / 7.49 / 6.84 / 8.38 / 7.85 / 7.39 | PASS |
| `--accent #a3b86c` on `--panel` / `--bg` / accent-soft over panel | 7.92 / 8.53 / 6.63 | PASS |
| `--accent-strong #b7cb80` on panel | 9.76 | PASS |
| `--steel #c3c9d1` on panel / bg | 10.36 / 11.16 | PASS |
| `--warning #c9a45e` on bg / panel / warning-tint over panel | 7.94 / 7.37 / 6.46 | PASS |
| `--danger #d96a6a` on bg / panel / danger-tint over panel | 5.51 / 5.12 / 4.66 | PASS |
| Primary label `#0b0c0e` on accent / hover / active | 8.97 / 11.06 / 9.58 | PASS |
| Topbar menu `#d6dae0` on `#1c1f24` / `#141619` | 11.77 / 12.92 | PASS |
| Track-btn `#7b7f88` on `#121417` | 4.60 | PASS (barely, 8 px text) |
| Ruler bar `#cbd0d7` on `#17191d`; ruler time muted@75% | 11.35; 4.84 | PASS |
| Preview HUD `rgba(238,240,242,.52)` on `#0d0f12` | 5.11 | PASS |
| VFR badge `#d8b76a` on badge tint; app-notice `#e6d7b0` on `#232018` | 8.05; 11.39 | PASS |

**Failures (current usage):**
| Element | Ratio | Threshold | Evidence |
|---|---|---|---|
| Preview footer `rgba(238,240,242,.46)` on `#0b0d0f` (9.5 px) | **4.23** | 4.5 | `app.css:1051-1060` |
| `SAFE` safe-zone label `rgba(255,255,255,.22)` on `#0d0f12` | **1.96** | 4.5 (decorative?) | `app.css:1040-1049` |
| Banned media row name `#eceef0` @ row opacity .42 on panel | **3.66** | 4.5 | `app.css:1817-1819` |
| Banned media row meta `#a6abb3` @ .42 on panel | **2.40** | 4.5 | same |
| Hidden track label controls `#a6abb3` @ .5 on `#1a1d21` | **2.84** | 4.5 | `app.css:2675-2677` |
| Input focus border `rgba(163,184,108,.5)` over `#0c0e10` vs `#31353c` | **1.91** | 3.0 (UI state) | `app.css:667-672` |
| Latent: `--content #8e74ae` on `--panel #181b1f` (only large lyric text currently) | 4.33 | 4.5 (small text) / 3.0 (large) | `app.css:18`, `1027-1030` |

Note: `.tool-pill.muted` (`#5e6068` on `#15171a`, 2.86:1) exists in CSS but is not used by any current JSX — dead style, not an active failure. Disabled controls use opacity .45 (exempt from WCAG contrast, but text becomes hard to read; pair with cursor/style feedback).

### 3.4 Reduced motion
PASS. With `prefers-reduced-motion: reduce`:
- `.tl-clip`: `animation-duration` and `transition-duration` → `1e-05s`; 0 running animations.
- `.tl-context-menu`, `.tl-tempo-menu`: `tl-menu-in` at `1e-05s`.
- `.project-menu`: explicit `animation: none` rule applies (`app.css:374-378`, `2562-2576`).
- `.spin` intentionally remains 1.2 s infinite for busy feedback.
Caveat: JS rAF playback/playhead movement and CSS scroll are not reduced (functional, acceptable).

### 3.5 Hit targets & typography
- Buttons below 24×24: 12 × `.track-btn` `17×17` (M/S/L/Eye), 2 × `.tl-marker` `17×33`, `.tl-marker-list-button` `50.4×22`, `.ghost.wide` height `20.8` (wide; spacing exception may apply). In Media view, `.media-actions .icon-button` is `22×24` (`app.css:1975-1978`). Dialog nudge buttons are 24 px high.
- 89 small-text groups / 96 elements < 10 px on default screen: `tl-ruler-time` 7 px ×32, `tl-ruler-bar` 8.5 px ×32, `track-btn` 8 px ×9, `tl-marker-label` 7.5 px, `tl-track-count` 7.5 px, `tl-clip-label` 9 px, `tl-section-chip` 8.5 px, `media-meta` 8.5 px, `media-badge` 8 px. MASTER.md says "No 8 px body text. 9 px is reserved for ruler ticks and tertiary hints"; several 7–8.5 px labels exceed that intent.

---

## 4. Localization inventory (English in Russian UI)

`<html lang="ru">`. Russian is used in the Tempo popover (partly), media right-click menu, notices/errors, timeline empty hint, some aria-labels; almost everything else is English:

| File | Lines | English strings |
|---|---|---|
| `src/App.tsx` | 33-42, 499-510 | `FILE EDIT ADD PATTERNS VIEW OPTIONS TOOLS HELP`, titles `"EDIT — placeholder"` … |
| `src/App.tsx` | 55-63, 666-753 | Rail labels `Generate Media Lyrics Text Effects Presets Settings`; Inspector tabs `Text Effects Settings`, fields `Text Font Weight Color Size Position X Position Y Animation Word override`, `Apply to all lines`; `Balanced` etc. |
| `src/App.tsx` | 419-445, 478-496, 506, 522, 536 | `No projects yet`, `New project`, `Open project…`, `Save`, `Save as…`, `Projects`, `Draft`, `Export`, default `Untitled project` (line 111/231) |
| `src/App.tsx` | 612-623 | Preview HUD `PREVIEW · 16:9`, `128 BPM`, `Bar 7 · Chorus` (static) |
| `src/features/generate/GeneratePanel.tsx` | 8-64 | `Pulse engine`, `Generate`, `Seed`, `Intensity`, `Balanced`, `Calm`, `Hype`, `Generate draft`, `Locked clips`, `4/4` |
| `src/features/timeline/Timeline.tsx` | 116-125, 145-151 | Snap options `Bar … Triplet Frame Off`; track names `Text Video Audio` |
| `src/features/timeline/Timeline.tsx` | 2453, 2461, 2511, 2533, 2575 | Toolbar pills `Follow`, `Loop`, `Timings`, `Tempo`, `TAP` (next to Russian `Анализ`) |
| `src/features/timeline/Timeline.tsx` | 2698, 2710, 2756-2781, 2861 | `Markers`, `No markers yet`, aria-labels `Mute/Solo/Lock/Hide ${track.name}`, title `Transition placeholder` |
| `src/features/timeline/Timeline.tsx` | 2993-3064 | Context menu `Copy Cut Duplicate Split at playhead Delete Lock track Unlock track Jump to … Delete marker Paste here Add marker here Select all Clear selection` |
| `src/features/media/MediaPanel.tsx` | 491-499, 542-553, 626-629 | `Library`, `Media`, `Import folder`, `Importing…`, `Pool`, `N assets`, `No media yet`, hint sentence, `Missing`, `{n} cuts` |
| `src/features/timings/TimingsDialog.tsx` | 390-396, 400-402, 414-424, 460-471, 514-544, 550-596 | Whole dialog is English: `Sync`, `Lyrics & Timings`, description, `128 BPM`, `Lines`, `Import JSON / CSV`, `Line 01`, `words`, `Word Start End Nudge`, `Add word`, hint, `Tap sync`, `Armed`/`Tap start`, `Loop current line`, help, `Align`, `Start = playhead`, `Snap to onset`, `Line settings`, `Lead-in`, `Tail`, footer `Line xx / xx · N words`, `Cancel`, `Apply`. Word aria-labels are Russian (`Слово …`), creating mixed-language screen-reader announcements. |
| `src/features/spike/SpikePanel.tsx` | 17-28, 300-352 | Dev spike panel (only via `?spike=auto`) mixes English headings/buttons with Russian logs |

Pluralization bugs: `TimingsDialog.tsx:463,589` (`1 words`), `MediaPanel.tsx:544` (`0/1 assets`), `MediaPanel.tsx:629` (`1 cuts`), `MediaPanel.tsx:628` (`1 сцен`). Timeline footer `pluralSections` (`Timeline.tsx:238-248`) is correct and can be generalized.

---

## 5. CSP / production-build verification

Tested against the built `dist/` served with the exact `app.security.csp` string from `src-tauri/tauri.conf.json:27` as an HTTP header (same-origin local server, 15 page contexts):

- **0 CSP violations**, **0 console errors**, **0 page errors**, **0 failed HTTP responses** across all contexts (layouts, a11y, dialogs, menus, empty, states, CSP, perf).
- `dist/index.html`: 0 inline `<script>` blocks, 0 `<style>` tags; single module script `/assets/index-*.js` and one stylesheet; favicon is a `data:image/svg+xml` URI (allowed by `img-src … data:`).
- Fonts: `document.fonts.status = "loaded"`, 11/16 faces loaded (unused faces pending), checks for `IBM Plex Sans`, `IBM Plex Mono`, `Unbounded` all true; bundled `woff2/woff` served from `'self'` — allowed by `font-src 'self' data:`.
- Images: 20 mock `data:` thumbnails rendered, 0 broken; production media uses `convertFileSrc` (`asset:` / `http://asset.localhost`), both allowed by `img-src`/`media-src` with asset protocol enabled and scope `$APPCACHE/**`, `$APPLOCALDATA/**` (`tauri.conf.json:30-33`).
- 143 DOM elements carry inline `style` attributes (timeline clip positions/sizes, lane grid backgrounds, progress width, section bands, lyric scale) → they rely on `style-src 'self' 'unsafe-inline'` in the production CSP. This is consistent with the current baseline, but any future tightening to nonce/hash-only styles will break the timeline unless those inline styles are migrated to classes/CSSOM.
- `sourcemap: true` in `vite.config.ts:28` ships `dist/assets/index-C9__j807.js.map` (1.84 MB, 118 sources with `sourcesContent`) — see finding #18.
- Not verified here: Tauri runtime CSP injection/nonce rewriting, `devCsp` (dev only, intentionally allows `'unsafe-inline'` scripts + ws for Vite HMR), and real asset-protocol URL form in WebView2. Re-check CSP in the Stage 11/13 packaged build (`docs/qa` clean VM).

---

## 6. Performance sanity (headless Edge, software rendering, 180 Hz rAF cadence)

| Metric | Baseline (5 clips) | Stress (200 clips) |
|---|---|---|
| DOM nodes (initial → after zoom) | 823 → 823 | 1527 → 1620 |
| `.tl-clip` nodes | 5 (4 DOM nodes each) | 200 (4 DOM nodes each) |
| Ruler marks | 32 | 32 → 63 after zoom |
| JS heap used (start → end) | 5.8 → 8.1 MB | 6.5 → 7.9 MB |
| Scroll (1.8 s): avg / p95 / max frame | 5.52 / 5.6 / 5.7 ms | 8.47 / 11.2 / 11.2 ms |
| Zoom ×10 via Ctrl+wheel (1.8 s): avg / p95 / max | 5.55 / 5.7 / 5.7 ms | 7.47 / 16.7 / **27.9 ms** (1 frame >25 ms) |
| Playback 2 s: avg / p95 / max | 5.55 / 5.7 / 5.8 ms | 5.54 / 5.7 / 5.8 ms |
| Long tasks (>50 ms) | 0 | 0 |
| Console errors | 0 | 0 |

Interpretation: no jank at 200 clips during scroll/playback (all frames under the 16.7 ms 60 Hz budget on this machine); only zoom spikes above 25 ms once, likely from `.tl-clip` left/width transitions and full lane re-render (finding #19). DOM size is modest (≈4 nodes/clip, no virtualization needed at 200–300 clips). Memory is tiny (~8 MB heap). No long tasks observed.

---

## 7. Pass items (verified working)

- **Layout**: 16:9 letterboxing exact and centered; no page-level overflow; no topbar overlap; panels never collapse; context/inspector scroll works; 1920×1080 layout comfortable; 1440×800 fits vertically.
- **Preview/menus**: Tempo popover is a body portal, `role="dialog"`, `aria-label="Темп и сетка"`, 262×220 at 1440×900, fully inside viewport, hit-tests its own controls, Escape closes; project-menu animation 0.15 s; clip context menu 216×196 fits and Escape closes; file menu 264 wide lists projects with dates.
- **Accessibility basics**: all 73 visible buttons have accessible names (no unnamed icon-only buttons); all inputs/selects/textareas have labels or aria-labels; Radix dialog focus trap works (14 unique stops all inside; labelled/described); reduced motion disables all decorative animation/transition; `aria-expanded` set on FILE, project chip, marker list, Tempo; `app-notice` uses `role="status" aria-live="polite"`.
- **Contrast**: all main tokens pass AA (table §3.3), including muted text 7.4–8.4:1, accent 6.6–8.5:1, warning 6.5–7.9:1, danger 4.7–5.5:1, primary button 8.97–11.06:1.
- **CSP**: production-like build under exact production CSP passes with zero violations and fonts loaded (§5).
- **Console/runtime**: zero console errors/page errors/HTTP failures across all 15 scripted contexts; zero TODO/FIXME/HACK markers in `src/`.
- **Performance**: 200 clips stable (no long tasks, steady playback, modest DOM/heap) — see §6.
- **Build**: `npm.cmd run build` succeeds (398.8 kB JS / 55.3 kB CSS before gzip; Vite 6, TS clean).

---

## 8. Suggested Stage 13 polish sprint order

1. **Sprint A — Keyboard & data-entry correctness (findings #1, #2, #3, #4, #12 focus parts).** Remove global Tab/pointer blur, restore focus-visible rings, fix Escape-cancel in BPM/offset, fix Timings initial focus/Space tap and focus restoration; add DOM assertions to `scripts/audit-ui.mjs` (`tabMoved`, all focus indicators, Escape cancel returns previous value, Space taps without closing).
2. **Sprint B — Responsive chrome & layout polish (#9, #10, #17).** Toolbar overflow/wrap at 1440 with analysis dot and 1280, status nowrap, snap select min-width, HUD/SAFE overlap, timeline dead strip/resizable height.
3. **Sprint C — Localization & pluralization (#7, #8, #12 menu/marker labels).** Externalize strings to a shared dictionary, unify RU/EN policy, translate context/Timings/file menus and aria-labels, add plural helper, align `lang`.
4. **Sprint D — Truthful affordances & interaction states (#5, #6, #13, #14, #11).** Disable/label placeholder controls or wire what exists, fix rail/inspector mismatch, add hover/active/disabled tokens, raise hit targets to 24 px, fix contrast failures, raise font-size floor.
5. **Sprint E — Hygiene & performance (#15, #16, #18, #19, #20).** Tokenize colors/radii, delete ~320 lines dead CSS, disable release sourcemaps, suppress clip transitions during zoom, add ResizeObserver in FadingName, re-run `node scripts/audit-ui.mjs` and attach updated screenshots/results.

---

## 9. Artifacts

Script and raw data:
- `scripts/audit-ui.mjs` — repeatable audit (build required: `npm.cmd run build`; run: `node scripts/audit-ui.mjs`). Serves `dist/` on `127.0.0.1:4197` with the production CSP, launches headless Edge with mocked Tauri IPC, writes screenshots and `docs/qa/audit-ui-results.json`.
- `docs/qa/audit-ui-results.json` — all measurements (layouts, a11y, contrast, states, motion, static scan, CSP, perf).

Screenshots (`docs/qa/`):
- `audit-1440x900-media.png` — 1440×900 Media view, baseline project (status wraps «fps», lists scroll, 46 px strip under lanes).
- `audit-1440x900-generate.png` — 1440×900 default Generate view (baseline).
- `audit-1440x900-toolbar-scrolled.png` — 1440×900 after `toolbar.scrollLeft = scrollWidth`: scroll range is 0 px, so it confirms the zero-slack toolbar (identical to generate view).
- `audit-1440x800-media.png` — 1440×800 (min height): «SAF 128 BPM» overlap, status wrap, inspector cut below Animation.
- `audit-1280x800-media.png` — 1280×800: toolbar clipped on right, snap select collapsed, «S128 BPM» overlap.
- `audit-1920x1080-media.png` — 1920×1080 reference.
- `audit-timings-dialog.png` — Timings dialog at 1440×900 (English dialog, initial focus Close, «Enter adds…» hint, 128 BPM chip).
- `audit-timings-dialog-1280.png` — Timings dialog after resizing to 1280×800 and adding a line («1 words · 0.40 s»).
- `audit-nav-settings-mismatch.png` — Settings selected in rail while Generate panel stays.
- `audit-context-menu-clip.png` — clip right-click menu (English, no menu roles).
- `audit-marker-menu.png` — marker list popover (`MARKERS`, rows M1/M2).
- `audit-tempo-menu.png` — Tempo popover open, inside viewport.
- `audit-file-menu.png` — FILE menu (English items + project list).
- `audit-empty-media.png` — empty project Media view («No media yet», static preview lyric remains).
- `audit-empty-file-menu.png` — empty project FILE menu («No projects yet»).
- `audit-empty-markers.png` — empty marker list («No markers yet»).
- `audit-stress-200.png` — 200-clip stress timeline at zoom 24.

Commands used:
```
npm.cmd install --no-audit --no-fund
npm.cmd run build
node scripts/audit-ui.mjs
```
No application source files were changed. Artifacts committed on branch `docs/ui-audit` (not pushed/merged).
