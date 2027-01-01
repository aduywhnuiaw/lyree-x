# Third-party notices

Lyree X itself is licensed under **AGPL-3.0-or-later** (see `LICENSE`).

This file lists the third-party components bundled with or used by Lyree X.
The final release installer must ship the exact license texts and copyright
notices for every bundled binary, font, model and library. Until the installer
includes those files, this document plus the generated dependency notices are a
release blocker (see `docs/LICENSING.md` and `docs/SECURITY_AUDIT.md`).

## Bundled binaries

### FFmpeg / ffprobe — LGPL

- Lyree X bundles `ffmpeg.exe` and `ffprobe.exe` built with an **LGPL-only**
  configuration (LGPL-2.1-or-later / LGPL-3.0-or-later as declared by the
  bundled build). No GPL components are enabled: **no x264, no x265, no
  `--enable-gpl`**. Hardware encoding uses NVENC / Media Foundation; hardware
  decoding uses D3D11VA / DXVA2 / CUDA where available.
- FFmpeg is invoked as a separate sidecar executable. It is not statically or
  dynamically linked into the Lyree X binary.
- **Source offer:** the Corresponding Source for the bundled FFmpeg/ffprobe
  build (exact version, configure flags and any patches) is available from the
  Lyree X source repository and build scripts at the matching release tag, or
  on written request to the maintainer, for at least three years from the
  release date of the binary. The LGPL license text and FFmpeg's
  `COPYING.LGPLv2.1` / `COPYING.LGPLv3` must be included in the installer.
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
  (`%LOCALAPPDATA%\<app identifier>\models`, with legacy `%LOCALAPPDATA%\Lyree X\models`
  fallback), `LYREE_MODELS_DIR`, `LYREE_WHISPER_MODEL`, or a file picked in the
  UI. Bundled model weights (Stage 11 installer): distributed under the upstream
  model license. **Open item:** confirm the exact model license and include its
  notice before bundling. Model files are never committed to git.

## Fonts — SIL Open Font License 1.1

Bundled via `@fontsource` npm packages (packaging MIT):

- **IBM Plex Sans** and **IBM Plex Mono** — SIL OFL 1.1, © IBM Corp.
- **Unbounded** — SIL OFL 1.1, © The Unbounded Project Authors.
- **Content starter set (Stage 6 lyric presets)** — SIL OFL 1.1:
  **Oswald** (© The Oswald Project Authors), **Caveat** (© The Caveat Project
  Authors), **Playfair Display** (© The Playfair Display Project Authors).
- **Custom user-imported fonts** are stored locally in the app data folder and
  are not redistributed with Lyree X; they remain under the license supplied by
  the user. The font import dialog reminds the user to import only fonts whose
  license permits embedding.

OFL-1.1 permits bundling and redistribution; the copyright notice and OFL
license text must accompany the font files in the installer. Do not sell the
fonts by themselves.

## JavaScript / UI libraries

- **React 19**, **React DOM** — MIT.
- **Radix UI** (`@radix-ui/react-dialog` and transitive primitives) — MIT.
- **lucide-react** icons — ISC.
- **@tauri-apps/api**, **@tauri-apps/plugin-dialog**, **@tauri-apps/cli** — MIT / Apache-2.0.
- **mediabunny** (`1.66.8`) — **MPL-2.0** (file-level weak copyleft; used for WebCodecs MP4 muxing and frame-accurate media decoding in the export path). Source: <https://github.com/Vanilagy/mediabunny>.
- **@fontsource/*** — MIT packaging (fonts under OFL-1.1 above).
- Full list pinned in `package-lock.json`; production dependency licenses are
  checked by `scripts/check-licenses.mjs` (see `docs/LICENSING.md`).

## Rust crates

- **Tauri 2** (`tauri`, `tauri-build`, `wry`, `tao`, `tauri-plugin-dialog`, ...) — MIT / Apache-2.0.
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

## License texts to bundle in the installer

Before the first public release the installer must include `LICENSE` (AGPL-3.0),
the FFmpeg LGPL license text and source offer, the OFL-1.1 text for each bundled
font, and the generated third-party notices file for Rust/npm dependencies.
