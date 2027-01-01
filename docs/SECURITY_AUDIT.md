# Security, licensing and CI baseline audit

Date: 2027-01-02
Branch: `chore/security-audit` (based on `c88311d`)
Scope: AGENTS.md stage H baseline — dependency/license policy, CI security jobs,
Tauri CSP/capabilities, secrets/hardcoded-path scan, notices and docs.
Out of scope: feature code, installer/updater implementation (stages 11–12),
releasing or pushing branches.

## Summary of changes

- Added `deny.toml` for `cargo-deny`:
  - license allow list: MIT, Apache-2.0 (+ LLVM exception), BSD-2/3-Clause, ISC,
    0BSD, Zlib, BSL-1.0, MPL-2.0, Unicode-3.0, Unlicense, CC0-1.0,
    CDLA-Permissive-2.0, AGPL-3.0-or-later/only (covers current deps and future
    permissive/weak-copyleft/AGPL deps; LGPL/GPL crates are deliberately not
    allowed);
  - RustSec advisories, bans (wildcards denied for external crates, duplicate
    versions warned), sources restricted to crates.io (`unknown-registry` and
    `unknown-git` denied).
- `Cargo.toml` / crate manifests: added `publish = false` to the workspace and
  all 5 crates (needed for `allow-wildcard-paths` on internal path deps);
  pinned Tauri direct dependencies to minor versions present in `Cargo.lock`
  (`tauri = "2.13"`, `tauri-plugin-dialog = "2.9"`, `tauri-build = "2.8"`).
  No lockfile or runtime behavior change.
- CI (`.github/workflows/ci.yml`):
  - added `dependency-policy` job: `cargo deny check`, `cargo audit`,
    `node scripts/check-licenses.mjs`;
  - added `npm-audit` job: `npm audit --omit=dev --audit-level=high`
    (blocking threshold: high/critical in production deps; low/moderate are
    reported but non-blocking and triaged with weekly Dependabot PRs);
  - added `secret-scan` job: `gitleaks/gitleaks-action@v3` with full history
    (`fetch-depth: 0`);
  - workflow-level `permissions: contents: read`, `persist-credentials: false`
    on checkouts, and updated actions to Node 24-compatible majors
    (`actions/checkout@v7`, `actions/setup-node@v7`,
    `actions/upload-artifact@v7`, `actions/download-artifact@v8`,
    `gitleaks/gitleaks-action@v3`, `github/codeql-action@v4`).
- Added `.github/workflows/codeql.yml`: CodeQL for `javascript-typescript`
  (ubuntu) and `rust` (windows), both `build-mode: none`; the Rust leg builds
  the frontend first so Tauri's `generate_context!` macro sees `../dist`.
- `.github/workflows/release.yml`: dropped workflow-wide `contents: write`;
  only the `draft-release` job gets `contents: write`; updated action majors.
- Tauri security (`src-tauri/tauri.conf.json`):
  - replaced `"csp": null` with a strict production CSP:
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
    img-src 'self' asset: http://asset.localhost data: blob:;
    media-src 'self' asset: http://asset.localhost data: blob:;
    font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost;
    worker-src 'self' blob:; object-src 'none'; frame-src 'none';
    base-uri 'self'; form-action 'none'`.
    `'unsafe-inline'` for styles is required by React/Radix inline `style`
    props; `asset:` + `http://asset.localhost` covers Tauri's asset protocol
    on macOS/Linux and Windows; `ipc:`/`http://ipc.localhost` covers Tauri IPC.
  - added a separate `devCsp` allowing the Vite dev server
    (`http://localhost:1420`) and HMR WebSocket (`ws://localhost:1420`,
    `ws://localhost:1421`) plus dev-only inline scripts; production CSP has no
    remote origins and no `'unsafe-eval'`.
  - enabled `freezePrototype: true`.
- Capabilities (`src-tauri/capabilities/default.json`): replaced broad
  `core:default` + `dialog:default` with the minimum permissions actually used
  by the frontend: `core:event:allow-listen`, `core:event:allow-unlisten`,
  `core:window:allow-minimize`, `core:window:allow-toggle-maximize`,
  `core:window:allow-close`, `core:window:allow-destroy`,
  `core:window:allow-start-dragging`, `dialog:allow-open`, `dialog:allow-save`.
- Added `scripts/check-licenses.mjs` (`npm run check:licenses`): dependency-free
  policy test for project license consistency, `deny.toml` essentials, npm
  production dependency licenses, notices keywords, Tauri CSP/capabilities and
  `.gitignore` hygiene.
- Docs: expanded `THIRD_PARTY_NOTICES.md` (FFmpeg LGPL boundary + source offer,
  WebView2, Whisper/model open item, OFL fonts, Rust/npm inventory notes),
  expanded `SECURITY.md` (private reporting, scope, posture, secrets/keys,
  manual GitHub settings), added `docs/LICENSING.md`, this audit, and a
  changelog entry. Added `.gitignore` entries for models, native libs and
  signing keystores.
- Removed personal absolute paths (`C:/Users/Kirill/...`) from
  `scripts/qa-blade-freeze.mjs`, `scripts/qa-blade-visual.mjs`,
  `scripts/test-file-menu.mjs` (now `os.tmpdir()` + `path.join`).

## Findings

| # | Severity | Finding | Resolution / recommendation | Status |
|---|---|---|---|---|
| 1 | High | `app.security.csp` was `null`: production webview had no CSP, so any XSS could call Tauri IPC and asset protocol with full app privileges. | Applied strict production CSP + separate dev CSP + `freezePrototype: true`. Verified config by `cargo check -p lyree-x` and policy script. Runtime smoke test in WebView2 still recommended (CSP is runtime-enforced). | Fixed (runtime QA pending) |
| 2 | Medium | Tauri capabilities used broad `core:default` and `dialog:default` sets (extra window/menu/tray/image/webview/dialog permissions). | Reduced to the 9 explicit permissions needed (event listen/unlisten, window chrome calls, dialog open/save). Verified by `cargo check -p lyree-x` (Tauri validates capabilities at compile time). | Fixed |
| 3 | Medium | No dependency/license policy automation: no `deny.toml`, no cargo-deny/cargo-audit/npm audit/CodeQL/gitleaks in CI (AGENTS stage H). | Added `deny.toml`, CI jobs (`dependency-policy`, `npm-audit`, `secret-scan`), `codeql.yml`, policy script, `docs/LICENSING.md`. | Fixed |
| 4 | Medium | Release workflow had `contents: write` for all jobs (including the build job consuming project dependencies). | Workflow default `contents: read`; only `draft-release` has `contents: write`. | Fixed |
| 5 | Medium (gap) | Release pipeline is unsigned: `release.yml` builds an NSIS installer and draft release only; no Tauri updater keypair, `latest.json`, signatures, checksums or `latest.json.sig`; no Authenticode signing. | Planned for stage 12 per `docs/planning/RELEASE.md`. Must not publish a public release before signing/update verification. Authenticode certificate availability is a user decision. | Open (stage 11/12) |
| 6 | Medium (gap) | `THIRD_PARTY_NOTICES.md` was a placeholder ("release blocker") with no FFmpeg source-offer wording, no exact licenses, no installer bundling procedure. | Rewritten with FFmpeg LGPL-only/source-offer wording, OFL fonts, WebView2, Rust/npm notes; `docs/LICENSING.md` defines policy. Still requires final installer bundle of license texts + exact FFmpeg build info at stage 11. | Improved; final bundling open |
| 7 | Medium (gap) | Whisper model license not confirmed; model weights will be bundled in stage 7/11. | Documented as open item in notices/licensing; confirm upstream model license before bundling. | Open (user decision) |
| 8 | Low–Medium | Rust command surface accepts arbitrary paths from the webview: `save_project_to(path)` and `load_project_from(path)` write/read any path; `allow_media_state` adds every path in a loaded project JSON to the asset protocol scope; `generate_test_clip` runs `ffmpeg` resolved via `PATH`. Mitigated by CSP/capabilities but not restricted by ACL. | Recommended future hardening: validate `.lyrx` extension + canonicalize + restrict to dialog-selected paths; allow only existing media-extension files into asset scope; resolve bundled FFmpeg sidecar by absolute app path in stage 11. Left unchanged to avoid changing behavior in this baseline. | Recommendation |
| 9 | Low | Asset protocol scope covers all of `$APPCACHE/**` and `$APPLOCALDATA/**` plus imported media. | Acceptable for local autosave/cache; consider narrowing to `media/**`, `analysis/**`, `projects/**` later. | Recommendation |
| 10 | Low | `vite.config.ts` sets `sourcemap: true` for production builds, so `.map` files with original sources are emitted into `dist/` (embedded in app). | Low risk for an AGPL open-source app; consider `sourcemap: false` (or hidden) for release builds. | Recommendation |
| 11 | Low | CI actions are referenced by major tags (e.g. `@v7`), not immutable commit SHAs. | Dependabot covers `github-actions`; consider SHA pinning with Dependabot updates for stronger supply-chain protection. | Recommendation |
| 12 | Low | `cargo audit` warnings: `chrono 0.4.45` unmaintained (RUSTSEC-2026-0543) and `field-offset 0.3.6` yanked. | No vulnerabilities. `chrono` is in `Cargo.lock` but not reachable in the Windows dependency graph (`cargo tree -i chrono` prints nothing); `field-offset` is transitive via Linux GTK (`gtk`) only and not built on Windows. Monitor upstream Tauri/Dependabot updates; documented at current baseline, no ignore entries added. | Accepted / watch |
| 13 | Low | 11 duplicate crate versions in the Rust graph (e.g. `base64`, `syn`, `windows-sys`, `thiserror`, `hashbrown`). | Common for Tauri 2 transitive graph; `multiple-versions = "warn"` keeps CI green while surfacing changes; no runtime risk identified. | Accepted |
| 14 | Low | `r-efi` declares an LGPL-2.1-or-later option in its multi-license expression (dual/triple licensed MIT/Apache/LGPL); MIT is selected for the allow list. | No LGPL-only Rust crate is present. `cargo deny` passes; LGPL/GPL remain excluded from the allow list except this OR-choice. | Accepted |
| 15 | Low | Hardcoded personal Windows paths in 3 QA scripts (`C:/Users/Kirill/...`). | Replaced with `os.tmpdir()`/`path.join()`. A planning reference path remains in `AGENTS.md` (documentation only, no secret). | Fixed |
| 16 | Info | Secret scan of git history (21 commits) and tracked files found no leaks. No real secrets/keys in repo. | Nothing to rotate. If any secret is ever committed, rotate first, then clean history. | Verified clean |
| 17 | Info | `.gitignore` missed model formats, native libraries and signing keystores. | Added `*.gguf`, `*.onnx`, `*.safetensors`, `ggml-*.bin`, `*.dll`, `*.so`, `*.dylib`, `*.p12`, `*.jks`, `*.keystore`. | Fixed |
| 18 | Info | `docs/planning/RELEASE.md` lists "License: AGPL-3.0 vs MIT/Apache-2.0" as an open item, while `LICENSE`, `Cargo.toml` and `package.json` are AGPL-3.0-or-later. | User to confirm AGPL-3.0-or-later as final project license and update planning docs if so. | User decision |
| 19 | Info | CI changes could not be executed on GitHub from this branch (no push allowed). | Run CI after pushing/PR; actionlint passed locally. | Verification pending |

## Checks run

Environment: Windows, PowerShell, Rust 1.101.0 (`D:\.cargo\bin`), Node 26.15.1,
npm 11.21.3; worktree `D:\.worspase_opencode\_lyree_wt\security`.

| Command | Result |
|---|---|
| `npm.cmd ci` | 118 packages installed (npm 11 notes esbuild postinstall is not covered by allowScripts; not blocking) |
| `npm.cmd run lint` | passed (`tsc --noEmit`) |
| `npm.cmd run typecheck` | passed (`tsc --noEmit`) |
| `npm.cmd run test` | passed — 2 files, 16 tests |
| `npm.cmd run build` | passed — Vite build to `dist/` |
| `node scripts/check-licenses.mjs` | passed — 40 checks (36 npm production packages) |
| `cargo deny check` (cargo-deny 0.22.3) | passed — `advisories ok, bans ok, licenses ok, sources ok` (warnings: 11 duplicate-version, 1 yanked crate) |
| `cargo audit` (cargo-audit 0.23.0) | passed — 0 vulnerabilities; 2 warnings (`chrono` unmaintained, `field-offset` yanked) |
| `npm audit --omit=dev --audit-level=high` | passed — 0 vulnerabilities |
| `npm audit --audit-level=high` (full, incl. dev) | passed — 0 vulnerabilities |
| `gitleaks git . --redact` (gitleaks 8.30.1) | passed — 21 commits scanned, no leaks found |
| `actionlint` (1.7.12) on `ci.yml`, `release.yml`, `codeql.yml` | passed — no issues |
| `scripts\cargo-env.cmd fmt --all --check` | passed |
| `scripts\cargo-env.cmd clippy --workspace --all-targets -- -D warnings` | passed |
| `scripts\cargo-env.cmd test --workspace` | passed — 30 tests (16 audio + 7 core + 5 media + 2 whisper), 0 failed |
| `scripts\cargo-env.cmd check -p lyree-x --locked` | passed (validates `tauri.conf.json` + capabilities; also passed with `dist/` temporarily removed) |

Gitleaks, cargo-deny, cargo-audit and actionlint were run from locally
downloaded prebuilt releases matching the versions pinned in CI; no binaries
were added to the repository.

## Known gaps / follow-ups

- Manual WebView2 smoke test of the new CSP in both `tauri dev` (Vite HMR) and
  a production build: media thumbnails/filmstrip (`asset:`/`http://asset.localhost`),
  `<audio>` playback, dialogs, window controls, drag region. Automated checks
  validate config/schema and build only.
- Upscaled/CI verification: a PR push is needed to confirm `codeql.yml`,
  `dependency-policy`, `npm-audit`, `secret-scan` and updated action majors
  (v7/v8/v4) run green on GitHub-hosted runners.
- Repo settings (manual): enable GitHub secret scanning + push protection,
  2FA, protected `v*` tags, branch protection on `main`; either use the added
  CodeQL advanced workflow or GitHub default setup, not both.
- Signing: generate Tauri updater keypair in stage 12 (`TAURI_SIGNING_PRIVATE_KEY`
  + password in GitHub Secrets, public key in `tauri.conf.json`), add
  `latest.json`/signatures/checksums to the draft release, and decide on
  Authenticode certificate availability.
- Release artifacts: bundle `LICENSE`, FFmpeg LGPL text/source offer, OFL font
  licenses and generated dependency notices in the installer (stage 11).
- Confirm Whisper model license before bundling.
- Consider `sourcemap: false`, narrower asset-protocol scope, command path
  validation and SHA-pinned actions as later hardening.

## Decisions needed from user

1. Confirm the project license is **AGPL-3.0-or-later** (already in `LICENSE`,
   `Cargo.toml`, `package.json`) and update planning docs that still list an
   open MIT/Apache question.
2. Authenticode certificate: is a certificate available (PFX + password to
   GitHub Secrets), or should releases remain unsigned with documented
   SmartScreen expectations?
3. Stage 12 updater signing keypair: approve generating it and storing the
   private key/password in GitHub Secrets.
4. Whisper model choice and license confirmation.
5. GitHub repository settings: 2FA, secret scanning + push protection,
   protected tags, branch protection, and gitleaks license only if the repo
   moves to an organization account.
6. Rotation: no secrets were found in tracked files or history, so no rotation
   is required from this audit; rotate immediately if any real key was ever
   stored outside the scanned repository.

## Stages 11–12 updater integration follow-up (2027-01-02)

The packaging/updater branch (`chore/release-packaging`) was rebased onto this
audit (`3d9c4d3`). The security baseline is preserved and extended as follows:

- **CSP unchanged.** `app.security.csp`, `devCsp` and `freezePrototype` are
  identical to the audit values. The updater performs HTTP requests from Rust
  (`tauri-plugin-updater`), not from the webview, and the frontend talks to the
  plugin over Tauri IPC only, which the existing `connect-src 'self' ipc:
  http://ipc.localhost` already allows. No `connect-src` relaxation was needed.
- **Capabilities stay least-privilege.** The 9 explicit permissions above are
  kept and only two updater permissions are added:
  `updater:allow-check` and `updater:allow-download-and-install`. No `:default`
  permission set is used (`scripts/check-licenses.mjs` enforces this).
- **Dependencies.** Added `tauri-plugin-updater = "2.14"` (Rust) and
  `@tauri-apps/plugin-updater ^2.14.1` (npm), both MIT OR Apache-2.0, with
  pinned `Cargo.lock` / `package-lock.json`. A metadata audit of every external
  crate in the resolved graph (472 packages) found 0 missing licenses and 0
  expressions outside the `deny.toml` allow list; transitive updater crates
  (reqwest, rustls/ring, zip, tar, minisign-verify, time, semver, ...) are
  permissively licensed. `cargo deny` / `cargo audit` were not installed on the
  integration machine; CI job `dependency-policy` runs them on the PR.
  `node scripts/check-licenses.mjs` passes 40/40 checks.
- **Updater trust model.** Updates are signed with a Tauri minisign keypair;
  only the base64 public key is injected at release build time from
  `TAURI_UPDATER_PUBKEY` (the repository keeps a placeholder that is detected
  at runtime). `requireSignedVersion: true` binds the package signature to the
  announced version. The private key and password live only in GitHub Secrets;
  `*.key`, `*.pem`, `*.pfx`, `*.sig`, `artifacts/` and `.release/` are ignored.
  Only published stable releases are reachable (`releases/latest`); the
  workflow creates draft releases only.
- **Workflows.** `ci.yml` keeps all baseline jobs and adds a `packaging`
  ("Release config") job using `actions/checkout@v7` with
  `persist-credentials: false` and `actions/setup-node@v7`. `release.yml` uses
  workflow-level and build-job `permissions: contents: read`; only the
  `draft-release` job has `contents: write`; actions are updated to
  `checkout@v7`, `setup-node@v7`, `upload-artifact@v7`, `download-artifact@v8`.
- **Runtime smoke under the strict CSP.** A debug bundle built after the
  rebase (`tauri build --debug --no-bundle`, embedded frontend) launches on
  WebView2: the UI renders (React + Radix inline styles work under
  `style-src 'unsafe-inline'`; no eval/remote scripts needed), the
  `updater_info` invoke returns `{configured:false, currentVersion:"0.0.1"}`,
  and Settings shows `v0.0.1` + the unconfigured notice with no console
  errors. Full manual CSP QA of media/audio/dialogs remains a QA item.
- **Remaining gaps** from the list above that this branch closes partially:
  signing keypair/secrets, `latest.json`/signatures/checksums in the draft
  release and installer notices/FFmpeg license/source offer are now wired in
  config and workflow, but still require real secrets/assets and clean-VM QA
  before publishing. OFL font license texts in the installer and the Whisper
  model license confirmation remain open.

### Stage 5–10 + final integration (rebased onto `origin/main` `6ae4710`)

The packaging branch was rebased onto main (`6ae4710`: lyric timing, text
studio, `lyree-whisper`/Whisper, Pulse, manual editing depth,
export/mediabunny, audio improvements `#30`, and UI/a11y polish `#31` —
`ContextPanels` rail switching, keyboard navigation, focus rings, Escape
handling, Russian labels and the shared `useDialogReturnFocus` helper). The
security baseline is kept on top of all new features:

- **Settings rail + dialog focus (polish #31):** the Settings rail section now
  renders the real updater `SettingsPanel` inside the polish context-panel
  switch (active highlight, `aria-current="page"` and update dot preserved);
  `UpdateDialog` uses `useDialogReturnFocus(open, '[data-nav="settings"]')` so
  focus returns to the opener or the Settings rail button, and Escape/outside
  click remain blocked while a download/install is running. Polish CSS focus
  rings apply to the update/settings controls (`update-*`/`settings-*` block
  appended after polish rules).

- **CSP / freezePrototype unchanged** from the audit values. Export uses
  WebCodecs/mediabunny in the webview with a `blob:` worker (already allowed
  by `worker-src 'self' blob:`), inline styles (`style-src 'self'
  'unsafe-inline'`), the asset protocol and IPC — no CSP relaxation was added.
- **Capabilities**: main's minimal explicit permission list plus only
  `updater:allow-check` + `updater:allow-download-and-install`. Stage 10 export
  needs no extra ACL permissions (commands are Rust-side; save dialogs use
  `dialog:allow-save`; progress uses the existing event-listen permissions).
- **Dependencies**: `Cargo.lock` regenerated with `cargo metadata` (491
  packages, 486 external); metadata license audit shows 0 missing licenses and
  0 expressions outside `deny.toml`'s allow list (includes `whisper-rs` /
  `whisper-rs-sys` Unlicense and the updater's reqwest/rustls/zip/tar crates).
  `npm install` regenerated `package-lock.json` (mediabunny MPL-2.0,
  `@fontsource/*` OFL-1.1 assets, `@tauri-apps/plugin-updater` MIT/Apache-2.0);
  `node scripts/check-licenses.mjs` passes 40/40 checks.
- **Workflows**: `ci.yml` keeps all baseline jobs (plus the `packaging`
  "Release config" job); `#29` CodeQL workflow is untouched; `release.yml`
  remains least-privilege (workflow `contents: read`, `contents: write` only on
  `draft-release`) and draft-only.
- **Update deferral wired into export**: `ExportQueue.runJob` and
  `ExportDialog.exportTextOverlay` hold `beginRenderActivity("export")` for the
  duration of the job and release it in `finally`; `queue.test.ts` covers
  success, failure and cancellation.
- **Runtime smoke**: debug bundle built from the final combined branch
  (`6ae4710` + packaging/updater, `tauri build --debug --no-bundle`, embedded
  frontend) launches on WebView2 under the strict production CSP;
  `updater_info` returns `{configured:false, currentVersion:"0.0.1"}`, the
  Settings rail button is active with `aria-current="page"` and shows the real
  `SettingsPanel` (unconfigured notice), and the polished Stage 5–10 shell
  renders with no console errors. Test suites: 336 frontend tests (27 files),
  88 Rust tests.
- **Not re-verified**: real `cargo deny` / `cargo audit` on the combined graph
  (binaries unavailable locally; CI `dependency-policy` runs them), GitHub
  Actions runs, full NSIS builds/signing and clean-VM QA.
