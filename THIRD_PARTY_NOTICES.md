# Third-party notices

Lyree X will bundle third-party components. This file will list exact versions and licenses before the first public release.

Planned components:

- **FFmpeg / ffprobe** — LGPL build with NVENC/Media Foundation; no GPL x264/x265. License text and source offer will be included in the installer.
- **Whisper.cpp / whisper-rs** — MIT; the bundled model is distributed under its upstream license.
- **Fonts** — OFL: IBM Plex Sans, IBM Plex Mono, Unbounded and the content starter set. Font files are bundled via `@fontsource` (MIT packaging).
- **Radix UI** — MIT; accessible dialog primitives used by the Timings editor.
- **Rust crates and npm packages** — see `Cargo.lock`, `package-lock.json`, `cargo deny` output and the generated notices.

This is a planning placeholder; the final notices are a release blocker.
