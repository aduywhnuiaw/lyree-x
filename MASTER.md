# Lyree X — MASTER design system

Status: Stage 1 implementation
Last updated: 2026-12-10

Direction: **strict metallic graphite**. A dense, confident studio instrument with FL Studio's spatial logic but without its toolbar clutter. Not acid, not washed out. Mid-contrast surfaces, readable type, one restrained signal.

## Color

| Token | Hex | Job |
|---|---|---|
| `--bg` | `#111316` | App background |
| `--panel` | `#181B1F` | Panels |
| `--panel-raised` | `#1F2328` | Hover, popovers |
| `--panel-soft` | `#0C0E10` | Inputs, timeline wells |
| `--border` | `#31353C` | 1 px borders |
| `--border-soft` | `#24282E` | Internal dividers |
| `--text` | `#ECEEF0` | Primary text |
| `--muted` | `#A6ABB3` | Secondary text, labels |
| `--accent` | `#A3B86C` | Playhead, selection, progress, primary action |
| `--accent-strong` | `#B7CB80` | Hover on primary action |
| `--steel` | `#C3C9D1` | Metallic secondary actions, timing accents |
| `--content` | `#8E74AE` | Lyrics and preset content only |
| `--danger` | `#D96A6A` | Delete, record |
| `--warning` | `#C9A45E` | Warnings, low confidence |

Rules:

- Accent is a muted signal, never fluorescent. It does not flood controls.
- Steel is the metallic secondary; it marks timing and structural actions without competing with the signal.
- Content violet is never used in the chrome.
- No glows, colored shadows or glass. Depth comes from bevels, wells and borders.

## Typography

| Role | Face | Weights | Use |
|---|---|---|---|
| UI | **IBM Plex Sans** | 400 / 500 / 600 / 700 | Labels, controls, panels |
| Numbers | **IBM Plex Mono** | 400 / 500 / 600 | Timecodes, BPM, seeds, timing fields |
| Brand | **Unbounded** | 700 | Wordmark and major display only |

Sizes:

- Body 13.5 px / 1.5.
- Controls 12.5–13 px.
- Section labels 10.5–11 px, uppercase, 0.075–0.1 em.
- Mono timecodes 10.5–11.5 px.
- Timing table inputs 11.5 px.
- No 8 px body text. 9 px is reserved for ruler ticks and tertiary hints.

## Spacing and layout

- Base 4 px; scale 4, 8, 12, 16, 24, 32.
- Panel padding 12–16 px; toolbar 40 px; row 28–32 px; timeline lane 56 px; track header 156 px.
- Radii: 3 px panels, buttons, inputs and clips. No 16 px cards.
- Surfaces: `linear-gradient(180deg, #1B1E22, #17191D)`, 1 px border, `inset 0 1px 0 rgba(255,255,255,.045)`, `0 1px 0 rgba(0,0,0,.35)`.
- Wells: `#0C0E10` with inset border.
- Top bar 48 px; workspace padding 10; timeline 300 px, resizable later.

At 1440×900: rail 64, context 280, preview flexible, inspector 320, timeline 300.

Preview: the 16:9 frame letterboxes inside the stage, and the lyric composition scales with the frame (`min(10.5cqw, 18.6cqh)`, clamped 34–132 px) so 1440 and 1920 keep the same relative composition instead of leaving a huge empty stage.

Minimum window: **1440 px wide**. The context panel and inspector never collapse or disappear; the app enforces the minimum width. Height stays flexible down to 800 px. No 1280 layout.

## Window chrome and menu

- Native decorations are disabled; the 48 px topbar is the titlebar.
- Drag region: the empty topbar area; buttons remain interactive.
- Window controls at the right edge: minimize, maximize/restore, close. Close hover uses danger.
- Menu: `FILE / EDIT / ADD / PATTERNS / VIEW / OPTIONS / TOOLS / HELP`, IBM Plex Sans 11.5 px, weight 400, compact 6 px padding, 28 px hit height. All items except FILE are placeholders until their menus are specified.
- FILE menu: 264 px dropdown, raised graphite panel, 28 px rows. New project, Open project…, Save, Save as…, then a `PROJECTS` list of local `.lyrx` files by name with a mono date, newest first. Empty state: `No projects yet`.
- Project chip: fixed 180 px, never resizes. The 12.5 px project name gets 88 px; when it overflows, the last 24 px fade out via a mask toward the mono `DRAFT` badge — no ellipsis dots. The full name is in a tooltip. It has its **own** dropdown, exactly the chip width, containing only project names — no caption, dates or extra actions. Row labels start at the chip title's x and reuse its typography: IBM Plex Sans 12.5 px, weight 500, letter-spacing -0.01em, 32 px rows. Rows use 1 px `rgba(255,255,255,0.055)` hairlines. The panel attaches with no gap and shares the chip border and background; inner corners are square, bottom corners 4 px, so it reads as the chip extending downward. Opening animation: fade plus 6 px slide, 150 ms; disabled under `prefers-reduced-motion`. Empty state: `No projects yet`. FILE and the chip open independently and highlight independently.
- Topbar menu buttons and the project chip have no focus outline; the signal accent is reserved for active data, never for focus.
- Minimum width 1440 px.
- Global `user-select: none`; only `input`, `textarea`, `select` and `contenteditable` are selectable.

## Media pool states

- Row: 60×36 thumbnail, name, mono meta, and **only the favorite star** as a visible button; add/scenes/ban/relink are in the right-click menu. Thumbnail keeps its aspect via `object-fit: cover`.
- Filmstrip: three frames; audio rows show a 1 px waveform in signal color.
- `VFR` badge: amber, mono 8 px; tooltip explains the CFR 30 fps proxy.
- `MISSING` badge: danger border/text; the row border turns danger and the thumbnail drops to 50% opacity. Right-click → Relink.
- `N CUTS` badge: muted mono; 1 px signal ticks over the thumbnail at each scene time.
- Favorites sort newest-first to the top and persist in the project; the remaining pool keeps its order.
- Rows are draggable to the timeline with a ghost card, target-lane highlight and insertion line.
- Import progress: uppercase 9 px header, `N/M` counter, 3 px track with signal gradient fill, 8.5 px file name. The button shows `Importing…` and a spinner.
- Drop overlay: fixed dim layer, dashed signal border, graphite card, icon + two lines; pointer events pass through.
- Empty state: dashed border, film icon, `No media yet`, and a line about importing, dropping or right-clicking.
- Skipped import: amber `media-warning` row with "Пропущено файлов: N" and per-file errors in the title.
- Recovery/save notice: amber `app-notice` toast below the topbar, fixed to the right, with a close button and `aria-live="polite"`.

## Timeline (Stage 3)

- Layout: 156 px track labels, 34 px ruler, 56 px lanes. Tracks: Text (content), Video (signal), Audio (steel).
- Toolbar groups: undo/redo, select/blade, copy/paste/delete/marker, snap select, zoom, follow/loop, transport, editable BPM/Timings, status. Keep 26 px controls, 10 px gaps.
- Ruler: bar number 8.5 px mono, time 7 px muted; marker flag 7.5 px signal text on graphite. Bar/beat grid uses 7.5%/2.6% white lines.
- Clip: 48 px high, 3 px radius. Text = graphite/content gradient; video = filmstrip; audio = steel border with 26% signal waveform. Selected = 1 px signal ring. Trim handles 6 px, visible on hover/selection. 45 ms left/width transitions on drop, disabled while dragging.
- Overlap: 1 px dashed amber border with 45° stripes and `×`; transition placeholder only.
- Snap select: Bar, 1/2, 1/4, 1/8, 1/16, 1/32, Triplet, Frame, Off. During a drag the clip follows the pointer and magnets to the grid/edges/markers within 6 px; the guide shows the release line. On release the left edge (or active trim edge) snaps to the nearest grid line; a clip edge or marker can win within 5 px. Alt keeps the move and the drop free. Sub-3 px jitter is ignored and the preview resets when the drag returns to the start.
- BPM: click the number inside the pill to edit; 40–300; Enter/blur commits; grid, ruler and snap recompute.
- Blade: a 2 px cool-blue cut line with small 8 px Y caps on the hovered track, grid-snapped; Alt places it freely. Cursor is a crosshair; no custom bitmap.
- Markers: click sets the playhead, double-click deletes; add via flag button or `M`; right-click Jump/Delete. The header flag button opens a marker list with jump/delete rows.
- Context menus: clip = Copy/Cut/Duplicate/Split/Delete/Lock; empty lane = Paste here/Add marker here/Select all/Clear selection; markers = Jump/Delete. Browser context menu is suppressed outside inputs.
- Clipboard: Copy/Cut/Paste via toolbar and Ctrl+C/X/V; Copy never mutates the timeline.
- Shortcuts are layout-independent (`event.code` + letter fallback): Delete/Backspace, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Ctrl+A/C/X/V/D, S split, B blade, V select, M marker, arrows frame-step, Space play/pause. Clicking outside a field blurs it first.
- Empty state: centered muted hint "Перетащи медиа из пула на таймлайн".
- Do not show native scrollbars thicker than 10 px; keep the timeline within the 300 px shell row.

## Components

### Buttons

- Primary: signal fill, dark text, inset top highlight.
- Secondary (`ghost`): metal gradient, 1 px border, text.
- Icon: 30×30, transparent, border on hover.
- Danger: red text/border, no fill by default.
- Five states: default, hover, focus-visible, active, disabled.

### Inputs and sliders

- 30 px height, 1 px border, `#0C0E10` well, 3 px radius.
- Focus: steel border; no glow.
- Sliders: thin track, 12 px signal thumb.

### Tabs

- Underline with signal; active label signal.
- Timing line list uses selected steel row, not a filled accent card.

### Panels

- Metal gradient, 1 px border, 3 px radius, bevel.
- Headers: eyebrow + title; no oversized cards.
- Timeline track headers: color strip, name, `M/S/L` controls.

### Timing dialog

- Radix Dialog with focus trap.
- 1160 px max width, 88 vh.
- Left: line list, import.
- Center: word/start/end table, nudge, add word.
- Right: tap sync, align, line settings.
- Footer: line count, cancel, apply.
- The **Timings** trigger sits in the timeline toolbar, immediately next to the BPM selector. No permanent timing drawer under the preview.

## Motion

- 120–180 ms for hover/press; 200–260 ms for panels/dialog; no bounce.
- `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Radix dialog uses a simple fade/scale from 0.98, 180 ms.
- Reduced motion: no scale; opacity only; instant focus movement.

## Accessibility

- Focus-visible: 2 px steel outline with 2 px offset.
- Dialog has `Title` and `Description`.
- Contrast: primary text on panel ≥ 7:1; muted text ≥ 4.5:1; signal on dark ≥ 4.5:1.
- Keyboard: Tab works through the timing table; Esc closes the dialog (Radix default).
- No color-only status; labels accompany states.

## Do not

- Acid lime, fluorescent accents, neon glows.
- Flat pale gray with no hierarchy.
- Glassmorphism, colored shadows, floating orbs.
- Rounded 16 px cards and oversized empty panels.
- Purple in chrome.
- Permanent lyrics panel under the player.

## Implementation

- Tokens: `src/styles/app.css`.
- Fonts: `@fontsource` packages imported in `src/main.tsx`.
- Timing modal: `src/features/timings/TimingsDialog.tsx`, Radix Dialog.
- Shell: `src/App.tsx`.
- Screenshots: `docs/qa/stage-1-shell.png`, `docs/qa/stage-1-timings.png`.
