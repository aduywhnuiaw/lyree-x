# Third-party notices

Lyree X itself is licensed under **AGPL-3.0-or-later** (see `LICENSE`).

This file lists the third-party components bundled with or used by Lyree X.
The final release installer must ship the exact license texts and copyright
notices for every bundled binary, font, model and library. This document is
bundled into the installer as `notices/THIRD_PARTY_NOTICES.md` and attached to
every GitHub Release; the remaining installer text gaps (OFL font texts and the
generated dependency notices) are tracked in `docs/LICENSING.md`,
`docs/SECURITY_AUDIT.md` and `docs/RELEASE.md`.

## Bundled binaries

### FFmpeg / ffprobe — LGPL

- Lyree X bundles `ffmpeg.exe` and `ffprobe.exe` built with an **LGPL-only**
  configuration (LGPL-2.1-or-later / LGPL-3.0-or-later as declared by the
  bundled build). No GPL components are enabled: **no x264, no x265, no
  `--enable-gpl`**. Hardware encoding uses NVENC / Media Foundation; hardware
  decoding uses D3D11VA / DXVA2 / CUDA where available.
- FFmpeg is invoked as a separate sidecar executable. It is not statically or
  dynamically linked into the Lyree X binary. The full installer places the
  binaries in `%LOCALAPPDATA%\Lyree X\ffmpeg\`; app-only updates never replace
  them.
- The exact build is pinned by URL and SHA-256 in the release workflow
  (`LYREE_FFMPEG_LGPL_URL`, `LYREE_FFMPEG_LGPL_SHA256`), staged by
  `scripts/stage-release-resources.mjs` and recorded in
  `src-tauri/resources-full/.staged.json`. The LGPL license text from that
  archive is bundled as `notices/FFmpeg-LICENSE.txt`.
- **Source offer:** the Corresponding Source for the bundled FFmpeg/ffprobe
  build (exact version, configure flags and any patches) is available from the
  Lyree X source repository and build scripts at the matching release tag, or
  on written request to the maintainer, for at least three years from the
  release date of the binary. The LGPL license text and FFmpeg's
  `COPYING.LGPLv2.1` / `COPYING.LGPLv3` must be included in the installer. The
  full text of the offer and relinking notes is in
  `docs/licenses/FFmpeg-SOURCE-OFFER.md`, bundled as
  `notices/FFmpeg-SOURCE-OFFER.md`.
- FFmpeg project: <https://ffmpeg.org> — licensing: <https://ffmpeg.org/legal.html>

### Microsoft Edge WebView2 Runtime

- The installer bootstraps the Microsoft Edge WebView2 Runtime offline
  (`webviewInstallMode: offlineInstaller`). It is redistributed under the
  Microsoft Edge WebView2 Runtime license terms; the redistributable is not
  part of this repository.

### Whisper (stage 7)

- `whisper.cpp`: MIT.
- `whisper-rs 0.16` and `whisper-rs-sys 0.15` Rust bindings: Unlicense (checked
  2027-01-02; both are on the `deny.toml` allow list). `bindgen` and the
  `cmake` build crate are build-time only and permissively licensed.
- Whisper model weights are **not** bundled in this repository. At runtime the
  app looks for `ggml-*.bin` under the Tauri app local data directory
  (`%LOCALAPPDATA%\<app identifier>\models`), the Tauri resource directory
  (`resource_dir()/models` — the executable/install folder on Windows),
  `%LOCALAPPDATA%\Lyree X\models` / `LyreeX\models` legacy fallbacks,
  `LYREE_MODELS_DIR`, `LYREE_WHISPER_MODEL`, or a file picked in the UI.
  Bundled model weights (Stage 11 installer): distributed under the upstream
  model license. **Open item:** confirm the exact model license and include its
  notice before bundling. Model files are never committed to git.
- The full installer places `models/ggml-small.bin` at
  `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin`
  (`src-tauri/tauri.full.conf.json`), discovered via
  `resource_dir()/models` and the `%LOCALAPPDATA%\Lyree X\models` fallback;
  app-only update packages exclude `models/` so in-app updates never replace
  or delete the model.

## Fonts — SIL Open Font License 1.1

Bundled via `@fontsource` npm packages (packaging MIT). Copyright lines below
are taken verbatim from the installed packages' `LICENSE` files:

- **IBM Plex Sans** — SIL OFL 1.1, Copyright 2019 IBM Corp. All rights
  reserved. (`@fontsource/ibm-plex-sans` 5.3.1)
- **IBM Plex Mono** — SIL OFL 1.1, Copyright 2017 IBM Corp. All rights
  reserved. (`@fontsource/ibm-plex-mono` 5.3.2)
- **Unbounded** — SIL OFL 1.1, Copyright 2022 The Unbounded Project Authors
  (<https://github.com/googlefonts/unbounded>). (`@fontsource/unbounded` 5.3.1)
- **Content starter set (Stage 6 lyric presets)** — SIL OFL 1.1:
  - **Oswald** — Copyright 2016 The Oswald Project Authors
    (<https://github.com/googlefonts/OswaldFont>). (`@fontsource/oswald` 5.3.1)
  - **Caveat** — Copyright 2014 The Caveat Project Authors
    (<https://github.com/googlefonts/caveat>). (`@fontsource/caveat` 5.3.1)
  - **Playfair Display** — Copyright 2017 The Playfair Display Project Authors
    (<https://github.com/clauseggers/Playfair-Display>), with Reserved Font
    Name "Playfair Display". (`@fontsource/playfair-display` 5.3.1)
- **Custom user-imported fonts** are stored locally in the app data folder and
  are not redistributed with Lyree X; they remain under the license supplied by
  the user. The font import dialog reminds the user to import only fonts whose
  license permits embedding.

OFL-1.1 permits bundling and redistribution; the copyright notice and OFL
license text must accompany the font files in the installer. Do not sell the
fonts by themselves. Font files are compiled into the frontend bundle by Vite,
so they ship inside the app in both the full installer and the app-only update
package. The full OFL-1.1 texts (one per family, copied from the package
`LICENSE` files into `docs/licenses/fonts/`) are bundled in both installers
under `notices\fonts\OFL-1.1-<Family>.txt`; `notices\README.md` indexes them.

## JavaScript / UI libraries

- **React 19**, **React DOM** — MIT.
- **Radix UI** (`@radix-ui/react-dialog` and transitive primitives) — MIT.
- **lucide-react** icons — ISC.
- **@tauri-apps/api**, **@tauri-apps/plugin-dialog**, **@tauri-apps/plugin-updater** (2.14.x), **@tauri-apps/cli** — MIT / Apache-2.0.
- **mediabunny** (`1.66.8`) — **MPL-2.0** (file-level weak copyleft; used for WebCodecs MP4 muxing and frame-accurate media decoding in the export path). Source: <https://github.com/Vanilagy/mediabunny>.
- **@fontsource/*** — MIT packaging (fonts under OFL-1.1 above).
- Full list pinned in `package-lock.json`; production dependency licenses are
  checked by `scripts/check-licenses.mjs` (see `docs/LICENSING.md`).

## Rust crates

- **Tauri 2** (`tauri`, `tauri-build`, `wry`, `tao`, `tauri-plugin-dialog`, ...) — MIT / Apache-2.0.
- **tauri-plugin-updater** (2.14.x) — MIT / Apache-2.0; in-app updates: minisign
  signature verification, `latest.json` check, NSIS update install. Its
  transitive crates (reqwest, rustls, ring, zip, tar, flate2, minisign-verify,
  semver, time, ...) are permissively licensed and pinned in `Cargo.lock`.
- **serde**, **serde_json** — MIT / Apache-2.0. **thiserror** — MIT / Apache-2.0.
- **rustfft** — MIT / Apache-2.0.
- Full list pinned in `Cargo.lock`; enforced by `cargo deny` with `deny.toml`
  (allow list: MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Zlib,
  BSL-1.0, MPL-2.0, Unicode-3.0, Unlicense, CC0-1.0, CDLA-Permissive-2.0,
  AGPL-3.0-or-later). No GPL/LGPL Rust crate is currently included.
- Generate the full inventory for a release with `cargo deny list` (or
  `cargo metadata` + license fields) and attach it to the release notes.

## LGPL / GPL boundary notes

- FFmpeg is an **LGPL sidecar binary**, built separately and not a Rust crate
  dependency; it is therefore not governed by `deny.toml`.
- Export encoding defaults to **WebCodecs H.264** in WebView2 and **NVENC**
  (`h264_nvenc` / `hevc_nvenc`) in the FFmpeg sidecar — neither requires GPL
  codecs. `libx264` / `libx265` are only used by the developer's local FFmpeg
  as an explicit CPU fallback when NVENC is unavailable, are surfaced in the
  export result, and are **not** bundled in the shipped LGPL FFmpeg sidecar.
- The Lyree X application is **AGPL-3.0-or-later**; permissive dependencies are
  compatible with it.
- Adding an LGPL/GPL Rust crate requires an explicit decision and a documented
  exception in `deny.toml` (and a `THIRD_PARTY_NOTICES.md` update).

## Installer and release assets

- **Full installer** (`LyreeX_Setup_<version>.exe`, built with
  `src-tauri/tauri.full.conf.json`): app, WebView2 offline installer, VC++
  runtime DLLs, bundled fonts + `notices\fonts\OFL-1.1-*.txt`, LGPL
  FFmpeg/ffprobe (`ffmpeg\`), Whisper model (`models\ggml-small.bin` →
  `%LOCALAPPDATA%\Lyree X\models\ggml-small.bin`),
  `notices\README.md`, `notices\THIRD_PARTY_NOTICES.md`,
  `notices\LICENSE.txt`, `notices\FFmpeg-SOURCE-OFFER.md`,
  `notices\FFmpeg-LICENSE.txt`.
- **App-only update package** (`LyreeX_Update_<version>.exe`): app, frontend
  bundle (fonts included), notices (`notices\fonts\OFL-1.1-*.txt`,
  `notices\README.md`, `THIRD_PARTY_NOTICES.md`, `LICENSE.txt`,
  `FFmpeg-SOURCE-OFFER.md`); **no** `ffmpeg\` and **no** `models\`.
  In-app updates verify its minisign signature before running the silent NSIS
  installer and never replace the Whisper model.
- `latest.json`, `latest.json.sig`, `SHA256SUMS.txt` and this file are attached
  to every GitHub Release. The updater private key, its password and any
  Authenticode certificate are stored only in GitHub Secrets and are never
  committed to the repository.

## License texts bundled in the installer

Both installer resource maps (`src-tauri/tauri.conf.json` and
`src-tauri/tauri.full.conf.json`) include `LICENSE` (AGPL-3.0) as
`notices\LICENSE.txt`, `notices\README.md` (index in
`docs/licenses/README.md`), the FFmpeg LGPL source offer
(`notices\FFmpeg-SOURCE-OFFER.md`), the OFL-1.1 license text for each bundled
font (`notices\fonts\OFL-1.1-*.txt`, copied verbatim from the installed
`@fontsource/*` package `LICENSE` files into `docs/licenses/fonts/`), and
`THIRD_PARTY_NOTICES.md` as the dependency notices summary. The full installer
additionally bundles the FFmpeg LGPL license text as
`notices\FFmpeg-LICENSE.txt` from the staged archive
(`scripts/stage-release-resources.mjs`). `scripts/release-preflight.mjs` and
`scripts/check-licenses.mjs` validate these files and mappings. **Open item:**
confirm and include the Whisper model weights license notice before bundling
the model in a public release.
