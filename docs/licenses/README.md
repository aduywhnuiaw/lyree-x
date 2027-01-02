# Installer notices and license texts

This directory holds the human-readable license and notice files that the Tauri
installer bundles under `notices\` in the install directory
(`%LOCALAPPDATA%\Lyree X\notices\` for the per-user NSIS full installer).

Both `src-tauri/tauri.conf.json` (app-only update package) and
`src-tauri/tauri.full.conf.json` (full installer) map the files below into the
installer resources. `scripts/release-preflight.mjs` and
`scripts/check-licenses.mjs` fail if a mapped file is missing or empty.

| Installer path | Source in repository | Notes |
|---|---|---|
| `notices/README.md` | `docs/licenses/README.md` | this file |
| `notices/THIRD_PARTY_NOTICES.md` | `THIRD_PARTY_NOTICES.md` | third-party components, FFmpeg source offer, fonts, libraries |
| `notices/LICENSE.txt` | `LICENSE` | Lyree X license (AGPL-3.0-or-later) |
| `notices/FFmpeg-SOURCE-OFFER.md` | `docs/licenses/FFmpeg-SOURCE-OFFER.md` | LGPL source offer and relinking note |
| `notices/FFmpeg-LICENSE.txt` | `src-tauri/resources-full/ffmpeg/LICENSE.txt` | full installer only; LGPL text extracted from the pinned FFmpeg archive by `scripts/stage-release-resources.mjs` |
| `notices/fonts/OFL-1.1-Caveat.txt` | `docs/licenses/fonts/OFL-1.1-Caveat.txt` | bundled `@fontsource/caveat` 5.3.1 |
| `notices/fonts/OFL-1.1-IBM-Plex-Mono.txt` | `docs/licenses/fonts/OFL-1.1-IBM-Plex-Mono.txt` | bundled `@fontsource/ibm-plex-mono` 5.3.2 |
| `notices/fonts/OFL-1.1-IBM-Plex-Sans.txt` | `docs/licenses/fonts/OFL-1.1-IBM-Plex-Sans.txt` | bundled `@fontsource/ibm-plex-sans` 5.3.1 |
| `notices/fonts/OFL-1.1-Oswald.txt` | `docs/licenses/fonts/OFL-1.1-Oswald.txt` | bundled `@fontsource/oswald` 5.3.1 |
| `notices/fonts/OFL-1.1-Playfair-Display.txt` | `docs/licenses/fonts/OFL-1.1-Playfair-Display.txt` | bundled `@fontsource/playfair-display` 5.3.1 |
| `notices/fonts/OFL-1.1-Unbounded.txt` | `docs/licenses/fonts/OFL-1.1-Unbounded.txt` | bundled `@fontsource/unbounded` 5.3.1 |

## Font license texts (SIL OFL 1.1)

The six font files above were copied verbatim from the installed npm packages
`node_modules/@fontsource/<family>/LICENSE` (one per production `@fontsource`
dependency in `package.json`). Each text includes the upstream copyright line
and the full SIL Open Font License 1.1 text (26 February 2007). Do not edit
these files by hand; when a `@fontsource` dependency is added or upgraded,
refresh its `LICENSE` from `node_modules` and update the mapping in
`src-tauri/tauri.conf.json`, `src-tauri/tauri.full.conf.json`,
`scripts/release-preflight.mjs` and `scripts/check-licenses.mjs`.

## FFmpeg LGPL license text

The FFmpeg/ffprobe binaries and their LGPL license text are not kept in git.
`scripts/stage-release-resources.mjs` downloads the checksum-pinned LGPL-only
archive, extracts `LICENSE.txt` into
`src-tauri/resources-full/ffmpeg/LICENSE.txt` and the release workflow bundles
it as `notices/FFmpeg-LICENSE.txt` in the full installer only. The app-only
update package does not contain FFmpeg or the Whisper model.

## Dependency notices

`THIRD_PARTY_NOTICES.md` is the readable summary of bundled components (FFmpeg,
WebView2, Whisper/whisper.cpp, fonts, JavaScript and Rust libraries). The exact
lockfile inventories are `package-lock.json` and `Cargo.lock`; CI enforces the
license allow lists with `scripts/check-licenses.mjs`, `cargo deny` and
`cargo audit`.
