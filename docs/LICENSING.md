# Licensing policy

Status: active (stage H baseline, 2026-12-10 branch `chore/security-audit`)

Lyree X is distributed under **AGPL-3.0-or-later** (`LICENSE`,
`Cargo.toml` workspace license, `package.json` license). Any change of the
project license is a user decision and must update all three files plus
`THIRD_PARTY_NOTICES.md`.

## Rules

1. Never add a dependency without a license check.
2. Rust dependencies must pass `cargo deny check` (`deny.toml`).
3. npm production dependencies must pass `node scripts/check-licenses.mjs`
   (also run in CI and via `npm run check:licenses`).
4. No GPL-only codec or library may be linked or bundled. FFmpeg is bundled as
   a separate **LGPL** sidecar executable (no `--enable-gpl`, no x264/x265).
5. Fonts must be OFL-1.1 (or another redistributable license) and their
   license text/copyright notice must ship in the installer.
6. Binaries, models and installers are never committed to git (`models/`,
   `binaries/`, `*.exe`, `*.gguf`, ... are ignored).
7. Before every public release, regenerate the dependency inventory and attach
   or bundle the notices in the installer (`THIRD_PARTY_NOTICES.md` is a
   release artifact, see `docs/planning/RELEASE.md`).

## Rust policy (`deny.toml`)

`cargo deny check` runs four checks:

- **advisories** — RustSec advisory database; vulnerabilities are denied,
  yanked crates are warned. Advisory ignores require a documented reason.
- **licenses** — allow list:
  `MIT`, `Apache-2.0`, `Apache-2.0 WITH LLVM-exception`, `BSD-2-Clause`,
  `BSD-3-Clause`, `ISC`, `0BSD`, `Zlib`, `BSL-1.0`, `MPL-2.0`, `Unicode-3.0`,
  `Unlicense`, `CC0-1.0`, `CDLA-Permissive-2.0`, `AGPL-3.0-or-later`,
  `AGPL-3.0-only`.
  - `MPL-2.0` is a weak copyleft license (file-level); it is allowed for build
    tooling/UI crates (currently `cssparser`, `selectors`, `dtoa-short`).
  - `Unicode-3.0` covers ICU / unicode-ident data crates.
  - LGPL and GPL are **not** in the allow list. A new LGPL/GPL Rust crate
    requires a user decision and an explicit, commented exception.
- **bans** — wildcard requirements are denied for external crates; internal
  workspace path dependencies are allowed (`allow-wildcard-paths = true` with
  `publish = false` on every workspace crate). Duplicate versions are warnings.
- **sources** — crates.io only (`unknown-registry = "deny"`,
  `unknown-git = "deny"`, `allow-git = []`).

Run locally:

```powershell
cargo deny check
cargo audit
```

## npm policy

`scripts/check-licenses.mjs` scans production packages in `package-lock.json`
(`dev` packages are not shipped) against:

`MIT`, `MIT-0`, `Apache-2.0`, `Apache-2.0 WITH LLVM-exception`,
`BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Zlib`, `BSL-1.0`, `MPL-2.0`,
`Unlicense`, `CC0-1.0`, `OFL-1.1` (fonts), `AGPL-3.0-or-later`,
`AGPL-3.0-only`.

Current production dependencies: React/React DOM (MIT), Radix UI (MIT),
lucide-react (ISC), @tauri-apps/api and plugin-dialog (MIT/Apache-2.0),
@fontsource fonts (OFL-1.1, packaging MIT), mediabunny (MPL-2.0; WebCodecs
MP4 mux and frame-accurate media decoding for export), plus small transitive
helpers (MIT, ISC, 0BSD). `npm audit --omit=dev --audit-level=high` is part
of CI.

The same script also guards repository policy: LICENSE/package/Cargo license
consistency, `deny.toml` sections, `THIRD_PARTY_NOTICES.md` keywords, installer
notice resources (OFL-1.1 text + copyright line for every bundled
`@fontsource/*` package, `notices/README.md`, base/full mappings, and no
`models/`/`ffmpeg/`/`resources-full/` resources in the app-only config), Tauri
CSP (`csp` and `devCsp` non-empty, `freezePrototype` on, `script-src 'self'`,
no remote script origins, `object-src`/`frame-src` `none`), no `:default`
capability sets, and required `.gitignore` entries.

## GPL / LGPL edges

| Component | License | Distribution model | Status |
|---|---|---|---|
| Lyree X app + crates | AGPL-3.0-or-later | source repository | committed (`LICENSE`) |
| FFmpeg / ffprobe | LGPL (2.1/3.0, chosen at build) | separate sidecar `.exe`, not linked | evidence of LGPL-only build + license text + source offer required in installer (stage 11) |
| whisper-rs / whisper.cpp | MIT | Rust crate + native lib (stage 7) | not yet integrated |
| Whisper model weights | upstream model license | data file in `%LOCALAPPDATA%\Lyree X\models` (installer `resource_dir()/models`, also app local data/legacy/env lookup) | **confirm license notice before bundling** |
| Fonts (IBM Plex Sans/Mono, Unbounded, Oswald, Caveat, Playfair Display) | OFL-1.1 | bundled files via @fontsource | OFL-1.1 texts in `docs/licenses/fonts/`, bundled as `notices/fonts/OFL-1.1-*.txt` |
| Radix UI, React, lucide, Tauri | MIT / ISC / Apache-2.0 | bundled JS/Rust | notices generated from lockfiles |
| mediabunny (export mux/decode) | MPL-2.0 | bundled JS | allowed (file-level copyleft); notice in `THIRD_PARTY_NOTICES.md` |

FFmpeg is the only LGPL component and it is **not** a Rust dependency, so
`deny.toml` does not (and must not) need an LGPL exception for it. The FFmpeg
build recipe must keep `--disable-gpl` explicit; never enable x264/x265.

## Adding a dependency

1. Check its license in `Cargo.lock` / `package-lock.json` metadata or upstream.
2. If it is outside the allow list: stop and ask the user (license decision).
3. Run `cargo deny check`, `cargo audit`, `node scripts/check-licenses.mjs`
   and `npm audit --omit=dev --audit-level=high`.
4. Update `THIRD_PARTY_NOTICES.md` if the component is bundled or notable
   (FFmpeg, fonts, models, new UI libraries).

## Audit trail

- `docs/SECURITY_AUDIT.md` — findings, checks, gaps and decisions.
- `THIRD_PARTY_NOTICES.md` — human-readable notices and source offer.
- CI: `.github/workflows/ci.yml` (`dependency-policy`, `npm-audit`,
  `secret-scan`), `.github/workflows/codeql.yml`.
