# QA

This file is filled in as stages land. The full release matrix is in `docs/planning/RELEASE.md`.

## Stage 0 checklist

- [ ] App opens in `tauri dev`.
- [ ] Shell renders at 1440×900 and 1280×800 without clipping.
- [ ] WebCodecs support check returns per-codec results.
- [ ] 1080p H.264 encode test produces chunks.
- [ ] FFmpeg version command returns a version.
- [ ] 5-second test clip is generated and plays in the spike panel.
- [ ] Canvas 3-layer FPS is measured.
- [ ] `cargo test --workspace` is green.
- [ ] `npm run typecheck`, `npm test`, `npm run build` are green.
- [ ] NSIS installer builds and installs on the local machine.

## Evidence

Store screenshots and logs in `docs/qa/` and link them from the stage report.
