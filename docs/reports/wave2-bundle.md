# Wave 2 — Bundle split & startup loading

Status: complete, ready for review (subagent worktree handoff)
Branch: `perf/bundle-split` (rebased onto `main` `3197dbe`, includes PR #34 lyrics-panel toggle)
Date: 2027-01-02

## What was done

### Code splitting (initial entry stays shell/preview/timeline/lyrics)

- **Export dialog** (`src/App.tsx`): `React.lazy` + `Suspense`; mounted on first open and kept mounted afterwards so the background export queue and jobs survive closing the dialog. Chunk prefetched on hover/focus of the topbar Export button and the `Файл → Экспорт…` item.
- **Export engine / mediabunny** (`src/features/export/ExportDialog.tsx`, `webcodecsSupport.ts`): moved the WebCodecs capability probe into `webcodecsSupport.ts` (no mediabunny imports) and made the dialog load `runner.ts` via dynamic `import()` only when a job actually starts. Opening the dialog no longer pulls mediabunny/compositor/audio; the engine (mediabunny + WebCodecs + frame providers + compositor + Stage 6 text bridge) is fetched on first export run, with a retryable loader promise.
- **Whisper + Lyrics import** (`src/features/lyrics/LyricsPanel.tsx`): `WhisperDialog`/`WhisperPanel` and `LyricsImportDialog` are `React.lazy` and mounted on first open (prefetched on hover/focus of their triggers). Radix Dialog + shared dialog deps now live in an async shared chunk instead of the entry.
- **Generate panel / Pulse generator** (`src/App.tsx`): `GeneratePanel` is lazy; `Timeline.tsx` no longer statically imports `applyPulseAction` — the `lyree:pulse-apply` handler dynamically imports `pulse/generator` with an ordered promise chain so rapid events still apply in order to the latest doc.
- **Text inspector** (`src/App.tsx`): `TextInspector` is lazy; the preview’s text renderer, fonts and presets stay in the initial bundle so the canvas preview is unchanged.
- **Updates + Spike** (`src/App.tsx`, `src/features/updates/useUpdater.ts`): `UpdateDialog` is lazy and mounted on first open; `useUpdater` dynamically imports `updaterService` (so `@tauri-apps/plugin-updater` leaves the entry); `SpikePanel` is lazy.
- **Loading fallbacks** (`src/lib/lazyFallback.tsx`, `src/styles/app.css`): lightweight dialog overlay + panel fallbacks using existing tokens, the existing `.spin` spinner and `role="status"`; panels reserve min height so there is no layout jump. Dialogs still use Radix semantics and `useDialogReturnFocus`; `dialogFocus.ts` now starts `wasOpenRef` as `false` so a lazily mounted, initially open dialog records the trigger and restores focus (verified by the polish probe).
- **Vite config** (`vite.config.ts`): `manifest: true` (used by the guard) and `chunkSizeWarningLimit: 650` for the on-demand export engine chunk (entry guarded separately). `sourcemap: false` unchanged. No `manualChunks`: Rollup’s automatic shared chunks keep the split to 14 JS files with no entry fragmentation.
- **Guard** (`scripts/check-bundle-size.mjs`, `package.json` `check:bundle`, CI `frontend` job): parses `dist/.vite/manifest.json`, computes the initial static JS graph from `index.html`, enforces raw/gzip budgets (initial JS ≤ 600/180 kB, entry CSS ≤ 160/30 kB, with ~13–15% headroom), asserts all heavy feature chunks are dynamic and outside the initial graph yet dynamically reachable, checks mediabunny API markers are absent from initial JS, and fails on unlisted JS assets. Prints the full table and exits non-zero on regression.

### Measured sizes (Vite build; gzip = zlib level 9)

Baseline `main` `dad7a56`: single entry `index-D0pjZIbL.js` 1312.16 kB raw / 375.12 kB gzip; `index-DygMi_6o.css` 127.47 kB raw / 21.47 kB gzip.

| Asset | Before (kB raw / gzip) | After (kB raw / gzip) | Loading |
|---|---:|---:|---|
| Entry `index-*.js` | 1312.16 / 375.12 | **530.02 / 159.92** | initial |
| Entry CSS | 127.47 / 21.47 | 128.04 / 21.31 | initial |
| `runner-*.js` (export engine + mediabunny + compositor) | — | 586.19 / 156.03 | lazy, first export run |
| `ExportDialog-*.js` | — | 46.51 / 14.90 | lazy, export dialog open |
| `dialogFocus-*.js` (shared Radix dialog deps) | — | 42.48 / 14.52 | lazy, first dialog open |
| `TextInspector-*.js` | — | 25.53 / 7.45 | lazy, inspector text tab (default view) |
| `WhisperDialog-*.js` (Whisper panel) | — | 25.01 / 8.36 | lazy, Whisper open |
| `generator-*.js` (Pulse engine) | — | 22.22 / 8.62 | lazy, Generate panel / pulse apply |
| `GeneratePanel-*.js` | — | 14.53 / 5.02 | lazy, Generate nav (default view) |
| `LyricsImportDialog-*.js` | — | 8.88 / 3.20 | lazy, Import open |
| `SpikePanel-*.js` | — | 7.16 / 3.03 | lazy, `?spike=auto` |
| `UpdateDialog-*.js` | — | 6.53 / 2.42 | lazy, update dialog open |
| `updaterService-*.js` | — | 2.21 / 1.04 | lazy, updater init effect |
| `check`/`rotate-ccw` shared icon chunks | — | 0.66 / 0.53 | lazy, with dependent chunks |
| **All JS chunks total** | **1312.16 / 375.12** | 1317.93 / 385.06 | — |

- **Initial entry JS: −59.6% raw, −57.4% gzip** (1.31 MB → 530 kB; 375 kB → 160 kB gzip).
- Default boot in headless Edge requests entry + the two default lazy panels (Generate, TextInspector) + `updaterService` + two tiny shared icon chunks: **595.17 kB raw / 182.58 kB gzip** vs 1312.16 / 375.12 (**−54.6% raw, −51.3% gzip**).
- The export engine + mediabunny (586 kB raw / 156 kB gzip) is no longer on the startup path at all.
- Total JS gzip across all chunks is +9.94 kB (+2.6%) from chunk boundaries/shared chunks; initial bytes are the win.

## How to run / test

```powershell
npm.cmd install
npm.cmd run lint; npm.cmd run typecheck; npm.cmd run test; npm.cmd run build; npm.cmd run check:bundle
node scripts/polish-a11y-check.mjs   # headless Edge production-CSP probe
```

## Verification

- `npm.cmd run lint` — pass.
- `npm.cmd run typecheck` — pass.
- `npm.cmd run test` — 27 files, 336 tests pass.
- `npm.cmd run build` — pass, no chunk-size warning (manifest emitted, no source maps).
- `npm.cmd run check:bundle` — **PASS**; initial JS 530.02 kB raw / 159.92 kB gzip (budgets 600/180), CSS 128.04/21.31 (budgets 160/30), all 9 heavy checks `[ok]`.
- `node scripts/check-licenses.mjs` — 40/40 policy checks pass.
- `node --test scripts/release-scripts.test.mjs` — 13/13 pass.
- `node scripts/polish-a11y-check.mjs` (post-rebase, `POLISH_AUDIT_PORT=4215`) — all checks pass, 0 console errors/page errors/CSP violations, 0 sourcemaps; Tab navigation, file menu, Import/Whisper/Export dialog focus traps + Escape + focus return (including File-menu Export fallback to topbar), rail switching, inspector tabs (TextInspector loaded lazily), Escape-cancel and 1280/1440 layouts match the recorded baseline; new `lyricsToggle` check passes (`ok: true`: hidden by default, Timeline button opens/closes with active + `aria-expanded`, chevron collapses, preview height restores); `focusRings.allHaveIndicator` is `false` only because the `.lyr-btn` probe targets the now-hidden lyrics panel, identical to the recorded `origin/main` baseline. Generated `docs/qa` artifacts restored after the run.

## Integration note (rebase onto `3197dbe`, PR #34)

Rebased `perf/bundle-split` onto `origin/main` `3197dbe` with no manual conflicts: git auto-merged `App.tsx` (kept `timingsOpen` default `false` + Timeline `timingsOpen`/toggle handler alongside the lazy Suspense wrappers), `Timeline.tsx` (kept `timings-trigger` active class / `aria-expanded` / `aria-controls="lyrics-panel"` alongside the dynamically imported Pulse generator apply handler), and `LyricsPanel.tsx` (`id="lyrics-panel"` kept with lazy Import/Whisper dialogs). `scripts/polish-a11y-check.mjs` and `docs/qa` artifacts from PR #34 were preserved. All checks were re-run after the rebase; only the entry chunk grew slightly (+0.23 kB raw) from the toggle wiring.
- Temporary headless probe (mocked Tauri IPC, removed after use): app boots with entry + default lazy chunks; Export dialog opens **without** requesting `runner-*.js`; clicking «Экспортировать» loads `runner-*.js` on demand and the queue shows a handled job error for a mocked native failure; Escape closes the dialog; 0 console/page errors.

## Remaining risks / follow-ups

- First open of a lazy dialog / first export run pays a local chunk fetch. Hover/focus prefetch covers Export/Import/Whisper; direct keyboard activation shows the loading fallback briefly. The engine chunk loads while the job is in «Подготовка».
- `React.lazy` has no app-level error boundary; a corrupted/missing async asset would surface as a render error (Tauri local assets normally make this unlikely). Export executor failure resets its promise so a later job retries; Timeline pulse-apply chunk failure is swallowed; updater service import failure would reject its init effect (same non-critical path as before).
- `build.manifest` adds `dist/.vite/manifest.json` (~37 kB raw / 3.5 kB gzip) to the Tauri dist payload; negligible, but it is shipped. Two tiny shared icon chunks (`check`, `rotate-ccw`, <0.4 kB each) exist on demand; not worth extra config to merge.
- Fonts/CSS were intentionally left untouched: `fontAssets.ts` still registers all 6 content families (126 font binaries, CSS 128 kB raw) for the initial preview; lazy-loading non-UI content fonts is the next bundle/startup candidate.
- Generate panel and TextInspector are default views, so their chunks are requested right after first paint; this keeps UX identical while shrinking the blocking entry.
- No real-Tauri WebView2 re-run of export was performed here (headless Edge with mocked IPC + unit/probe coverage); an integrated export smoke in WebView2 remains recommended before release, as noted in Stage 10/13.
