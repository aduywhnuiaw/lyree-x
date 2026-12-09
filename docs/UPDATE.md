# Updates

Placeholder for the Stage 12 update design.

Final rules:

- Tauri updater with signed manifest.
- App checks `releases/latest/download/latest.json`.
- Draft and pre-releases are invisible.
- The user sees a notification and explicitly accepts.
- The app downloads an app-only package, verifies the signature, installs silently and restarts.
- The Whisper model lives in `%LOCALAPPDATA%\Lyree X\models` and is not replaced by updates.
- Failed update keeps the current version working.
