import type { LyricsDoc } from "../lyrics/model";

/** Where a timed word came from (mirrors `lyree_whisper::TimingSource`). */
export type TimingSource = "whisper" | "aligned" | "substituted" | "interpolated";

/** Generic timing word inside `TimingResult` (seconds, ms precision). */
export type TimingWord = {
  text: string;
  start: number;
  end: number;
  confidence: number;
  source?: TimingSource;
};

/** Generic timing line inside `TimingResult`. */
export type TimingLine = {
  text: string;
  start: number;
  end: number;
  confidence: number;
  words: TimingWord[];
};

/**
 * Generic result produced by Stage 7 and consumed by the Stage 5 timing
 * editor: `{ version, language?, lines: [{ text, start, end, confidence,
 * words: [{ text, start, end, confidence, source? }] }] }`.
 */
export type TimingResult = {
  version: number;
  language?: string | null;
  lines: TimingLine[];
};

export type WhisperPhase = "model" | "decode" | "transcribe" | "align" | "done";

export type WhisperProgressEvent = {
  jobId: string;
  phase: WhisperPhase;
  progress: number;
  detail?: string | null;
};

export type WhisperModelStatus = {
  id: string;
  file_name: string;
  size_mb: number;
  multilingual: boolean;
  present: boolean;
  custom: boolean;
  from_env: boolean;
  path: string | null;
  actual_size_mb: number | null;
};

export type WhisperStatus = {
  engine: string;
  backend: string;
  available: boolean;
  vulkan: boolean;
  device: string;
  model_required: boolean;
  models_dir: string;
  model_dirs: string[];
  models: WhisperModelStatus[];
  selected: WhisperModelStatus | null;
  selected_model_path: string | null;
  env_model: string | null;
};

export type WhisperOutcome =
  | {
      status: "completed";
      result: TimingResult;
      cached: boolean;
      elapsed_ms: number;
      backend: string;
      model_id: string;
      language: string | null;
      device: string;
    }
  | { status: "cancelled" };

export type WhisperMeta = {
  cached: boolean;
  elapsedMs: number;
  backend: string;
  device: string;
  createdAt: number;
};

export type WhisperSettings = {
  language?: string;
  modelId?: string;
  modelPath?: string | null;
  lyricsDraft?: string;
};

/**
 * Project state block stored under `state.whisper`. It is independent from
 * `timeline.lyrics`: extraction and review never touch the user's lyrics
 * until they explicitly apply them through the Stage 5 lyrics bridge.
 */
export type WhisperProjectBlock = {
  version: 1;
  mediaPath?: string;
  modelId?: string;
  language?: string | null;
  /** Last review result; keeps per-word confidence/source for review. */
  result?: TimingResult;
  meta?: WhisperMeta;
  settings?: WhisperSettings;
  appliedAt?: number;
  applyMode?: "replace" | "merge";
  /** Canonical Stage 5 lyrics snapshot taken right before the last apply. */
  previousTimings?: LyricsDoc | null;
};

export type WhisperAppliedInfo = {
  mode: "merge" | "replace" | "restore";
  doc: LyricsDoc;
  firstLineId: string | null;
  lines: number;
  words: number;
};

export const WHISPER_BLOCK_VERSION = 1;
