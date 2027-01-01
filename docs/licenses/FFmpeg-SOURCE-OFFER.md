# FFmpeg — LGPL build and source offer

Lyree X bundles `ffmpeg.exe` and `ffprobe.exe` built **without GPL components**
(no `x264`, no `x265`, no `--enable-gpl`, no `--enable-nonfree`). The bundled
binaries are distributed under the GNU Lesser General Public License, version
2.1 or later (LGPL-2.1-or-later), together with the LGPL license text in
`notices/FFmpeg-LICENSE.txt`.

The exact build is pinned by URL and SHA-256 checksum in the release workflow
(`LYREE_FFMPEG_LGPL_URL`, `LYREE_FFMPEG_LGPL_SHA256`). The release workflow
records both values in `src-tauri/resources-full/.staged.json` and in the
release build logs, so every shipped installer can be traced back to the exact
binary that was bundled.

## Corresponding source

In accordance with LGPL-2.1 section 6, the corresponding source code for the
bundled FFmpeg binaries is available from:

- the upstream FFmpeg project: <https://ffmpeg.org/download.html> and the
  official git mirror <https://git.ffmpeg.org/ffmpeg.git> (the exact release
  tag is reported by `ffmpeg -version` in the bundled build), and
- the binary distributor named in `LYREE_FFMPEG_LGPL_URL` (for example the
  BtbN LGPL Windows builds at <https://github.com/BtbN/FFmpeg-Builds>), which
  publishes its build scripts and patches next to the binaries.

Written requests for the corresponding source of the bundled build can be sent
to the Lyree X maintainers through the repository issue tracker:
<https://github.com/aduywhnuiaw/lyree-x/issues>. We will provide the source
(or a written offer valid for at least three years) for the cost of physical
distribution, as required by LGPL-2.1.

## Relinking

The LGPL requires that users can replace the bundled FFmpeg binaries with a
modified version of their own. In the installed application the binaries are
plain executables in the install directory under `ffmpeg\`. Replacing
`ffmpeg.exe` and `ffprobe.exe` there with a compatible build (same command-line
interface) is supported; no relinking against proprietary code is required.

## What is not bundled

- No GPL-licensed codecs or filters (`x264`, `x265`, `libx264`, `libx265`).
- No `--enable-nonfree` components.
- H.264 encoding relies on hardware encoders (NVENC / Media Foundation) or the
  WebCodecs pipeline, never on GPL x264/x265.

---

## Кратко (RU)

В установщик входят `ffmpeg.exe` и `ffprobe.exe`, собранные без GPL-компонентов
(без `x264`/`x265`, без `--enable-gpl` и `--enable-nonfree`), под лицензией
LGPL-2.1-or-later. Исходный код соответствует опубликованным сборкам FFmpeg и
сборкам, указанным в `LYREE_FFMPEG_LGPL_URL`; текст лицензии —
`notices/FFmpeg-LICENSE.txt`. Запросы на исходный код — через issue-трекер
репозитория. Замена `ffmpeg.exe`/`ffprobe.exe` в папке `ffmpeg\` установленного
приложения поддерживается.
