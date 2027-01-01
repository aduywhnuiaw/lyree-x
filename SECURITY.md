# Security policy

## Reporting a vulnerability

If you find a security issue, **do not open a public issue with exploit
details**. Report it privately through GitHub private vulnerability reporting:

- Repository: <https://github.com/aduywhnuiaw/lyree-x>
- Advisory form: <https://github.com/aduywhnuiaw/lyree-x/security/advisories/new>

Please include the affected version/commit, Windows version, reproduction
steps, impact and any proof-of-concept files. Redact any personal paths or
tokens from logs and screenshots.

This is a small, personal-maintainer project: reports are handled on a
best-effort basis, without a bug bounty. Please allow time for a fix before
public disclosure (typically 90 days, or earlier by agreement).

## Supported versions

Lyree X is pre-1.0. Security fixes target the latest published release and
`main`. Older pre-release builds are not supported.

## Scope

Lyree X is local-first:

- No cloud accounts, no telemetry and no analytics by default.
- Media and project files stay on the user's machine; the project format is
  local JSON.
- Updates must be signed and verified before installation (updater pipeline is
  implemented in stage 12; see `docs/SECURITY_AUDIT.md` for current gaps).
- Secrets and signing keys never live in the repository.

In scope: the Tauri application, its Rust commands, the webview frontend,
project/media parsing, installer and updater pipeline, and bundled sidecars
(FFmpeg, fonts, Whisper model).

Out of scope: vulnerabilities in third-party media files themselves, issues
requiring a compromised local machine with the user's privileges, and
social-engineering attacks.

## Security posture

- **Tauri CSP**: strict production CSP in `src-tauri/tauri.conf.json`
  (`script-src 'self'`, no remote code, no `unsafe-eval`); a separate `devCsp`
  allows the Vite dev server; `freezePrototype` is enabled.
- **Capabilities**: `src-tauri/capabilities/default.json` grants only the
  minimum permissions needed by the main window (event listen/unlisten,
  window minimize/toggle-maximize/close/destroy/start-dragging, dialog
  open/save). `core:default`, `dialog:default` and filesystem plugin
  permissions are not granted.
- **Asset protocol**: only `$APPCACHE/**`, `$APPLOCALDATA/**` and explicitly
  imported media files are added to the asset scope.
- **Dependencies**: `cargo deny` (`deny.toml`: license allow list, RustSec
  advisories, bans, crates.io-only sources), `cargo audit`, `npm audit`
  (`--omit=dev --audit-level=high`), Dependabot for npm/cargo/GitHub Actions,
  CodeQL for JS/TS and Rust, gitleaks history scan in CI, plus GitHub native
  secret scanning and push protection.
- **Release security**: releases are created as drafts by CI and only become
  visible to the updater after a maintainer explicitly publishes them. Tauri
  updater signing keys are mandatory when the updater ships (stage 12); the
  private key and password live only in GitHub Secrets, the public key in
  `tauri.conf.json`. Authenticode signing is recommended when a certificate is
  available.
- **CI**: workflows use least-privilege `permissions: contents: read`, keep
  credentials out of checkouts (`persist-credentials: false`), and the release
  workflow elevates `contents: write` only in the draft-release job.

## Secrets and keys

- Never commit `.env*`, `*.pem`, `*.pfx`, `*.key`, `*.p12`, models, binaries or
  installers (see `.gitignore`).
- If a secret or signing key is exposed: rotate/revoke it immediately, then
  remove it from history and notify the maintainer.
- Repository settings that must be configured manually on GitHub:
  - 2FA on the maintainer account.
  - Secret scanning **and push protection** enabled for the repository.
  - Protected tags for `v*` (release tags are never rewritten).
  - Branch protection on `main`: PR required, status checks, linear history,
    no force push, no deletion.
  - GitHub Actions secrets: `TAURI_SIGNING_PRIVATE_KEY`,
    `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (stage 12), optional Authenticode
    PFX/password, optional `GITLEAKS_LICENSE` only if the repo moves to an
    organization account.

## Dependency and license policy

See `docs/LICENSING.md` and the automated audit summary in
`docs/SECURITY_AUDIT.md`.
