import { emptyLyrics, type LyricsDoc } from "../lyrics/model";
import type { TextWordTiming } from "../text/types";
import type {
  GenerateSettings,
  LyricLine,
  PulseCurve,
} from "../pulse/types";

export type TrackKind = "text" | "video" | "audio";
export type ClipKind = "text" | "video" | "image" | "audio";
export type TrackRole = "music" | "sfx";

export type TransitionType =
  | "crossfade"
  | "dip-black"
  | "dip-white"
  | "glitch"
  | "slide"
  | "zoom"
  | "whip";

export type Transition = {
  type: TransitionType;
  /** Visible blend length in seconds, always <= overlap. */
  duration: number;
  /** Overlap with the following clip on the same track, seconds. */
  overlap: number;
};

export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "soft-light"
  | "lighten"
  | "darken"
  | "add";

export type ClipTransform = {
  /** Horizontal offset in frame widths, -1..1. */
  x: number;
  /** Vertical offset in frame heights, -1..1. */
  y: number;
  /** Uniform scale, 0.1..4. */
  scale: number;
  /** Rotation in degrees, -180..180. */
  rotation: number;
};

export type ClipColor = {
  /** -100..100, 0 is neutral. */
  brightness: number;
  contrast: number;
  saturation: number;
  /** -100..100, negative = green, positive = magenta. */
  tint: number;
};

export type ClipEffects = {
  /** 0..1, default 1. */
  opacity: number;
  blendMode: BlendMode;
  transform: ClipTransform;
  color: ClipColor;
  /** Playback rate multiplier, 0.25..4, default 1. */
  speed: number;
  reverse: boolean;
};

export type OverlayKind = "grain" | "light-leak" | "vhs" | "glitch";

export type TimelineEffect = {
  id: string;
  kind: OverlayKind;
  start: number;
  duration: number;
  /** 0..1, default 0.5. */
  intensity: number;
  enabled: boolean;
};

export type TimeRange = { start: number; end: number };

export type SnapMode =
  | "bar"
  | "1/2"
  | "1/4"
  | "1/8"
  | "1/16"
  | "1/32"
  | "triplet"
  | "frame"
  | "off";

export type Track = {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  hidden: boolean;
  /** Audio tracks: main music lane or the SFX lane. */
  role?: TrackRole;
  /** Lane height in px; clamped to MIN/MAX_TRACK_HEIGHT. Defaults to LANE_HEIGHT. */
  height?: number;
};

/** Clip-local word timing alias used by the export compositor (seconds from clip start). */
export type ClipWordTiming = TextWordTiming;

export type Clip = {
  id: string;
  trackId: string;
  kind: ClipKind;
  name: string;
  start: number;
  duration: number;
  offset: number;
  mediaId?: string;
  path?: string;
  sourceDuration?: number;
  thumbnail?: string | null;
  filmstrip?: string[];
  waveform?: number[];
  text?: string;
  /** Text clips linked to a lyric line follow its timing and text. */
  lyricLineId?: string;
  /** Optional word timings in seconds relative to `clip.start` (adapter input). */
  words?: TextWordTiming[];
  /** Alias of `words` accepted by the text adapter. */
  wordTimings?: TextWordTiming[];
  /** Optional text preset id override for this clip. */
  textStyle?: string;
  /** Per-clip Pulse lock: preserved by regeneration and non-editable manually. */
  locked?: boolean;
  /** Per-clip transform, opacity, blend, speed, reverse and color basics. */
  effects?: ClipEffects;
  /** Audio gain, 0..2, default 1. */
  volume?: number;
  /** Clips sharing a group id select, move and ripple as one unit. */
  groupId?: string;
  /** Transition from this clip into the following clip on the same track. */
  transition?: Transition;
  /** Legacy/export-only simple opacity (0..1); Stage 9 persists `effects.opacity`. */
  opacity?: number;
  /** Legacy/export-only basic transform; Stage 9 persists `effects.transform`. */
  transform?: Partial<ClipTransform>;
  /** Optional fit mode for video/image clips, defaults to "cover". */
  fit?: "cover" | "contain";
};

export type TimelineSettings = {
  bpm: number;
  beatsPerBar: number;
  /** Time of the first beat, seconds. All grid lines are offset + k * step. */
  offset: number;
  fps: number;
  snap: SnapMode;
  zoom: number;
  loop: boolean;
  follow: boolean;
  metronome: boolean;
};

export type AnalysisSection = {
  start: number;
  end: number;
  label: string;
  energy: number;
};

export type AnalysisEnergyFrame = {
  time: number;
  rms: number;
  low: number;
  mid: number;
  high: number;
  spectralFlux: number;
};

/** Result of the Rust analysis pass, persisted with the project. */
export type TrackAnalysis = {
  bpm: number;
  confidence: number;
  offset: number;
  beatsPerBar: number;
  duration: number;
  beats: number[];
  downbeats: number[];
  onsets: number[];
  energy: AnalysisEnergyFrame[];
  sections: AnalysisSection[];
};

export type Marker = {
  id: string;
  time: number;
  label: string;
};

export type TimelineDoc = {
  version: 1;
  tracks: Track[];
  clips: Clip[];
  markers: Marker[];
  settings: TimelineSettings;
  analysis?: TrackAnalysis;
  /** Clip the analysis belongs to; media time is mapped through its offset. */
  analysisClipId?: string;
  /** Lyrics and word timings; persisted with the timeline and covered by undo. */
  lyrics?: LyricsDoc;
  /** Pulse automation curve (visual intensity lane). */
  pulse?: PulseCurve;
  /** Last Pulse generator settings and locks. */
  generate?: GenerateSettings;
  /** Optional explicit lyric lines with word timings (defensive fallback). */
  lyricLines?: LyricLine[];
  /** Timed overlay effects rendered in the FX lane. */
  effects?: TimelineEffect[];
  /** In point on the ruler, seconds, or null. */
  inPoint?: number | null;
  /** Out point on the ruler, seconds, or null. */
  outPoint?: number | null;
  /** Loop playback range, seconds, or null for the whole timeline. */
  loopRegion?: TimeRange | null;
};

export type MediaLike = {
  id: string;
  name: string;
  kind: ClipKind;
  path: string;
  duration: number | null;
  thumbnail: string | null;
  filmstrip?: string[];
  waveform?: number[];
};

export const LANE_HEIGHT = 56;
export const MIN_TRACK_HEIGHT = 36;
export const MAX_TRACK_HEIGHT = 160;
export const FX_LANE_HEIGHT = 40;
export const RULER_HEIGHT = 34;
export const MIN_CLIP_DURATION = 0.1;
export const BLEND_MODES: { value: BlendMode; label: string }[] = [
  { value: "normal", label: "Обычный" },
  { value: "multiply", label: "Умножение" },
  { value: "screen", label: "Экран" },
  { value: "overlay", label: "Перекрытие" },
  { value: "soft-light", label: "Мягкий свет" },
  { value: "lighten", label: "Осветление" },
  { value: "darken", label: "Затемнение" },
  { value: "add", label: "Сложение" },
];
export const TRANSITION_TYPES: { value: TransitionType; label: string }[] = [
  { value: "crossfade", label: "Кроссфейд" },
  { value: "dip-black", label: "Затемнение в чёрный" },
  { value: "dip-white", label: "Затемнение в белый" },
  { value: "glitch", label: "Глитч" },
  { value: "slide", label: "Сдвиг" },
  { value: "zoom", label: "Приближение" },
  { value: "whip", label: "Резкая панорама" },
];
export const OVERLAY_KINDS: { value: OverlayKind; label: string; title: string }[] = [
  { value: "grain", label: "Зерно", title: "Зерно" },
  { value: "light-leak", label: "Засвет", title: "Световой засвет" },
  { value: "vhs", label: "VHS", title: "VHS" },
  { value: "glitch", label: "Глитч", title: "Глитч" },
];
export const SNAP_MODES: { value: SnapMode; label: string }[] = [
  { value: "bar", label: "Такт" },
  { value: "1/2", label: "1/2" },
  { value: "1/4", label: "1/4" },
  { value: "1/8", label: "1/8" },
  { value: "1/16", label: "1/16" },
  { value: "1/32", label: "1/32" },
  { value: "triplet", label: "Триоль" },
  { value: "frame", label: "Кадр" },
  { value: "off", label: "Выкл" },
];

export function newId(prefix = "clip"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultSettings(): TimelineSettings {
  return {
    bpm: 128,
    beatsPerBar: 4,
    offset: 0,
    fps: 30,
    snap: "1/4",
    zoom: 48,
    loop: false,
    follow: true,
    metronome: false,
  };
}

export function defaultClipEffects(): ClipEffects {
  return {
    opacity: 1,
    blendMode: "normal",
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    color: { brightness: 0, contrast: 0, saturation: 0, tint: 0 },
    speed: 1,
    reverse: false,
  };
}

export function defaultTracks(): Track[] {
  return [
    { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false, height: LANE_HEIGHT },
    { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false, height: LANE_HEIGHT },
    { id: "audio", name: "Audio", kind: "audio", role: "music", muted: false, solo: false, locked: false, hidden: false, height: LANE_HEIGHT },
    { id: "sfx", name: "SFX", kind: "audio", role: "sfx", muted: false, solo: false, locked: false, hidden: false, height: LANE_HEIGHT },
  ];
}

export function emptyDoc(): TimelineDoc {
  return {
    version: 1,
    tracks: defaultTracks(),
    clips: [],
    markers: [],
    settings: defaultSettings(),
    lyrics: emptyLyrics(),
    effects: [],
    inPoint: null,
    outPoint: null,
    loopRegion: null,
  };
}

export function seedDemoDoc(): TimelineDoc {
  const doc = emptyDoc();
  doc.markers = [
    { id: newId("marker"), time: 8, label: "M1" },
    { id: newId("marker"), time: 16, label: "M2" },
  ];
  doc.clips = [
    {
      id: newId("text"),
      trackId: "text",
      kind: "text",
      name: "Я ТАК ХОЧУ",
      text: "Я ТАК ХОЧУ",
      start: 2,
      duration: 6,
      offset: 0,
    },
    {
      id: newId("text"),
      trackId: "text",
      kind: "text",
      name: "БЕГАТЬ",
      text: "БЕГАТЬ",
      start: 12,
      duration: 6,
      offset: 0,
    },
  ];
  return doc;
}

export function beatDuration(settings: TimelineSettings): number {
  return 60 / Math.max(1, settings.bpm);
}

export function barDuration(settings: TimelineSettings): number {
  return beatDuration(settings) * Math.max(1, settings.beatsPerBar);
}

/** First grid line at or after zero, seconds. Keeps negative offsets aligned. */
export function gridStart(settings: TimelineSettings): number {
  if (!Number.isFinite(settings.offset)) {
    return 0;
  }
  const beat = beatDuration(settings);
  if (beat <= 0) {
    return Math.max(0, settings.offset);
  }
  const steps = Math.ceil(-settings.offset / beat);
  return settings.offset + steps * beat;
}

export function snapStep(settings: TimelineSettings): number {
  const beat = beatDuration(settings);
  switch (settings.snap) {
    case "bar":
      return barDuration(settings);
    case "1/2":
      return beat * 2;
    case "1/4":
      return beat;
    case "1/8":
      return beat / 2;
    case "1/16":
      return beat / 4;
    case "1/32":
      return beat / 8;
    case "triplet":
      return beat / 3;
    case "frame":
      return 1 / Math.max(1, settings.fps);
    default:
      return 0;
  }
}

type SnapOptions = {
  pxPerSecond: number;
  excludeClipId?: string;
  excludeClipIds?: Set<string>;
  playhead?: number;
  markers?: number[];
  thresholdPx?: number;
  /**
   * Sticky grid by default. Dragging passes `forceGrid: false` so the clip
   * follows the pointer and only sticks when it is within the magnet radius;
   * the release then snaps it to the grid.
   */
  forceGrid?: boolean;
  gridThresholdPx?: number;
};

/**
 * Grid snap is sticky by default: the left edge always lands on a grid line.
 * Clip edges, markers and the playhead win when they are closer than the
 * pixel threshold. Alt bypasses the whole function in the caller.
 */
export function snapTime(
  doc: TimelineDoc,
  time: number,
  options: SnapOptions,
): number {
  if (doc.settings.snap === "off") {
    return time;
  }
  const pxPerSecond = Math.max(1, options.pxPerSecond);
  const step = snapStep(doc.settings);
  const gridThreshold = (options.gridThresholdPx ?? 6) / pxPerSecond;
  let candidate = time;
  let bestDistance = Number.POSITIVE_INFINITY;
  if (step > 0) {
    const origin = doc.settings.offset;
    const grid = origin + Math.round((time - origin) / step) * step;
    const gridDistance = Math.abs(grid - time);
    if (options.forceGrid !== false || gridDistance <= gridThreshold) {
      candidate = grid;
      bestDistance = gridDistance;
    }
  }
  const threshold = (options.thresholdPx ?? 5) / pxPerSecond;

  const consider = (value: number) => {
    const distance = Math.abs(value - time);
    if (distance <= threshold && distance < bestDistance) {
      candidate = value;
      bestDistance = distance;
    }
  };

  for (const clip of doc.clips) {
    if (clip.id === options.excludeClipId || options.excludeClipIds?.has(clip.id)) {
      continue;
    }
    consider(clip.start);
    consider(clip.start + clip.duration);
  }
  if (options.playhead !== undefined) {
    consider(options.playhead);
  }
  for (const marker of options.markers ?? []) {
    consider(marker);
  }

  return Math.max(0, candidate);
}

export function maxEnd(doc: TimelineDoc): number {
  return doc.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

export function contentDuration(doc: TimelineDoc): number {
  return Math.max(60, maxEnd(doc) + 10);
}

export function overlapsOnTrack(clips: Clip[]): { start: number; end: number }[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const regions: { start: number; end: number }[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previousEnd = sorted[index - 1].start + sorted[index - 1].duration;
    const start = sorted[index].start;
    if (start < previousEnd - 0.001) {
      regions.push({ start, end: Math.min(previousEnd, start + sorted[index].duration) });
    }
  }
  return regions;
}

/** Clamp a track height to the supported range; invalid values fall back to LANE_HEIGHT. */
export function trackHeight(track: Pick<Track, "height">): number {
  const raw = track.height;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return LANE_HEIGHT;
  }
  return Math.min(MAX_TRACK_HEIGHT, Math.max(MIN_TRACK_HEIGHT, Math.round(raw)));
}

/** Top offset of each track inside the lanes stack (excludes FX lane). */
export function trackOffsets(tracks: Track[]): number[] {
  const offsets: number[] = [];
  let top = 0;
  for (const track of tracks) {
    offsets.push(top);
    top += trackHeight(track);
  }
  return offsets;
}

export function totalTracksHeight(tracks: Track[]): number {
  return tracks.reduce((sum, track) => sum + trackHeight(track), 0);
}

/** Dev-only stress fixture for the 100/200-clip acceptance runs. */
export function stressDoc(count = 100): TimelineDoc {
  const doc = emptyDoc();
  const tracks = doc.tracks;
  for (let index = 0; index < count; index += 1) {
    const track = tracks[index % tracks.length];
    const kind: ClipKind = track.kind === "audio" ? "audio" : track.kind === "text" ? "text" : "video";
    const row = Math.floor(index / tracks.length);
    const groupId = row % 10 < 2 ? `stress-group-${Math.floor(row / 10)}` : undefined;
    doc.clips.push({
      id: newId("stress"),
      trackId: track.id,
      kind,
      name: `Clip ${index + 1}`,
      text: track.kind === "text" ? `Line ${index + 1}` : undefined,
      start: Math.floor(index / tracks.length) * 1.6,
      duration: 1.4,
      offset: 0,
      sourceDuration: track.kind === "text" ? undefined : 4,
      groupId,
    });
  }
  doc.effects = [
    { id: "stress-fx-grain", kind: "grain", start: 0, duration: Math.max(4, count * 0.4), intensity: 0.4, enabled: true },
    { id: "stress-fx-vhs", kind: "vhs", start: 2, duration: Math.max(2, count * 0.2), intensity: 0.3, enabled: true },
  ];
  doc.settings.zoom = 24;
  return doc;
}
