# Local installer check — Stage 0

Status: passed (local machine, standard user)

## Artifact

- Installer: `target/release/bundle/nsis/Lyree X_0.0.1_x64-setup.exe`
- Size: 286.97 MiB
- Bundle: NSIS, per-user, WebView2 offline installer included
- Build: final Stage 0 palette build, re-tested after the visual correction

## Install

- User: standard local user, not elevated
- Silent install: passed (`/S`)
- Install path: `%LOCALAPPDATA%\Lyree X\lyree-x.exe`
- Version: 0.0.1
- Launch: passed, app process stayed alive
- No external downloads during install (WebView2 bootstrapper bundled)

## Uninstall

- Uninstaller: `%LOCALAPPDATA%\Lyree X\uninstall.exe`
- Silent uninstall: passed
- Install directory removed

## Notes

- This is a local-machine check, not the clean-VM matrix.
- Both the pre-palette and final-palette builds were installed and uninstalled successfully; the final build is the one described above.
- Production installer must bundle FFmpeg/ffprobe, the Whisper model and fonts. Stage 0 only proves the one-EXE installation path.
- Clean Windows 10/11 VM testing remains a Stage 11/12 requirement.
