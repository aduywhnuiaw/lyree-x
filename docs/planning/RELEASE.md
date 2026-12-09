# Lyree X — branches, releases, installer and updates

Status: approved direction
Last updated: 2026-12-10

## Repository

- Public GitHub repository: `lyree-x` (owner to confirm).
- Public source, public GitHub Releases, optional GitHub Pages landing page.
- Branch protection on `main`.
- No secrets, binaries, models or installers in git.

## Branch model

Trunk-based development with short-lived feature branches.

```
main (protected, always releasable)
 ├─ feat/<area>-<short>
 ├─ fix/<area>-<short>
 ├─ perf/<area>-<short>
 ├─ refactor/<area>-<short>
 ├─ design/<area>-<short>
 ├─ docs/<area>-<short>
 ├─ test/<area>-<short>
 └─ chore/<area>-<short>
```

Rules:

- Branch from up-to-date `main`.
- Rebase/merge `main` daily; keep branches short-lived.
- One feature or fix per PR; target under 400 changed lines.
- Squash merge; linear history; delete the branch.
- No direct pushes to `main`.
- No force pushes to shared branches.
- Risky features behind a feature flag.

`main` protection:

- Require a pull request before merging.
- Require status checks.
- Require conversation resolution.
- Require linear history.
- Do not allow force pushes or deletion.
- While solo: zero required approvals, but PR + green CI are mandatory.
- When a second developer appears: one required approval.

## Commits and versioning

Conventional Commits:

```
feat(media): add folder import
fix(timeline): keep snap when Alt is released
perf(export): use NVENC for 1080p
design(text): add karaoke preset
docs(release): describe update gate
```

- SemVer: `MAJOR.MINOR.PATCH`.
- `release-please` or an equivalent changelog generator.
- Version updated in `package.json`, `Cargo.toml`, `tauri.conf.json`.
- Tags: annotated `vX.Y.Z`; never rewrite tags.

## CI

On every PR:

- `cargo fmt --check`
- `cargo clippy -- -D warnings`
- `cargo test`
- `npm.cmd run lint`
- `npm.cmd run typecheck`
- `npm.cmd run test`
- `npm.cmd run build`
- `cargo deny` / license check
- secret scanning, Dependabot

Nightly or label-triggered:

- Tauri build
- Playwright E2E against WebView2: import, generate, export smoke test
- Installer build

On tag `v*`:

- Build full installer and update package.
- Sign updater package and `latest.json`.
- Authenticode sign if certificate is configured.
- Generate `SHA256SUMS.txt`.
- Create a **draft** GitHub Release.
- Attach assets. Do not publish automatically.

## Release gate

```
tag vX.Y.Z
  → CI builds assets
  → draft GitHub Release
  → QA on clean Windows 10/11 VM
  → user reviews and explicitly approves
  → user publishes the release
  → releases/latest/latest.json becomes visible
  → installed apps see the update
```

Draft and pre-release versions are invisible to `releases/latest`. This is the approval gate: nothing reaches users before publication.

## Release assets

For every release:

| Asset | Purpose |
|---|---|
| `LyreeX_Setup_<version>.exe` | Full installer for new users; includes app, WebView2 offline, FFmpeg, model, fonts |
| `LyreeX_Update_<version>.exe` | App-only package for the in-app updater; no model |
| `latest.json` | Tauri updater manifest |
| `latest.json.sig` | Manifest/package signature |
| `SHA256SUMS.txt` | Checksums |
| `THIRD_PARTY_NOTICES.md` | Licenses |

GitHub Releases asset limit is 2 GB; the full installer must stay below it. If the model grows too large, move model distribution to R2 or split the model pack.

## Installer

- Tauri NSIS, per-user install, no admin.
- `webviewInstallMode: offlineInstaller`.
- Bundle FFmpeg/ffprobe LGPL, fonts, Whisper model.
- Model installed to `%LOCALAPPDATA%\Lyree X\models`.
- `.lyrx` file association; Start Menu shortcut; uninstaller.
- Russian and English installer languages; Russian default.
- Icons from the brand asset.
- VC++ runtime check: bundle redistributable or use static CRT if required.
- Uninstall keeps user projects; app data cleanup is explicit.

## Update system

In-app, user-consented, semi-automatic update:

1. App checks `https://github.com/<owner>/lyree-x/releases/latest/download/latest.json` on launch, every 6 hours, and via Settings.
2. Only published stable releases are visible.
3. If available: non-blocking notification with version, size, release notes; buttons `Later` / `Update`.
4. On accept: download app-only package, show progress, verify Tauri signature.
5. Run installer silently, restart app.
6. Preserve projects, settings and the Whisper model in AppData.
7. If download/verify/install fails: keep the current version working and show a clear error.

Rules:

- Never force an update.
- Never update during an active export/render; defer with a warning.
- Never ship an unsigned update.
- Never publish without explicit user approval.
- Back up the updater private key; losing it breaks the update chain.

Signing:

- Tauri updater keypair: public key in `tauri.conf.json`, private key and password in GitHub Secrets.
- Authenticode certificate optional; recommended for clean SmartScreen.
- Timestamp Authenticode signatures.
- Verify signatures before installing.

Rollback:

- Keep previous release installers on the Releases page.
- If a bad stable release ships, publish a patch release immediately.
- Do not delete old releases.
- Document manual reinstall from a previous version.

## Landing page

- GitHub Pages static page with download button linking to `/releases/latest`.
- Show version, size, date, checksum, release notes, system requirements.
- No analytics by default.
- Optional R2/CDN later if GitHub download speed is insufficient.

## Clean-VM QA matrix

Windows 11 (clean, no dev tools, offline):

- [ ] Install without admin.
- [ ] Launch, create project, import audio and video.
- [ ] Analyze, generate, edit, export.
- [ ] Save/reopen; uninstall; projects remain.
- [ ] No external downloads except update check.

Windows 10 (clean, no WebView2, offline):

- [ ] Installer installs WebView2 offline.
- [ ] App launches and completes the same flow.
- [ ] No VC++ runtime error.

Update QA:

- [ ] Install v1.
- [ ] CI builds v2 as draft; app does not see it.
- [ ] Publish v2 after approval; app sees it.
- [ ] Update in-app; no manual installer download.
- [ ] Model, projects, settings preserved.
- [ ] Bad signature rejected.
- [ ] Offline check fails gracefully.
- [ ] Failed update leaves v1 working.

## Security and licensing

- FFmpeg LGPL build with NVENC / Media Foundation; no GPL `x264` / `x265`.
- Include FFmpeg license and source offer.
- Whisper models: MIT-compatible; include notices.
- Fonts: OFL; include licenses.
- `cargo deny`, `cargo audit`, `npm audit`.
- Dependabot, CodeQL, secret scanning.
- Tauri CSP and allowlist; no remote code.
- No telemetry by default; local logs only.
- 2FA on GitHub; protect release tags and secrets.

## Useful commands

```powershell
cargo fmt --check
cargo clippy -- -D warnings
cargo test
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
npm.cmd run tauri build
git switch -c feat/<area>-<short>
git add .
git commit -m "feat(area): short description"
git push -u origin HEAD
```

## Open items

- License: AGPL-3.0 vs MIT/Apache-2.0.
- Authenticode certificate.
- Whisper model size.
- GitHub owner/repo.
- Full installer size vs 2 GB GitHub limit.
- Beta channel (later).
