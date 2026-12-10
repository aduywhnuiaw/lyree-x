# Lyree X — design direction

Status: approved direction (2026-12-10)
Last updated: 2026-12-10

This file is the approved brief. The full `MASTER.md` with production tokens and component specs is generated in Stage 0/1 and validated before feature work.

## Visual thesis

**Lyree X looks like a strict night studio machine: a graphite body, cold metal and one muted chartreuse action signal; color lives only inside lyrics, preview and presets, and it is desaturated rather than neon.**

Not a generic dark NLE with a blue accent. Not a neon SaaS dashboard. The chrome is neutral; the content is colorful but controlled. No acid shades, no glow-heavy chrome.

Design correction from user feedback (2026-12-10): the first pass used an acid lime and saturated violet; this was rejected as too harsh. The current direction uses muted chartreuse, desaturated content violet, brighter secondary text and no neon shadows.

## Color

Dark theme only in v1. No light theme.

| Token | Hex | Job |
|---|---|---|
| `bg` | `#0B0C0E` | App background |
| `panel` | `#15161A` | Panels, timeline lanes |
| `panel-raised` | `#1B1C21` | Popovers, hover surfaces |
| `border` | `#2B2D33` | 1 px borders, dividers |
| `text` | `#EEF0F2` | Primary text |
| `text-muted` | `#A2A5AD` | Secondary labels, hints |
| `accent` | `#B0C77A` | Action, playhead, selection, progress, beat pulse (muted chartreuse, not acid) |
| `accent-strong` | `#C2D894` | Hover on primary actions |
| `danger` | `#E06A6A` | Delete, record, errors |
| `warning` | `#D3A564` | Warnings, low confidence |
| `content-accent` | `#9276B8` | Desaturated lyrics/preset preview only; never chrome |

Rules:

- The accent is muted chartreuse, not fluorescent lime. It marks action and timing, but never floods the chrome.
- Purple is content, not chrome. No purple buttons, borders, glows or gradients in the interface. Content violet is desaturated.
- No color accent on every control. The accent appears only where the user acts or where time is indicated.
- No neon shadows or glow around controls. Structure comes from borders, contrast and spacing.
- Contrast: body text ≥ 4.5:1; large text and UI boundaries ≥ 3:1; compute exact ratios in `MASTER.md`.

## Typography

| Role | Face | Why |
|---|---|---|
| UI | **Golos Text** | Russian-designed grotesque, readable at 12–13 px, not the default Inter |
| Display / brand | **Unbounded** | Wide, sharp, Cyrillic; gives the X and section titles a distinctive voice |
| Mono / numbers | **JetBrains Mono** | Timecodes, BPM, seeds, numeric fields; instrument feel |
| Content starter set | Unbounded, Oswald, Caveat, Marck Script, Playfair Display | Lyric styles with Cyrillic; custom font import |

Usage:

- UI body 13.5 px / 1.5; controls 12.5–13 px; captions 10.5–11 px; panel titles 16–20 px; page titles 24–28 px.
- Secondary text is `#A2A5AD`, not a barely visible gray. Small 9–10 px type is reserved for ruler ticks and tertiary hints.
- Timecodes, BPM, seeds always mono and tabular.
- Display face only for brand, major section headers and empty-state titles. Do not set paragraphs in it.
- Brush/rough lyric font is selected later with a confirmed Cyrillic license.

## Spacing and layout

- Base unit 4 px; scale 4, 8, 12, 16, 24, 32, 48.
- Panel padding 12–16 px; toolbar height 40 px; row height 28–32 px; timeline lane 56 px.
- Radii: 4 px clips, 6 px panels/buttons, 6 px inputs. No 16 px cards everywhere.
- Borders: 1 px hairline; no glass blur.
- Shadows: flat by default; light inset for wells; one soft popover shadow. No glow around controls; active states use border and fill, not halos.
- Dense but not cramped; no giant empty areas.

Layout at 1440+:

- Top bar 48 px.
- Left rail 64 px.
- Context panel 280 px.
- Preview flexible, 16:9 or project aspect.
- Inspector 320 px.
- Timeline 40% of height, resizable.

Minimum window: **1440×900**.

- The context panel and inspector never collapse or disappear. The app enforces the minimum width.
- Height stays flexible down to 800 px; only width is constrained.
- This was corrected after a Stage 1 width-compression bug: shrinking the window used to hide the Generate/settings panel. That is not allowed.

## Component style

- Primary button: signal fill, dark text. Secondary: steel/graphite, border. Ghost: transparent. Danger: red text/border.
- Tabs: underline with signal. Segmented controls for modes.
- Sliders: 2 px track, 12 px thumb; drag-number fields in mono.
- Preset cards: filmstrip thumbnail, 1 px border, duration badge; no auto-play, no gradient placeholders.
- Timeline clips: filmstrip, name, trim handles on hover; text clips show word blocks.
- Beat grid: thin lines; bar lines brighter; playhead signal.
- Icons: Lucide, 1.5 px stroke; no emoji as icons.
- Five states everywhere: default, hover, focus, active, disabled.

## First screen

A demo project is loaded: 36 seconds, 128 BPM, 16:9, several clips, the line «Я так хочу» with word timings, beat grid, waveform, Pulse curve, seed and Generate panel.

At rest, before any input:

- The preview shows a styled lyric line over a dark clip.
- The timeline shows words on beats and clips snapped to the grid.
- The Generate panel shows seed, intensity and the generated state.
- The Text inspector shows the current line.

At the minimum 1440-wide frame all panels stay visible: rail 64, context 280, preview flexible, inspector 320, timeline full width. No panel hides. If no project exists, the same screen appears with a `Demo` badge and `New Project` action; not an empty canvas.

Demo media must be generated placeholder footage or user-provided material. Do not use the reference photo.

## Interaction thesis

**Lyree X behaves like a precise instrument: short mechanical responses of 120–180 ms, no bounce and no parallax; the main motion is Generate assembling the timeline by beats.**

## Motion tokens

| Token | Value | Use |
|---|---|---|
| `motion-fast` | 120–180 ms | Hover, press, small state changes |
| `motion-base` | 200–260 ms | Panels, drawers, toasts |
| `motion-slow` | 400–600 ms | Generate cascade |
| `motion-beat` | 80 ms | Beat pulse and word highlight |
| `ease-standard` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Default |
| `ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Entrances |

No spring or elastic easing in chrome. Content animations may use gentle easing.

## Hover, scroll, focus

- Hover: background one step lighter, border one step brighter, icon lime. No scale on cards.
- Clip hover: trim handles, source name, transition handle, time tooltip.
- Scroll: native panel scroll; no reveal-on-scroll, no parallax.
- Timeline: wheel horizontal scroll; Ctrl+wheel zoom; middle-drag pan; playhead follows.
- Focus: visible 2 px lime ring with offset; never `outline: none` without replacement.

## The one motion

When the user presses Generate:

1. Cut markers appear beat by beat across the timeline.
2. Clips snap into the grid.
3. The Pulse curve draws in lime.
4. Current lyric words highlight.
5. Preview updates.

Duration 400–600 ms. This shows that the track drives the edit. If generation takes longer, show a determinate progress bar, not a shimmer; the cascade runs when the result is ready.

Reduced motion: everything appears instantly with one 120 ms fade; no cascade, no beat pulse.

## Allowed patterns

Mono timecodes, hairline rules, lime LED active states, filmstrip textures, tick marks, subtle inset shadows, dense panels, beat pulse and word highlight in content, Generate cascade.

**Set aside:** routine dark NLE with a blue accent; airy journal minimalism; neon club; mixing console. **Kept:** studio instrument panel + color in content.

## Forbidden

- Purple/blue gradient mesh backgrounds.
- Glassmorphism, blurred panels, glowing orbs.
- Giant rounded cards and excessive whitespace.
- Bounce, elastic, parallax, animated backgrounds.
- Auto-playing videos in preset cards.
- Shimmer skeletons.
- Confetti, emoji icons, decorative gradients in chrome.
- Lime on every control.
- Acid/fluorescent shades in the chrome.
- Purple in the interface chrome.
- Neon glows around active controls.

## Custom window chassis (implemented in Stage 2A)

- Native Windows decorations are disabled. The topbar is the window chrome.
- The titlebar has a drag region, project chip, compact FL-style menu (`FILE / EDIT / ADD / PATTERNS / VIEW / OPTIONS / TOOLS / HELP`) and functional window controls.
- Minimize, maximize/restore and close use the Tauri window API; no fake controls.
- Minimum width 1440 px is enforced; the context panel and inspector never disappear.
- Menu items except FILE are placeholders for now; they must not be styled as bright buttons.
- FILE is a working dropdown: New project, Open project…, Save, Save as… and a newest-first list of local `.lyrx` projects by name.
- The project chip is fixed at 180 px; overflowing names fade out over the last 24 px before `DRAFT` (mask, no ellipsis dots) and expose the full name in a tooltip. It opens its own dropdown, exactly the chip width, with project names only (no caption, dates or extra actions). Row labels start at the chip title's x with the same 12.5 px / 500 typography and 32 px rows. Hairline dividers; no gap, shared border and background, square inner corners, so it looks like the chip continues downward. Opening: fade plus 6 px slide, 150 ms, disabled under reduced motion. It does not open FILE. Topbar controls have no focus outline.
- Text selection is disabled globally; only inputs, textareas, selects and contenteditable fields are selectable.

## Media pool states (implemented in Stage 2C)

- VFR: amber `VFR` badge, mono 8 px, tooltip explains the CFR 30 fps proxy.
- Missing: danger row border, 50% thumbnail, `MISSING` badge, relink icon.
- Scenes: muted `N CUTS` badge and 1 px signal ticks over the thumbnail; detection is on demand.
- Import: progress panel with phase, `N/M`, 3 px signal track and current file name; the pool updates when the batch finishes.
- Drag & drop: dimmed fixed overlay with a dashed signal card; dropping a folder or files starts the same import.
- Media and Generate panels stay mounted; only the inactive one is hidden, so media state and drop listeners survive navigation.
- Skipped files use an amber warning row; recovery/save messages use an amber toast below the topbar.

## Timeline core (implemented in Stage 3)

- Timeline document: tracks, clips, markers, snap mode, zoom, loop and follow.
- Ruler in bars with time labels; zoom 8–240 px/s; Ctrl+wheel zoom, Shift+wheel pan.
- Move snapping always uses the clip's left edge; during the drag the clip follows the pointer and magnets to the grid/edges/markers within 6 px, with a guide showing the release line. On release it snaps to the nearest grid line (edges/markers within 5 px); Alt keeps the move and the drop free. Playhead scrub always snaps to the grid. Drag previews reset when the position returns to the start, and left/width transitions are disabled during the drag.
- Keyboard: Delete/Backspace, Ctrl+Z/Shift+Z/Y, Ctrl+A/C/X/V/D, S split, B blade, V select, M marker, arrows frame-step, Space play/pause; layout-independent `event.code` with a letter fallback.
- Blade is an FL-style cool-blue line with small Y caps on the hovered track, grid-snapped; Alt cuts freely.
- Select/marquee, move, trim, blade, split, copy/cut/paste, delete, duplicate, 100-step undo.
- Clip menu: Copy/Cut/Duplicate/Split/Delete/Lock. Empty lane: Paste here/Add marker here/Select all/Clear selection. Marker menu: Jump/Delete. Browser context menu is suppressed outside inputs.
- BPM is editable in the toolbar pill; the grid and ruler follow it.
- Track mute/solo/lock/visibility; overlap shown as a striped transition placeholder.
- Transport drives the playhead; audio is played through a hidden element and stays in sync.
- Filmstrip, image thumbnail and waveform inside clips; media added by dragging from the pool or double-click.
- Media rows expose only the favorite star; add/scenes/ban/relink live in the right-click menu. Favorites sort newest-first and persist.

## Feedback after Stage 0

The acid-lime palette was rejected as too harsh. The muted replacement is accepted as an interim, but the owner says it now reads too gray. The next direction is **strict metallic graphite**: not bright, not washed out — a dense mid-contrast instrument with steel edges, readable type and one restrained signal.

Stage 1 must add hierarchy without returning to acid or neon:

- two or three neutral elevations with clearer separation (base, panel, raised, well);
- more typographic contrast: display/brand, UI body, mono timecodes;
- restrained chartreuse only on action, playhead, selection and progress;
- desaturated content violet only inside the preview/presets;
- readable secondary text, no 8–9 px body labels;
- depth from hairlines, inset wells and soft popover shadows — not glow;
- validate at the 1440×900 minimum and a wider 1600/1920 frame with the owner before feature work.

### Stage 1 direction — strict metallic graphite

**Reference logic:** FL Studio's spatial hierarchy — menu/toolbar, browser, playlist with track headers, compact controls — without its toolbar clutter. Do not copy FL Studio colors. Do not copy its density. Take the structure, remove the noise.

**Palette proposal (to validate in Stage 1):**

| Role | Hex | Job |
|---|---|---|
| base | `#111316` | app background |
| panel | `#181B1F` | panels |
| raised | `#1F2328` | hover/popovers |
| well | `#0C0E10` | inputs, timeline wells |
| border | `#31353C` | 1 px lines |
| highlight | `#4A4F57` | top bevel, active edge |
| text | `#ECEEF0` | primary |
| muted | `#A6ABB3` | secondary |
| steel | `#C3C9D1` | secondary buttons, metallic accents |
| signal | `#A3B86C` | playhead, selection, progress; not acid |
| content | `#8E74AE` | lyrics/preset content only |
| danger | `#D96A6A` | delete/record |
| warning | `#C9A45E` | warnings |

**Surfaces:** subtle vertical gradients, 1 px top highlight, 1 px bottom shadow, 3 px radii, inset wells. No glass, no glow, no colorful shadows.

**Typography:** propose **IBM Plex Sans** for UI (technical, Cyrillic), **IBM Plex Mono** for timecodes and numbers, **Unbounded** only for the wordmark/logo. Validate the switch before bundling.

**Layout change:** remove the permanent lyrics/timing drawer under the preview. Add a **Timings** button to the toolbar. It opens a modal workspace:

- left: line list and import (JSON/CSV);
- center: selected line with word/start/end table;
- right: tap sync, playhead set-start/set-end, nudge, snap to onset;
- footer: apply, cancel, undo.

The preview gets the reclaimed height. The timeline stays the main workspace. This is Stage 1 work, not a Stage 0 patch.

**Libraries for Stage 1:** Radix UI primitives (dialog, menu, tabs, tooltip), Lucide icons, `react-resizable-panels` for panel/timeline resizing, `@tanstack/react-virtual` for long media/lyrics lists, Motion for 120–180 ms micro-interactions. Timeline stays custom Canvas/DOM. No dependency is installed before the Stage 1 gate.

## Design QA checklist

- [ ] Every color, spacing and radius comes from `MASTER.md`.
- [ ] Chrome is neutral; purple only in content.
- [ ] Lime only for action/playhead/selection/progress.
- [ ] Five states on every interactive component.
- [ ] Focus rings visible; contrast checked.
- [ ] Reduced motion works.
- [ ] 1440×900 minimum: no clipping, context panel and inspector always visible.
- [ ] The window cannot be resized below 1440 px.
- [ ] No forbidden patterns.
- [ ] The first screen shows the product's mechanism at rest.
- [ ] The one motion works and has a reduced-motion form.
