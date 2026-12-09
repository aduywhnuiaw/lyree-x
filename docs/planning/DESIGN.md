# Lyree X — design direction

Status: approved direction (2026-12-10)
Last updated: 2026-12-10

This file is the approved brief. The full `MASTER.md` with production tokens and component specs is generated in Stage 0/1 and validated before feature work.

## Visual thesis

**Lyree X looks like a night studio machine: a graphite body, cold metal and one lime action signal; color, neon and gradients live only inside lyrics, preview and presets.**

Not a generic dark NLE with a blue accent. Not a neon SaaS dashboard. The chrome is neutral; the content is colorful.

## Color

Dark theme only in v1. No light theme.

| Token | Hex | Job |
|---|---|---|
| `bg` | `#0A0B0D` | App background |
| `panel` | `#121316` | Panels, timeline lanes |
| `panel-raised` | `#17181C` | Popovers, hover surfaces |
| `border` | `#26272D` | 1 px borders, dividers |
| `text` | `#ECECEE` | Primary text |
| `text-muted` | `#8C8E96` | Secondary labels, hints |
| `accent` | `#C6FF3D` | Action, playhead, selection, progress, beat pulse |
| `danger` | `#FF5C5C` | Delete, record, errors |
| `warning` | `#FFB454` | Warnings, low confidence |
| `content-accent` | `#A855F7` | Lyrics, preset previews only; never chrome |

Rules:

- Lime is the signal color: it marks both the action and the timing signal because the product is about timing.
- Purple is content, not chrome. No purple buttons, borders, glows or gradients in the interface.
- No color accent on every control. Lime appears only where the user acts or where time is indicated.
- Contrast: body text ≥ 4.5:1; large text and UI boundaries ≥ 3:1; compute exact ratios in `MASTER.md`.

## Typography

| Role | Face | Why |
|---|---|---|
| UI | **Golos Text** | Russian-designed grotesque, readable at 12–13 px, not the default Inter |
| Display / brand | **Unbounded** | Wide, sharp, Cyrillic; gives the X and section titles a distinctive voice |
| Mono / numbers | **JetBrains Mono** | Timecodes, BPM, seeds, numeric fields; instrument feel |
| Content starter set | Unbounded, Oswald, Caveat, Marck Script, Playfair Display | Lyric styles with Cyrillic; custom font import |

Usage:

- UI body 13 px / 1.45; controls 12–13 px; captions 11 px; panel titles 16–20 px; page titles 24–28 px.
- Timecodes, BPM, seeds always mono and tabular.
- Display face only for brand, major section headers and empty-state titles. Do not set paragraphs in it.
- Brush/rough lyric font is selected later with a confirmed Cyrillic license.

## Spacing and layout

- Base unit 4 px; scale 4, 8, 12, 16, 24, 32, 48.
- Panel padding 12–16 px; toolbar height 40 px; row height 28–32 px; timeline lane 56 px.
- Radii: 4 px clips, 6 px panels/buttons, 6 px inputs. No 16 px cards everywhere.
- Borders: 1 px hairline; no glass blur.
- Shadows: flat by default; light inset for wells; one soft popover shadow. No glow except a restrained lime active state.
- Dense but not cramped; no giant empty areas.

Layout at 1440+:

- Top bar 48 px.
- Left rail 64 px.
- Context panel 280 px.
- Preview flexible, 16:9 or project aspect.
- Inspector 320 px.
- Timeline 40% of height, resizable.

Layout at 1280×800:

- Context panel collapses into the rail; inspector becomes a drawer; timeline remains whole.
- Minimum supported window: 1280×800. Below that, show a clear warning, do not silently break.

## Component style

- Primary button: lime fill, black text. Secondary: graphite fill, border. Ghost: transparent. Danger: red text/border.
- Tabs: underline with lime. Segmented controls for modes.
- Sliders: 2 px track, 12 px thumb; drag-number fields in mono.
- Preset cards: filmstrip thumbnail, 1 px border, duration badge; no auto-play, no gradient placeholders.
- Timeline clips: filmstrip, name, trim handles on hover; text clips show word blocks.
- Beat grid: thin lines; bar lines brighter; playhead lime.
- Icons: Lucide, 1.5 px stroke; no emoji as icons.
- Five states everywhere: default, hover, focus, active, disabled.

## First screen

A demo project is loaded: 36 seconds, 128 BPM, 16:9, several clips, the line «Я так хочу» with word timings, beat grid, waveform, Pulse curve, seed and Generate panel.

At rest, before any input:

- The preview shows a styled lyric line over a dark clip.
- The timeline shows words on beats and clips snapped to the grid.
- The Generate panel shows seed, intensity and the generated state.
- The Text inspector shows the current line.

Wide frame: timeline takes the width; inspector 320 px; preview 16:9. Narrow 1280: context panel collapses, inspector drawer, timeline stays whole. If no project exists, the same screen appears with a `Demo` badge and `New Project` action; not an empty canvas.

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
- Purple in the interface chrome.

## Design QA checklist

- [ ] Every color, spacing and radius comes from `MASTER.md`.
- [ ] Chrome is neutral; purple only in content.
- [ ] Lime only for action/playhead/selection/progress.
- [ ] Five states on every interactive component.
- [ ] Focus rings visible; contrast checked.
- [ ] Reduced motion works.
- [ ] 1280×800 no clipping; 1440+ layout correct.
- [ ] No forbidden patterns.
- [ ] The first screen shows the product's mechanism at rest.
- [ ] The one motion works and has a reduced-motion form.
