/**
 * Pulse auto-assembly — shared pure types.
 *
 * This module is intentionally free of runtime imports so it can be referenced
 * from `features/timeline/types.ts` without creating a cycle.
 */

export type PulsePresetId = "calm" | "balanced" | "hype";

export type GenerationMode = "auto" | "scenes" | "beat-slice";
export type ResolvedGenerationMode = "scenes" | "beat-slice";

export type PulsePoint = {
  /** Seconds. In the analysis clip media timebase when `timeBase === "media"`. */
  time: number;
  /** Normalized visual intensity, 0..1. */
  value: number;
};

/** Automation lane curve persisted in the timeline doc. */
export type PulseCurve = {
  preset: PulsePresetId;
  /** 0..1 intensity used to build the curve. */
  intensity: number;
  points: PulsePoint[];
  timeBase: "media" | "timeline";
};

export type PulseWord = {
  /** Preserved from canonical lyrics (Stage 5) when available. */
  id?: string;
  text: string;
  start: number;
  end: number;
};

export type LyricLine = {
  id?: string;
  text: string;
  start: number;
  end: number;
  words?: PulseWord[];
};

/** Heuristic visual descriptors used for shot matching and diversity. */
export type ShotMetadata = {
  /** 0..1 — still image ≈ 0, fast cutting footage ≈ 1. */
  motion: number;
  /** 0..1 — dark ≈ 0, bright ≈ 1. */
  brightness: number;
  /** 0..1 — cool ≈ 0, warm ≈ 1. */
  color: number;
};

export type PulseMediaKind = "video" | "image" | "audio" | "text";

export type PulseMedia = {
  id: string;
  name: string;
  kind: PulseMediaKind;
  path?: string;
  duration?: number | null;
  thumbnail?: string | null;
  filmstrip?: string[];
  waveform?: number[];
  scenes?: number[];
  favorite?: boolean;
  banned?: boolean;
  metadata?: Partial<ShotMetadata>;
};

export type PulsePreset = {
  id: PulsePresetId;
  label: string;
  note: string;
  /** Default intensity 0..1. */
  intensity: number;
  minShot: number;
  maxShot: number;
  motionBias: number;
  brightnessBias: number;
  colorBias: number;
  diversityWeight: number;
  favoriteWeight: number;
  onsetBias: number;
  lineBias: number;
};

export type GenerateSettings = {
  seed: number;
  preset: PulsePresetId;
  intensity: number;
  mode: GenerationMode;
  minShot: number;
  maxShot: number;
  sectionIndex?: number | null;
  targetStart?: number;
  targetEnd?: number;
  locks?: string[];
};

export type PulseRange = {
  start: number;
  end: number;
};

/** A usable source slice extracted from a media asset. */
export type PulseCandidate = {
  id: string;
  assetId: string;
  name: string;
  kind: "video" | "image";
  path?: string;
  thumbnail?: string | null;
  filmstrip?: string[];
  /** Start of the slice in source media seconds. */
  sourceStart: number;
  /** Length of the slice in source media seconds. */
  sourceDuration: number;
  /** Full asset duration (Infinity-safe: still images use a large constant). */
  assetDuration: number;
  sliceIndex: number;
  metadata: ShotMetadata;
  favorite: boolean;
};

export type PulseSlot = {
  index: number;
  start: number;
  duration: number;
  intensity: number;
  assetId: string;
  name: string;
  kind: "video" | "image";
  sourceStart: number;
  sourceDuration: number;
  metadata: ShotMetadata;
  score: number;
  favorite: boolean;
};

export type PulsePlan = {
  seed: number;
  preset: PulsePresetId;
  intensity: number;
  minShot: number;
  maxShot: number;
  requestedMode: GenerationMode;
  mode: ResolvedGenerationMode;
  range: PulseRange;
  /** Intervals that receive generated shots (range minus locked clip regions). */
  intervals: PulseRange[];
  lockedIntervals: PulseRange[];
  /** Sorted cut times across all intervals (for previews). */
  cuts: number[];
  slots: PulseSlot[];
  pulse: PulseCurve;
  lyrics: LyricLine[];
  candidateCount: number;
};

export type GenerateRequest = {
  seed: number;
  preset: PulsePresetId;
  intensity?: number;
  mode?: GenerationMode;
  minShot?: number;
  maxShot?: number;
  sectionIndex?: number | null;
  targetStart?: number;
  targetEnd?: number;
  media: PulseMedia[];
  lyricLines?: LyricLine[];
  metadata?: Record<string, Partial<ShotMetadata>>;
  favoriteIds?: string[];
  bannedIds?: string[];
};

export type PulseActionRequest = GenerateRequest;

export type PulseApplyDetail =
  | { action: "generate"; request: PulseActionRequest }
  | { action: "fill-gaps"; request: PulseActionRequest }
  | {
      action: "regenerate-selection";
      request: PulseActionRequest;
      selection: string[];
    }
  | { action: "toggle-lock"; clipId: string };

export type PulseVariant = {
  index: number;
  seed: number;
  plan: PulsePlan;
};
