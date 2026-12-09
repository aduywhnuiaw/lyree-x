# Lyree X — product & architecture plan

Status: approved direction, stage-gated execution
Last updated: 2026-12-10

## 1. Product

Lyree X is a desktop lyric-video editor. It takes an audio track, a folder of video clips or one long video, and lyrics with word timings, then builds an editable beat-synced draft. The user can regenerate the draft with seeds, reshape it with a Pulse intensity curve, and refine everything manually in an FL Studio-like playlist.

It is not a black-box generator. Every generated cut, clip and text line is a normal editable object in the timeline.

## 2. User and main scenario

Primary audience: mixed. A newcomer starts with Generate; a power user goes deep into the timeline.

Main scenario:

1. Create a project: aspect ratio, resolution, fps.
2. Drop an audio track.
3. Drop a folder of clips or one long video.
4. Background analysis: BPM, beats, sections, energy, scenes, motion, proxies.
5. Add lyrics: JSON/CSV import, quick entry under the preview, tap sync, or local Whisper.
6. Press Generate: a beat-synced draft with text appears.
7. Adjust the seed, lock clips, redraw the Pulse curve, edit manually.
8. Export a finished video.
9. Receive in-app update notifications only after the release is approved.

## 3. Core pillars

1. **Pulse** — audio analysis (BPM, beats, sections, energy, onsets) and dynamics-aware auto-assembly.
2. **Sync** — lyrics and word timings: file import, quick entry, tap sync, local Whisper.
3. **Playlist** — FL Studio-like manual timeline: grid, snap, Alt-free movement, transitions, undo.

## 4. Fixed decisions

- **UI stack:** Tauri 2 + React 19 + TypeScript + Vite.
- **Core:** Rust workspace for media, analysis, Whisper, project I/O, export mux.
- **Video:** WebCodecs + `mediabunny` for decode/encode/mux; FFmpeg sidecar for proxies, scenes, thumbnails, waveform, fallback and final mux.
- **Audio:** WebAudio clock and offline mix; Rust analysis with `rustfft` and a custom beat tracker.
- **Whisper:** local `whisper-rs`, CPU/Vulkan, model bundled.
- **Installer:** one EXE for new users, everything inside: app, WebView2 offline, FFmpeg LGPL, Whisper model, fonts.
- **Updates:** in-app, user-consented, signed, app-only update package; model stays in AppData; only published stable releases are visible.
- **Release gate:** CI creates a draft GitHub Release; the user tests and publishes; drafts and pre-releases are invisible to the updater.
- **Repository:** public source, public GitHub Releases, optional GitHub Pages landing page.
- **UI language:** Russian first; strings externalized for later English.
- **Aspects at project creation:** 16:9, 9:16, 4:3, 3:4, 1:1.
- **Timings:** canonical JSON plus flexible CSV import with column mapping.
- **Design:** studio + color in content. Neutral graphite/metal chrome, lime action signal, purple/neon only inside lyric content and presets.
- **Execution:** stage-gated. No big-bang implementation.

## 5. Architecture

```
Tauri (Rust core)
├─ FFmpeg/ffprobe sidecar: proxies, thumbnails, scenes, waveform, mux, fallback render
├─ Audio analysis: rustfft, onset/beat tracker, energy, sections
├─ Whisper: whisper-rs, models, CPU/Vulkan
├─ Project: JSON schema, autosave, recovery, file dialogs
├─ Update: Tauri updater, signature verification, draft-release gating
└─ Local media protocol with Range requests

WebView2 (React + TypeScript)
├─ UI shell, panels, inspector, modals
├─ Timeline engine: grid, snap, clips, undo
├─ Preview compositor: WebGL + Canvas2D text
├─ Media: mediabunny + WebCodecs
├─ Audio: WebAudio clock, waveform, offline mix
└─ Pulse generator: deterministic TS, seed-based
```

The core is UI-agnostic: Tauri commands plus a JSON project schema. If the frontend is ever replaced, the engine stays.

## 6. Media pipeline

- Import: drag-and-drop files/folders, recursive scan, dedupe by hash.
- Probe: ffprobe metadata, orientation, VFR detection, warning.
- Proxy: H.264 720p CFR, keyframe every 0.5 s, faststart; used for preview.
- Thumbnails: filmstrip at intervals; hover scrub in media pool.
- Waveform: multi-resolution peaks; colored by section.
- Scenes: FFmpeg scene detection; long video split into shots.
- Motion/brightness/color: per-scene metadata for Pulse matching.
- Export: originals or high-quality mezzanine, not the 720p proxy.

## 7. Data model

```ts
Project {
  version: number
  sequence: { width, height, fps, aspect }
  audio: { src, bpm, offset, timeSignature, sections, markers }
  media: MediaAsset[]
  lyrics: LyricLine[]        // words with start/end and style overrides
  lanes: Lane[]              // video / text / overlay / audio
  clips: Clip[]              // normal editable clips
  generate: { seed, params, locks }
}
```

Rules:

- All times in seconds, millisecond precision.
- Beat grid computed from BPM + offset, never accumulated floats.
- Project schema versioned; migrations tested.
- Autosave every 30 s; keep snapshots; recover after crash.
- Media paths relative to project; relink dialog if moved.

## 8. Feature map

| Module | Features |
|---|---|
| Media | Import, proxies, thumbnails, filmstrip, waveform, scenes, motion/brightness, favorites/ban |
| Tempo | BPM auto/manual/tap, half/double, offset, time signature, sections, energy, onsets |
| Lyrics | JSON/CSV import with mapping, quick entry, table, tap sync, Whisper, per-word styles, LRC/SRT export |
| Pulse | Density curve, cuts on beats/onsets, lyric-aware, shot matching, seed, new structure, locks, regenerate selection, variants, fill gaps |
| Playlist | Grid, snap, Alt-free, move/trim/slip/blade/ripple, overlap transitions, groups, markers, undo, autosave |
| Text | Fonts, weight, size, color/gradient, stroke, shadow, glow, position, per-word overrides, karaoke, animations, presets |
| Effects | Grain, VHS, scanlines, light leaks, chromatic aberration, shake, zoom pulse, transitions, color basics |
| Export | 1080p/4K, H.264/HEVC/ProRes, NVENC, range, background queue, progress, SRT/LRC, transparent text overlay, project archive |
| Installer | One EXE, offline WebView2, FFmpeg, model, fonts, per-user, no admin, `.lyrx` association |
| Updates | Draft gating, signed manifest, in-app consent, download, silent install, restart, model/projects preserved |

## 9. Formats and aspects

Aspects at project creation:

- 16:9 — 1920×1080
- 9:16 — 1080×1920
- 4:3 — 1440×1080
- 3:4 — 1080×1440
- 1:1 — 1080×1080

One project = one aspect in v1. Multi-aspect export from one project is a later feature.

Canonical timing JSON:

```json
{
  "version": 1,
  "language": "ru",
  "lines": [
    {
      "text": "Я так хочу",
      "start": 12.48,
      "end": 14.02,
      "words": [
        { "text": "Я", "start": 12.48, "end": 12.64 },
        { "text": "так", "start": 12.64, "end": 13.10 },
        { "text": "хочу", "start": 13.10, "end": 14.02 }
      ]
    }
  ]
}
```

CSV import supports `word/text`, `start/begin`, `end/finish`, optional `line`, time formats `mm:ss.mmm`, `hh:mm:ss.mmm`, seconds, frames; delimiters `,`, `;`, tab; UTF-8 with or without BOM.

## 10. Non-goals for v1

- Cloud accounts, sync, collaboration.
- Cloud AI / API transcription.
- Semantic video search, CLIP tagging.
- Face-tracking auto-reframe.
- Vocal stem separation (Demucs) — possible later.
- Multi-aspect simultaneous export.
- Mobile / macOS / Linux builds.
- Marketplace for presets.
- Beta channel.

## 11. Risks

| Risk | Mitigation |
|---|---|
| WebCodecs instability in WebView2 | Stage 0 spike; FFmpeg fallback; clean-VM tests |
| Whisper quality on sung vocals | Primary path is user lyrics + alignment; tap sync; Demucs later |
| BPM errors on complex tracks | Manual BPM/tap/offset; confidence indicator; tempo map later |
| Preview/export mismatch | Single compositor; golden-frame tests |
| Large installer / updates | Full installer includes model; updates app-only; model in AppData |
| Closed-source licensing | FFmpeg LGPL only; no GPL x264/x265; notices |
| SmartScreen warnings | Authenticode certificate optional; document unsigned warning |
| Scope creep | Stage gates; out-of-scope list per stage; user approval |
| Timeline complexity | Stage 3 core, Stage 9 depth; tests for snap/time math |
| Long video performance | Proxies; scene analysis; background jobs |

## 12. Open items

- License: AGPL-3.0 vs MIT/Apache-2.0.
- Authenticode certificate: buy now or later.
- Whisper model: `small` vs `large-v3-turbo` q5; benchmark on user tracks.
- GitHub owner/repo: personal account or org.
- Sample JSON/CSV timing file.
- Demo project assets / placeholder visuals.

## 13. Success criteria

- A new user downloads one EXE, installs without admin, and nothing else is required.
- The app imports audio and video, analyzes the track, accepts lyrics, and generates a useful draft.
- The draft is fully editable with FL-like timeline mechanics.
- Export is WYSIWYG, A/V synced, and plays in standard players.
- Updates are in-app, signed, gated by user approval, and preserve projects and the model.
- The public repository has professional branch protection, CI, stage reports and release notes.
