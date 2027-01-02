# Release, installer and signing

Status: pipeline and configs implemented; signing keys, LGPL FFmpeg/Whisper
assets and clean-VM QA are release blockers tracked in Stage 11–13.
See also: `docs/UPDATE.md` (in-app updater), `docs/planning/RELEASE.md`
(approved direction), `THIRD_PARTY_NOTICES.md`.

## Release gate

```
tag vX.Y.Z (main is green, CHANGELOG has a "## [X.Y.Z]" section)
  → preflight: versions match tag, signing secrets present, config valid
  → stage FFmpeg LGPL + Whisper model resources (checksum-pinned)
  → build full installer    → LyreeX_Setup_<version>.exe   (signed)
  → build app-only package  → LyreeX_Update_<version>.exe  (signed)
  → latest.json + latest.json.sig + SHA256SUMS.txt + THIRD_PARTY_NOTICES.md
  → DRAFT GitHub Release (never published automatically)
  → clean Windows 10/11 VM QA (docs/qa/install-clean-vm.md)
  → explicit user approval
  → maintainer publishes the draft manually
  → releases/latest/download/latest.json becomes visible to installed apps
```

Draft and pre-release versions are invisible to `releases/latest`. Nothing in
the workflow publishes a release.

## Tauri NSIS configuration (`src-tauri/tauri.conf.json`)

| Setting | Value | Why |
|---|---|---|
| `bundle.targets` | `["nsis"]` | one EXE installer |
| `bundle.createUpdaterArtifacts` | `true` | Tauri emits `.sig` for the NSIS package used by the updater |
| `bundle.licenseFile` | `../LICENSE` | installer license page (AGPL-3.0-or-later) |
| `bundle.resources` | notices index, THIRD_PARTY_NOTICES, LICENSE, FFmpeg source offer, OFL font license texts | shipped inside the install directory under `notices\` (app-only and full) |
| `bundle.fileAssociations` | `.lyrx` → Lyree X | project file association + uninstall cleanup |
| `bundle.windows.webviewInstallMode` | `offlineInstaller`, silent | clean Windows 10 without WebView2, no internet needed |
| `bundle.windows.nsis.installMode` | `currentUser` | per-user install to `%LOCALAPPDATA%\Lyree X`, **no admin** |
| `bundle.windows.nsis.languages` | `["Russian", "English"]`, language selector | Russian first, English fallback |
| `bundle.windows.allowDowngrades` | `false` | updater/installer refuses silent downgrades |
| `bundle.windows.bundleVCRuntime` | `true` | bundles VC++ runtime DLLs next to the app; no separate redist install |
| `plugins.updater.endpoints` | `https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json` | only published stable releases |
| `plugins.updater.requireSignedVersion` | `true` | signature is bound to the announced version (downgrade/tamper protection) |
| `plugins.updater.windows.installMode` | `quiet` | silent NSIS update (`/S /UPDATE /R`), then automatic restart |
| `plugins.updater.pubkey` | `REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY` | placeholder in git; the real key is injected at release build time |

### Full installer vs app-only update package

- **Base config** (`src-tauri/tauri.conf.json`) builds the **app-only**
  package: app, frontend bundle (fonts from `@fontsource` are inside `dist/`),
  notices (including `notices\fonts\OFL-1.1-*.txt` and `notices\README.md`).
  No FFmpeg, no model; `scripts/release-preflight.mjs` rejects any
  `models/`/`ffmpeg/` target or `resources-full/` source in the base config.
- **Full config** (`src-tauri/tauri.full.conf.json`) is merged for the setup
  build (`--config src-tauri/tauri.full.conf.json`) and adds:
  - `ffmpeg/ffmpeg.exe`, `ffmpeg/ffprobe.exe` → `<install dir>\ffmpeg\`
    (`%LOCALAPPDATA%\Lyree X\ffmpeg\` for the per-user NSIS install),
  - `models/ggml-small.bin` → `<install dir>\models\ggml-small.bin`
    (`%LOCALAPPDATA%\Lyree X\models\ggml-small.bin`),
  - `notices/FFmpeg-LICENSE.txt`.

  The files come from `src-tauri/resources-full/` which is gitignored and
  produced by `scripts/stage-release-resources.mjs`.
- **Where the model is found at runtime:** on Windows Tauri's
  `app.path().resource_dir()` is the directory containing the executable, so
  the bundled resource `models/ggml-small.bin` resolves to
  `<resource_dir>\models\ggml-small.bin` =
  `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin`. Whisper discovery checks, in
  order: `LYREE_MODELS_DIR`, app local data
  (`%LOCALAPPDATA%\com.lyreex.app\models`), `${resource_dir}\models`, then
  `%LOCALAPPDATA%\Lyree X\models` / `%LOCALAPPDATA%\LyreeX\models` as
  installer/legacy fallbacks (plus `LYREE_WHISPER_MODEL` and UI-selected
  files). See `docs/WHISPER.md`. `src-tauri/src/lib.rs` unit tests cover this
  priority/dedupe/fallback resolution with temp dirs and sparse files.
- The app-only update package does not contain `models/` or `ffmpeg/`, not
  even in its resource map, so in-app updates never replace the Whisper model
  or FFmpeg binaries. The NSIS
  uninstaller deletes only files it installed; user projects live in
  `%LOCALAPPDATA%\com.lyreex.app\projects` and are removed only when the user
  explicitly checks "Delete app data" during interactive uninstall.
- At startup the app prepends `<exe dir>\ffmpeg` to `PATH` when the bundled
  `ffmpeg.exe` is present (`prepend_bundled_ffmpeg_to_path` in
  `src-tauri/src/lib.rs`), so the existing `Command::new("ffmpeg")` /
  `"ffprobe"` calls resolve to the bundled LGPL binaries without a
  system-wide FFmpeg install. Dev builds without the folder keep using `PATH`.

### Upgrading and uninstall behavior

- Installing a newer full installer over an existing version updates the app
  in place; `allowDowngrades: false` blocks silent downgrades.
- App-only updates install through the NSIS `/UPDATE` mode and keep
  `notices\`, `ffmpeg\` and `models\` intact.
- `.lyrx` association is registered on install and removed on uninstall.
- Projects (`%LOCALAPPDATA%\com.lyreex.app\projects`) survive uninstall unless
  "Delete app data" is selected; the model in `%LOCALAPPDATA%\Lyree X\models`
  survives app-only updates and normal uninstall.

## One-time signing setup

The updater uses Tauri's minisign keypair. **Never commit the private key.**
Generate it once on a trusted machine and store both parts in GitHub Secrets:

```powershell
npm.cmd run tauri signer generate -- -w "$HOME\.tauri\lyree-x.key"
# The command asks for a password. Keep it in a password manager.
# Public key for TAURI_UPDATER_PUBKEY (single line, base64):
Get-Content "$HOME\.tauri\lyree-x.key.pub" -Raw
```

- Private key content (`lyree-x.key`) → secret `TAURI_SIGNING_PRIVATE_KEY`.
- Password → secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Public key content (trimmed) → repository variable `TAURI_UPDATER_PUBKEY`
  (a secret with the same name also works).
- Back up the private key; losing it breaks the update chain and requires
  shipping a new key in a manual installer release.

The release workflow writes the public key into a temporary config override
(`.release/updater-override.json`) that is merged into both Tauri builds; the
repository keeps only the placeholder. The app detects a placeholder key at
runtime (`updater_info` command) and reports "Обновления не настроены в этой
сборке" instead of attempting to download anything.

### Required GitHub Secrets / Variables

| Name | Type | Purpose |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | secret | Tauri updater private key content (required for tags) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | password of that key |
| `TAURI_UPDATER_PUBKEY` | variable or secret | base64 `.key.pub` content embedded into release builds |
| `LYREE_FFMPEG_LGPL_URL` | variable | HTTPS URL of an **LGPL-only** FFmpeg zip (no `x264`/`x265`, no GPL) |
| `LYREE_FFMPEG_LGPL_SHA256` | variable | SHA-256 of that zip |
| `LYREE_WHISPER_MODEL_URL` | variable | HTTPS URL of `ggml-small.bin` (MIT) |
| `LYREE_WHISPER_MODEL_SHA256` | variable | SHA-256 of the model file |
| `WINDOWS_CERTIFICATE` | secret, optional | base64 PFX for Authenticode signing |
| `WINDOWS_CERTIFICATE_PASSWORD` | secret, optional | PFX password |

The repository keeps the security baseline intact: production CSP / `devCsp` /
`freezePrototype` are unchanged, capabilities are the 9 baseline permissions
plus `updater:allow-check` + `updater:allow-download-and-install`,
`release.yml` grants `contents: write` only to the `draft-release` job, and CI
runs `cargo deny`, `cargo audit`, `npm audit --omit=dev` and
`scripts/check-licenses.mjs` alongside the new `Release config` job. Local
license sanity: `npm.cmd run check:licenses` and `node scripts/release-preflight.mjs`.

### Installer notice assets

Both installer configs map the full notices set into `notices\`:

- `notices/README.md` ← `docs/licenses/README.md` (index of notice files and
  their sources),
- `notices/THIRD_PARTY_NOTICES.md`, `notices/LICENSE.txt`,
  `notices/FFmpeg-SOURCE-OFFER.md`,
- `notices/fonts/OFL-1.1-{Caveat,IBM-Plex-Mono,IBM-Plex-Sans,Oswald,Playfair-Display,Unbounded}.txt`
  ← verbatim `LICENSE` files from the installed `@fontsource/*` packages in
  `docs/licenses/fonts/` (each contains the upstream copyright line and the
  full SIL Open Font License 1.1 text),
- full installer only: `notices/FFmpeg-LICENSE.txt` from the staged LGPL
  FFmpeg archive.

`scripts/release-preflight.mjs` validates that every `@fontsource/*`
production dependency has an OFL mapping, each license file exists and
contains the OFL-1.1 text/copyright line, and both configs map every notice
target. `scripts/check-licenses.mjs` runs the same checks plus the app-only
"no `models/`/`ffmpeg/`/`resources-full/` resources" guard.

When `WINDOWS_CERTIFICATE` is present, the workflow imports it into the
runner's `CurrentUser\My` store and adds `certificateThumbprint`,
`digestAlgorithm: "sha256"` and `timestampUrl` to the config override so Tauri
signs the app and installers with `signtool` (timestamped). Without the
certificate the build is still signed for updates (minisign) but Windows
SmartScreen may warn about an unknown publisher.

### FFmpeg LGPL rule

Only LGPL builds are allowed: built without `--enable-gpl` and without
`--enable-nonfree`, and without GPL codecs `x264`/`x265`. H.264 encoding uses
NVENC/Media Foundation or WebCodecs. The exact archive URL and SHA-256 are
pinned in repo variables, verified by `scripts/stage-release-resources.mjs`
and recorded in `src-tauri/resources-full/.staged.json`. The LGPL license text
found in the archive is bundled as `notices/FFmpeg-LICENSE.txt`; the source
offer is `docs/licenses/FFmpeg-SOURCE-OFFER.md` (bundled as
`notices/FFmpeg-SOURCE-OFFER.md`). If the archive has no license file, the
staging script fails with a clear message; pass the text explicitly with
`LYREE_FFMPEG_LICENSE_FILE` in local builds.

## Step-by-step release

1. Ensure `main` is green and update `CHANGELOG.md` with a `## [X.Y.Z]`
   section (Russian release notes). The manifest script refuses to build
   `latest.json` without it.
2. Bump the version in **all three** places (kept in sync by
   `scripts/release-preflight.mjs`):
   - `package.json`
   - `Cargo.toml` → `[workspace.package] version`
   - `src-tauri/tauri.conf.json` → `version`
3. Run local checks:
   ```powershell
   node scripts/release-preflight.mjs --tag vX.Y.Z
   npm.cmd run typecheck; npm.cmd run test; npm.cmd run build
   cargo fmt --all --check; cargo clippy --workspace --all-targets -- -D warnings; cargo test --workspace
   ```
4. Merge the version bump to `main`, then tag and push the tag:
   ```powershell
   git tag -a vX.Y.Z -m "Lyree X vX.Y.Z"
   git push origin vX.Y.Z
   ```
   (Tags are never rewritten. `release.yml` triggers on `v*`.)
5. The workflow builds the full installer and the app-only package, signs
   both, writes `latest.json`, signs `latest.json` into `latest.json.sig`,
   writes `SHA256SUMS.txt`, and creates a **draft** GitHub Release.
6. Run clean-VM QA from the draft assets (`docs/qa/install-clean-vm.md`).
7. Get explicit user approval, then publish the draft manually (GitHub UI or
   `gh release edit vX.Y.Z --draft=false`). Do not mark it as a pre-release.
8. Verify `https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json`
   returns the new manifest, and update an installed previous version in-app.

## Release assets

| Asset | Source | Purpose |
|---|---|---|
| `LyreeX_Setup_<version>.exe` | full build (`tauri.full.conf.json`) | installer for new users: app, WebView2 offline, FFmpeg LGPL, Whisper model, fonts + `notices\fonts\OFL-1.1-*.txt`, notices |
| `LyreeX_Setup_<version>.exe.sig` | Tauri bundler | updater signature of the full installer (kept for completeness) |
| `LyreeX_Update_<version>.exe` | base build | app-only package; the URL `latest.json` points to |
| `LyreeX_Update_<version>.exe.sig` | Tauri bundler | base64 minisign signature embedded into `latest.json` |
| `latest.json` | `scripts/build-release-manifest.mjs` | Tauri static updater manifest (`windows-x86_64`, size, sha256) |
| `latest.json.sig` | `tauri signer sign artifacts/latest.json` | detached minisign signature of the manifest |
| `SHA256SUMS.txt` | `scripts/build-release-manifest.mjs` | SHA-256 for every asset |
| `THIRD_PARTY_NOTICES.md` | repo | licenses and source offer |

`latest.json` uses the fallback platform key `windows-x86_64` (the updater
tries `windows-x86_64-nsis` and then `windows-x86_64`). Extra `size` and
`sha256` fields are ignored by the Rust updater and read by the UI to show the
download size before the user accepts.

## Local dry runs

```powershell
# Config + version sanity (also run in CI)
node scripts/release-preflight.mjs
node scripts/release-preflight.mjs --tag v0.0.1

# Stage resources from local files (no downloads)
node scripts/stage-release-resources.mjs --ffmpeg-dir D:\ffmpeg-lgpl --model-path D:\models\ggml-small.bin

# Signed builds locally (PowerShell)
$env:TAURI_UPDATER_PUBKEY = (Get-Content "$HOME\.tauri\lyree-x.key.pub" -Raw).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$HOME\.tauri\lyree-x.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<password>"
node scripts/release-preflight.mjs --tag v0.0.1 --check-signing --write-override .release/updater-override.json
npm.cmd run tauri build -- --config src-tauri/tauri.full.conf.json --config .release/updater-override.json
npm.cmd run tauri build -- --config .release/updater-override.json
```

Without signing secrets, local bundle builds need
`--config '{"bundle":{"createUpdaterArtifacts":false}}'`; never ship such a
build.

## Manifest signature and verification layers

1. `releases/latest` only resolves to the newest **published, non-prerelease**
   release — the draft gate.
2. `latest.json` is fetched over HTTPS from GitHub Releases.
3. The updater verifies the app-only package against the embedded minisign
   public key (`tauri-plugin-updater`), and `requireSignedVersion: true`
   rejects a manifest that pairs a version with a signature for another
   version.
4. `latest.json.sig` is a detached minisign signature of `latest.json` made
   with the same key (`tauri signer sign`), in the same base64 `.sig` format
   as updater artifacts; decode it from base64 to verify with `minisign`.
5. Authenticode (optional, when a certificate is configured) covers SmartScreen
   and the installer/executable itself.

## Rollback

See `docs/UPDATE.md` → "Rollback". Short version: keep old releases on the
Releases page, never delete them; for a bad release publish a patch release
immediately; a user can manually reinstall the previous installer from
Releases (interactive downgrade requires uninstalling the newer version first
because silent downgrades are blocked). Projects and the model are not touched
by reinstall.

## Rotating keys

If the private key is lost or compromised, generate a new keypair, update the
public key variable and secret, and publish a release built with the new key.
Existing installed apps still carry the old public key and cannot verify
updates signed with the new key — they need one manual installer install to
move to the new key. Document this in the release notes.
