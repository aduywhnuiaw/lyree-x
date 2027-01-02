# Wave 3 — Font loading audit & optimization

Status: complete, ready for review
Branch: `perf/font-loading` (based on `main` `e3c078d`)
Date: 2027-01-02

## Audit: what is actually required

| Family | Package | Required weights | Source of requirement | Subsets |
|---|---|---|---|---|
| IBM Plex Sans | `@fontsource/ibm-plex-sans` 5.3.1 | 400, 500, 600, 700 | UI body/controls (`app.css`: 400/500/600/700), Clean Caption (600), Karaoke (700), Text inspector weight list | Cyrillic + Latin |
| IBM Plex Mono | `@fontsource/ibm-plex-mono` 5.3.2 | 400, 500, 600, 700 | `.mono` UI labels/timecode (400/500/600), Mono Typewriter preset (600), weight list (400–700) | Cyrillic + Latin |
| Unbounded | `@fontsource/unbounded` 5.3.1 | 400, 500, 600, 700, 800, 900 | Display CSS 700/800, Kinetic Stack (800), Neon Karaoke (700), base style (800), weight list (400–900) | Cyrillic + Latin |
| Oswald | `@fontsource/oswald` 5.3.1 | 400, 500, 600, 700 | Broadcast Glitch preset (700), content font list (400–700) | Cyrillic + Latin |
| Caveat | `@fontsource/caveat` 5.3.1 | 400, 500, 600, 700 | Handwritten preset (700), content font list (400–700) | Cyrillic + Latin |
| Playfair Display | `@fontsource/playfair-display` 5.3.1 | 400, 500, 600, 700, 800 | Editorial Serif preset (800), content font list (400–800) | Cyrillic + Latin |

- **27 weights × 2 subsets = 54 font faces**, all `normal` style. No CSS rule, preset or sample uses italics; the Text inspector italic toggle continues to use synthetic oblique (unchanged). Oswald/Caveat/Playfair are content-only families (presets + font picker), but all six families/weights stay bundled because the font manager exposes every weight and preset samples rely on them.
- **Subsets:** Cyrillic + Latin only, matching the previous `@fontsource/*/cyrillic-*.css` + `latin-*.css` imports. `latin-ext`, `cyrillic-ext`, `greek`, `vietnamese`, `symbols2` were never bundled and are not needed by RU/EN UI or lyric content.
- **Source inspection:** `@fontsource` per-subset files (`cyrillic-400.css`, `latin-400.css`) include **no `unicode-range`** and declare both `.woff2` and legacy `.woff` sources. Full `400.css`/`index.css` files add all subsets (cyrillic-ext, greek, vietnamese, latin-ext, …) and would multiply payload, so they were not used.
- **Source of truth:** `BUILT_IN_FONTS` in `src/features/text/fonts.ts` defines family/weight availability (canvas `ensureFontLoaded`, font picker, weight dropdown); `TextPreview` → `fonts.ts` → `fontAssets.ts` keeps font CSS in the initial entry graph.

## Root causes found on `main` `e3c078d`

- `src/main.tsx` (16 faces) and `src/features/text/fontAssets.ts` (54 faces) both imported `@fontsource` CSS; Vite deduplicated the modules into 54 `@font-face` rules, but left the source duplicated.
- Every built `@font-face` was missing `unicode-range` and shipped `woff2` + `woff`: Vite copied **108 font files / 2,338.84 kB** into `dist/assets`. The 54 `.woff` files (1,252.70 kB) are never requested by WebView2/Chromium, and without `unicode-range` the browser treats both Cyrillic and Latin faces as full-range and downloads both for every used weight.
- Measured baseline on `e3c078d` was **108 font files** (54 `@font-face` × 2 formats), not 126; all figures below are from the actual builds.

## What changed

- **`src/styles/fonts.css`** (new): single source of 54 `@font-face` declarations generated from the installed `@fontsource` weight CSS — only `cyrillic` + `latin` subsets, `woff2`-only (`format("woff2")`), explicit `unicode-range` per subset (ranges verified disjoint for sampled Cyrillic/Latin glyphs), `font-display: swap`, weights synced to `BUILT_IN_FONTS`. Font URLs reference package files via `@fontsource/<pkg>/files/*.woff2` (resolved by Vite in both dev and production; dev smoke verified `font/woff2` 200).
- **`src/features/text/fontAssets.ts`**: now only imports `../../styles/fonts.css` (comments document the rules and guard).
- **`src/main.tsx`**: removed the 16 redundant direct `@fontsource` CSS imports; entry CSS still receives all faces through the static `TextPreview` → `fonts` → `fontAssets` graph (built CSS starts with the 54 rules, confirmed by guard).
- **`scripts/check-font-assets.mjs`** + **`npm run check:fonts`**: parses all built CSS and `BUILT_IN_FONTS`; asserts exactly 54 woff2 faces (27 weights × Cyrillic/Latin, one rule each), no `font-style` italics/extras, every face has `unicode-range` covering its subset without overlap, no `.woff`/TTF/OTF assets, no unreferenced/missing files, no direct `@fontsource` CSS imports in `src/`, and budgets: files ≤ 54, font bytes ≤ 1,200 kB, `@font-face` CSS ≤ 18 kB (actual 15.13 kB). Wired into `.github/workflows/ci.yml` `frontend` after `check:bundle`.
- **`scripts/font-probe.mjs`** (new, `node scripts/font-probe.mjs`): headless Edge against production `dist/` behind the production CSP; for every built-in family/weight it verifies both Cyrillic and Latin faces load (`status === "loaded"`, correct `unicode-range`), canvas renders non-empty ink for Cyrillic + Latin text that differs from the generic fallback (no silent fallback), only `.woff2` requests occur, no font request fails, and UI stacks resolve to IBM Plex Sans / IBM Plex Mono / Unbounded. Writes `docs/qa/font-probe-results.json`.
- **Preload:** not added — Vite hashes font URLs and the Tauri payload is local; a custom manifest/preload plugin would add complexity for negligible transfer gain. Skipped per task guidance.

## Before / after (measured builds)

| Metric | Before (`e3c078d`) | After | Delta |
|---|---:|---:|---:|
| Font files in `dist/assets` | 108 (54 woff2 + 54 woff) | **54** (54 woff2 + 0 woff) | **−54 files (−50%)** |
| Total font payload | 2,338.84 kB | **1,086.14 kB** | **−1,252.70 kB (−53.6%)** |
| — woff2 payload | 1,086.14 kB | 1,086.14 kB | 0 (glyph coverage unchanged) |
| — legacy woff payload | 1,252.70 kB | 0 kB | −1,252.70 kB |
| `@font-face` rules / CSS bytes | 54 / 12,786 B | 54 / 15,132 B | +2,346 B (explicit `unicode-range`) |
| Entry CSS | 128.04 kB raw / 21.31 kB gz | 130.38 kB raw / **20.89 kB gz** | +2.34 kB raw, **−0.42 kB gz** |
| Initial JS | 533.91 kB raw / 160.93 kB gz | 533.91 kB raw / 160.93 kB gz | unchanged |
| Headless Edge boot font requests | 16 woff2 / 275.62 kB decoded | **15 woff2 / 254.53 kB decoded** | **−1 file / −21.09 kB (−7.6%)** |
| Headless Edge boot all resources (decoded) | 1,002.72 kB (24 entries) | **983.97 kB** (23 entries) | **−18.75 kB (−1.9%)** |
| Vite build time | ~7.48 s | ~7.49 s | unchanged (measurement noise) |
| `npm run check:bundle` | PASS | PASS (budgets unchanged) | — |
| `npm run check:fonts` | n/a | PASS (54 woff2, 1,086.14 kB, 15.13 kB CSS) | new guard |

Per-family payload after: Unbounded 12 files / 201.80 kB; IBM Plex Sans 8 / 153.27 kB; IBM Plex Mono 8 / 94.80 kB; Playfair Display 10 / 175.30 kB; Caveat 8 / 383.46 kB; Oswald 8 / 77.50 kB.

## Verification

- `npm.cmd run lint` — pass.
- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — 28 files, 372 tests pass.
- `npm.cmd run build` — pass, no warnings, `dist/.vite/manifest.json` emitted.
- `npm.cmd run check:bundle` — PASS: initial JS 533.91 kB raw / 160.93 kB gzip (budgets 600/180), entry CSS 130.38 / 20.89 (budgets 160/30), all 9 heavy chunks lazy `[ok]`.
- `npm.cmd run check:fonts` — PASS: 54 woff2 / 54 faces / 1,086.14 kB / @font-face CSS 15.13 kB; all families/weights match `BUILT_IN_FONTS`.
- `node scripts/font-probe.mjs` — PASS: 54/54 faces loaded; 27 family/weight combinations × Cyrillic + Latin canvas render checks pass (ink > 0, differs from fallback); 54 unique woff2 assets requested across full probe, 0 `.woff`; 0 console errors, 0 page errors, 0 failed font requests. Boot: 15 woff2 requests.
- `POLISH_AUDIT_PORT=4215 node scripts/polish-a11y-check.mjs` — PASS on final production build (0 console/page/CSP problems, 0 sourcemaps; tab/focus/dialogs/layout/lyrics toggle checks same as baseline; generated `docs/qa/polish-*` artifacts restored to avoid noise).
- `node scripts/check-licenses.mjs` — 89/89 policy checks pass (OFL mapping/license texts/notices unchanged).
- `node --test scripts/release-scripts.test.mjs` — 14/14 pass.
- Vite dev smoke: `/src/styles/fonts.css` and referenced `/node_modules/@fontsource/...woff2` served 200 `font/woff2`.

## Remaining risks / follow-ups

- **woff2-only** assumes WebView2/modern Chromium (true for Tauri 2 on Windows 10/11; supported Edge has decoded woff2 for years). If a legacy engine ever needs `.woff`, re-add `woff` sources for those faces and raise the guard budget — do not reintroduce silently.
- **Subset coverage** is Cyrillic + Latin, identical to before: `latin-ext` (e.g. Polish ł/ą), `cyrillic-ext` (Old Church Slavonic/minority glyphs), Greek and Vietnamese still fall back to system fonts. If lyric content needs them, add the relevant subset files + ranges to `src/styles/fonts.css` and update `scripts/check-font-assets.mjs` accordingly.
- **54 woff2 files / 1.09 MB** still ship in the installer payload. Further reductions would require variable-font packages (new dependencies + potential weight/metric differences), aggressive subsetting tooling, or lazy-loading content-only families (Oswald/Caveat/Playfair, extra Unbounded/Plex weights) behind dynamic CSS imports and prefetch on preset/font selection; skipped here to keep all built-in families/weights synchronously available to the canvas preview and exporter.
- **Boot still fetches 15 woff2 files (~255 kB decoded)** for UI (IBM Plex Sans 400–700, Mono 400–600, both scripts) plus Unbounded 700/800 used by the default preset/display CSS. This is local Tauri IPC/asset loading and unchanged in kind, just 21 kB lighter thanks to disjoint `unicode-range`.
- **No italic faces** are bundled (same as before); the italic toggle uses synthetic oblique. True italics would add 27+ files and should be treated as a separate decision.
- `@fontsource` package upgrades may change file names or unicode-range tables; `check:fonts` and `font-probe` catch broken/missing faces in CI and local QA. `src/styles/fonts.css` is checked in and cites the 5.3.x package generation.
