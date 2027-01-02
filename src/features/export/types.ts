import type { Clip, ClipWordTiming, TimelineDoc } from "../timeline/types";

export type ExportPresetId =
  | "h264-1080p30"
  | "h264-1080p60"
  | "h264-4k30"
  | "hevc-4k30"
  | "prores-1080p30";

export type ExportEngine = "auto" | "webcodecs" | "ffmpeg";

export type ExportPreset = {
  id: ExportPresetId;
  label: string;
  description: string;
  container: "mp4" | "mov";
  extension: "mp4" | "mov";
  videoCodec: "h264" | "hevc" | "prores";
  /** Codec used by the FFmpeg/NVENC fallback path. */
  nativeCodec: string;
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  /** WebCodecs H.264 path supports this preset. */
  webCodecs: boolean;
  /** Optional / stretch preset, not required for MVP. */
  experimental?: boolean;
  notes?: string;
};

export type ExportRange = {
  start: number;
  end: number;
};

export type ExportRequest = {
  presetId: ExportPresetId;
  range: ExportRange;
  outputPath: string;
  engine: ExportEngine;
  includeAudio: boolean;
};

export type ExportPlan = {
  request: ExportRequest;
  preset: ExportPreset;
  width: number;
  height: number;
  fps: number;
  range: ExportRange;
  /** Export duration in seconds (frames / fps). */
  duration: number;
  frames: number;
  codecString: string | null;
  hasAudio: boolean;
};

export type MediaLike = {
  id: string;
  name: string;
  kind: string;
  path: string;
  duration: number | null;
};

export type ProjectTimingWord = {
  id?: string;
  text: string;
  start: string | number;
  end: string | number;
};

export type ProjectTimingLine = {
  id?: string;
  text: string;
  start?: string | number;
  end?: string | number;
  words?: ProjectTimingWord[];
};

export type ProjectStateLike = {
  version?: number;
  media?: MediaLike[];
  timeline?: TimelineDoc | null;
  timings?: { lines?: ProjectTimingLine[] } | null;
};

export type ExportJobStatus =
  | "queued"
  | "preparing"
  | "rendering"
  | "muxing"
  | "validating"
  | "done"
  | "error"
  | "cancelled";

export type ExportProbe = {
  path: string;
  formatName: string;
  duration: number;
  sizeBytes: number;
  bitRate: number;
  video: {
    codec: string;
    width: number;
    height: number;
    fps: number;
    frames: number | null;
    duration: number;
    pixFmt: string;
    bitRate: number;
  } | null;
  audio: {
    codec: string;
    sampleRate: number;
    channels: number;
    duration: number;
    bitRate: number;
  } | null;
  validation: {
    expectedDuration: number | null;
    expectedFps: number | null;
    expectedFrames: number | null;
    durationDelta: number;
    avSyncDelta: number;
    frameDelta: number | null;
    syncWithinOneFrame: boolean;
    valid: boolean;
    issues: string[];
  };
};

export type ExportProbeExpectation = {
  duration?: number;
  fps?: number;
  frames?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
};

export type ExportResult = {
  outputPath: string;
  method: "webcodecs" | "ffmpeg";
  usedCodec: string;
  fallback: boolean;
  frames: number;
  duration: number;
  hasAudio: boolean;
  probe: ExportProbe | null;
  notes: string[];
  elapsedMs: number;
};

export type ExportJob = {
  id: string;
  createdAt: number;
  presetId: ExportPresetId;
  engine: ExportEngine;
  range: ExportRange;
  outputPath: string;
  includeAudio: boolean;
  status: ExportJobStatus;
  progress: number;
  message: string;
  error: string | null;
  result: ExportResult | null;
};

/* ------------------------------------------------------------------ */
/* FFmpeg / NVENC native fallback plan (serde-compatible with Rust)    */
/* ------------------------------------------------------------------ */

export type NativeVisualLayer =
  | {
      kind: "video";
      path: string;
      /** Export-relative start, seconds. */
      start: number;
      duration: number;
      /** Source offset, seconds. */
      offset: number;
      fit: "cover" | "contain";
      opacity: number;
    }
  | {
      kind: "image";
      path: string;
      start: number;
      duration: number;
      fit: "cover" | "contain";
      opacity: number;
    };

export type NativeTextLayer = {
  kind: "text";
  text: string;
  start: number;
  duration: number;
  font_size: number;
  color: string;
  accent: string;
  fade_ms: number;
  /** Export-relative word timings, optional. */
  words: ClipWordTiming[];
};

export type NativeLayer = NativeVisualLayer | NativeTextLayer;

export type NativeAudioClip = {
  path: string;
  start: number;
  duration: number;
  offset: number;
  gain: number;
  /** Playback rate multiplier (0.25..4), default 1. */
  speed: number;
  /** Reverse playback, default false. */
  reverse: boolean;
};

export type NativeExportPlan = {
  output_path: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  video_codec: string;
  video_bitrate: number;
  audio_bitrate: number;
  allow_cpu_fallback: boolean;
  background: string;
  transparent: boolean;
  layers: NativeLayer[];
  audio: NativeAudioClip[];
  notes: string[];
};

/* ------------------------------------------------------------------ */
/* Tauri command payloads                                              */
/* ------------------------------------------------------------------ */

export type ExportEncoderCapabilities = {
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
  encoders: {
    h264Nvenc: boolean;
    hevcNvenc: boolean;
    h264NvencWorking: boolean;
    hevcNvencWorking: boolean;
    libx264: boolean;
    libx265: boolean;
    proresKs: boolean;
    aac: boolean;
  };
};

export type NativeExportFinished = {
  taskId: string;
  status: "done" | "error" | "cancelled";
  outputPath?: string | null;
  usedCodec?: string | null;
  fallback?: boolean;
  probe?: ExportProbe | null;
  error?: string | null;
  notes?: string[];
};

export type ExportProgressEvent = {
  taskId: string;
  stage?: string;
  progress: number;
  outTime?: number;
  speed?: string | null;
};

export type ExportCapabilities = {
  tauri: boolean;
  ffmpeg: ExportEncoderCapabilities | null;
  webCodecs: {
    available: boolean;
    videoEncoder: boolean;
    offscreenCanvas: boolean;
    codecs: Record<string, boolean>;
    modes: Record<string, "prefer-hardware" | "no-preference">;
    reason: string | null;
  };
};

export function isTextClip(clip: Clip): boolean {
  return clip.kind === "text";
}
