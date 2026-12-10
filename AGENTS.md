# Lyree X — agent rules

Status: mandatory for the executing agent
Repository: https://github.com/aduywhnuiaw/lyree-x
Current stage: 2 — project core and media import
Last updated: 2026-12-10

Planning docs live in `docs/planning/` (local copy: `C:\Users\Kirill\.opencode\plan\lyree-x\`).
Work only in stages. Never start the next stage before explicit user approval.
This checklist is not advisory. The agent must tick items and attach evidence.

## Stage workflow

- [ ] Read `README.md`, `docs/planning/PLAN.md`, `docs/planning/STAGES.md`, `docs/planning/DESIGN.md`, `docs/planning/RELEASE.md`, `docs/planning/AGENT_CHECKLIST.md`.
- [ ] Update `STATUS.md`: stage start, branch, date.
- [ ] Create a branch from up-to-date `main`: `feat/`, `fix/`, `perf/`, `design/`, `docs/`, `test/`, `chore/`.
- [ ] Announce stage scope and out-of-scope in the PR description.
- [ ] Implement only the current stage scope.
- [ ] Run all checks and manual QA.
- [ ] Write `docs/reports/stage-NN.md` using the template in `STAGES.md`.
- [ ] Prepare a demo: screenshots, video, benchmark, exported file, logs.
- [ ] Post a stage report and wait for explicit user approval.
- [ ] If corrections: fix in the same branch, re-run checks, re-report.
- [ ] After approval: merge PR, update `STATUS.md`, then start the next stage.
- [ ] Never start the next stage before approval.
- [ ] Stop and ask if architecture or scope changes.

## A. Bootstrap

- [ ] Create the public GitHub repo `lyree-x` (owner to confirm).
- [ ] Add `README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`.
- [ ] Add issue templates, PR template, `CODEOWNERS` (optional), `docs/adr/`.
- [ ] Protect `main`: PR required, status checks, linear history, no force push, no deletion.
- [ ] Add CI: Rust fmt/clippy/test; frontend lint/typecheck/test/build; cargo-deny; secret scanning; Dependabot.
- [ ] Add release workflow on `v*`: build, sign, **draft** release. No auto-publish.
- [ ] Add GitHub Secrets: Tauri signing key/password; Authenticode PFX/password if available.
- [ ] Add `.gitignore`: `target/`, `node_modules/`, `dist/`, `*.exe`, `binaries/`, `models/`, caches.
- [ ] Add `THIRD_PARTY_NOTICES.md`.
- [ ] Add `docs/DEV_ENV.md`, `docs/RELEASE.md`, `docs/UPDATE.md`, `docs/QA.md`.
- [ ] Install Rust stable MSVC, VS Build Tools C++, Node 26, WebView2, FFmpeg; use `npm.cmd`.
- [ ] Scaffold Tauri 2 + React 19 + TS + Vite + Rust workspace.
- [ ] Prepare clean Windows 10/11 VM snapshots.

## B. Spike

- [ ] Branch `spike/foundation`.
- [ ] Tauri shell + local media protocol with Range.
- [ ] WebCodecs decode via mediabunny; draw WebGL; scrub; measure.
- [ ] WebCodecs encode 5 s 1080p H.264; codec string per resolution; mux; `ffprobe`.
- [ ] FFmpeg sidecar: proxy, thumbnail, waveform, scene.
- [ ] 3 video layers + text at 30/60 fps; measure.
- [ ] FFmpeg fallback: ASS/libass + filter graph for 5 s.
- [ ] Delivery skeleton: NSIS installer, draft release, `latest.json`, update 0.0.1 → 0.0.2 on clean VM.
- [ ] Record results in `docs/SPIKE.md`; choose primary/fallback.
- [ ] If WebCodecs is unstable, switch to FFmpeg-native and re-approve.
- [ ] PR and merge after approval.

## C. Design system

- [ ] Write `MASTER.md` from `DESIGN.md`.
- [ ] Add Golos Text, Unbounded, JetBrains Mono, content fonts; licenses.
- [ ] Generate Tailwind theme / CSS variables.
- [ ] Build base components with five states.
- [ ] Build app shell: top bar, rail, context panel, preview, inspector, timeline.
- [ ] 1280×800 and 1440+ layouts.
- [ ] Focus rings, contrast, reduced motion.
- [ ] Rendered preview in browser; user validates.
- [ ] PR.

## D. Feature loop

- [ ] Branch from up-to-date `main`.
- [ ] One feature per PR; feature flag if risky.
- [ ] Unit + integration tests.
- [ ] `cargo fmt --check`.
- [ ] `cargo clippy -- -D warnings`.
- [ ] `cargo test`.
- [ ] `npm.cmd run lint`.
- [ ] `npm.cmd run typecheck`.
- [ ] `npm.cmd run test`.
- [ ] `npm.cmd run build`.
- [ ] Manual QA on Windows.
- [ ] Update `CHANGELOG.md` and docs.
- [ ] PR template: what/why, test plan, risk, rollback, screenshots.
- [ ] CI green; conversations resolved; squash merge; delete branch.
- [ ] Never push to `main`; never merge red CI.

## E. Installer

- [ ] Tauri NSIS, per-user, no admin.
- [ ] Offline WebView2 bootstrapper.
- [ ] Bundle FFmpeg/ffprobe LGPL, fonts, Whisper model, notices.
- [ ] Model in `%LOCALAPPDATA%\Lyree X\models`.
- [ ] `.lyrx` association; icons; RU/EN; license page.
- [ ] VC++ runtime check.
- [ ] Build full installer and app-only update package.
- [ ] Sign updater package; Authenticode if available.
- [ ] Clean Windows 11 VM: install, launch, import, analyze, generate, export, save, uninstall.
- [ ] Clean Windows 10 VM without WebView2: same.
- [ ] No admin; Cyrillic paths; DPI 125/150; RU locale.
- [ ] No external downloads except update check.
- [ ] Projects survive uninstall.
- [ ] Evidence in `docs/qa/install-*.md`.

## F. Updates

- [ ] Generate Tauri updater keypair; public key in app; private key in Secrets.
- [ ] Release workflow: draft release with full + update installers, `latest.json`, signatures, checksums.
- [ ] `latest.json` points to app-only package.
- [ ] App checks on launch, every 6 hours, and manually.
- [ ] UI: version, notes, size, Later/Update, progress, signature verify, silent install, restart.
- [ ] Defer during export/render.
- [ ] Test: v1 clean install; v2 draft invisible; publish v2; update; model/projects/settings preserved.
- [ ] Bad signature rejected; offline check graceful; failed update keeps v1.
- [ ] Rollback docs.
- [ ] `docs/UPDATE.md` + evidence.

## G. Release

- [ ] Version bump in `package.json`, `Cargo.toml`, `tauri.conf.json`.
- [ ] `CHANGELOG.md` and release notes in Russian.
- [ ] CI green on `main`; tag `vX.Y.Z`.
- [ ] Draft release with assets; clean-VM QA.
- [ ] **User explicitly approved.**
- [ ] Publish (not draft, not prerelease).
- [ ] Verify update from previous version.
- [ ] Verify landing page.
- [ ] Announce; monitor issues.
- [ ] Bug → hotfix branch → patch release. Never rewrite tags.

## H. Security and licensing

- [ ] `cargo deny`, `cargo audit`, `npm audit`, Dependabot, CodeQL.
- [ ] FFmpeg LGPL only; no GPL x264/x265.
- [ ] License + source offer in `THIRD_PARTY_NOTICES.md`.
- [ ] Fonts OFL; model license; icon rights.
- [ ] No secrets in repo; secret scanning; 2FA; protected tags.
- [ ] Tauri CSP/allowlist; no remote code; update signature verification.
- [ ] Authenticode if available; timestamp.
- [ ] No telemetry by default; local logs.
- [ ] Project license chosen and committed.

## I. Never

- [ ] Never push to `main`.
- [ ] Never merge a PR with red CI.
- [ ] Never commit secrets, binaries, models or installers.
- [ ] Never build FFmpeg with GPL/x264/x265.
- [ ] Never publish a release without explicit user approval.
- [ ] Never ship an unsigned updater.
- [ ] Never claim "works" without clean-VM evidence.
- [ ] Never break project compatibility without a migration.
- [ ] Never delete user projects on update or uninstall.
- [ ] Never add a dependency without a license check.
- [ ] Never hide a failed test or skipped QA.
- [ ] Never start the next stage before approval.

## Definition of done for a feature

- [ ] Acceptance criteria met.
- [ ] Unit/integration tests.
- [ ] Manual QA on Windows.
- [ ] No regressions.
- [ ] Performance budget met.
- [ ] Design tokens used; five states; reduced motion.
- [ ] Russian UI strings externalized.
- [ ] Docs and changelog updated.
- [ ] PR reviewed; CI green; squash merged.
