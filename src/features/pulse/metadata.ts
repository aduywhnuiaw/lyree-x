import { hashString } from "./random";
import type { PulseCandidate, PulseMedia, PulsePreset, ShotMetadata } from "./types";

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round4 = (value: number) => Math.round(value * 10000) / 10000;

const MOTION_HIGH = [
  "fast", "action", "run", "dance", "drive", "sport", "jump", "race", "dynamic",
  "skate", "fly", "drift", "fight", "gym", "party", "бег", "танец", "драйв",
  "экшн", "спорт", "прыг", "движ", "вечерин",
];
const MOTION_LOW = [
  "slow", "calm", "still", "static", "tripod", "sleep", "quiet", "soft", "portrait",
  "медлен", "спокой", "статич", "тих", "портрет",
];
const BRIGHT_HIGH = [
  "bright", "light", "day", "sun", "white", "snow", "sky", "sunny", "neon",
  "свет", "день", "солн", "бел", "ярк", "небо",
];
const BRIGHT_LOW = [
  "dark", "night", "black", "shadow", "dim", "low", "noir", "dusk",
  "ночь", "темн", "тень", "мрак", "чёрн", "черн",
];
const COLOR_WARM = [
  "warm", "orange", "red", "sunset", "gold", "fire", "autumn", "yellow", "amber",
  "тепл", "оранж", "красн", "закат", "золот", "огн", "жёлт", "желт",
];
const COLOR_COOL = [
  "cool", "blue", "cold", "teal", "cyan", "ice", "winter", "water", "moon",
  "син", "голуб", "холод", "зим", "лёд", "лед", "вод", "лун",
];

function byte(hash: number, index: number): number {
  return ((hash >>> ((index % 4) * 8)) & 0xff) / 255;
}

function includesAny(text: string, words: string[]): boolean {
  for (const word of words) {
    if (text.includes(word)) {
      return true;
    }
  }
  return false;
}

function readOverride(
  value: Partial<ShotMetadata> | undefined,
  key: keyof ShotMetadata,
): number | null {
  if (!value) {
    return null;
  }
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return null;
  }
  return clamp01(raw);
}

export type MetadataSource = Pick<
  PulseMedia,
  "id" | "name" | "kind" | "duration" | "scenes" | "metadata"
>;

/**
 * Deterministic heuristic shot metadata derived from the fields we actually
 * have in Stage 2 media (name, kind, duration, scenes) plus optional explicit
 * overrides from `media.metadata` or future analysis fields.
 */
export function deriveShotMetadata(
  media: MetadataSource,
  sliceIndex = 0,
  sliceCount = 1,
): ShotMetadata {
  const name = `${media.name ?? ""} ${media.id ?? ""}`.toLowerCase();
  const key = `${media.id ?? ""}:${media.name ?? ""}`;
  const hashA = hashString(key);
  const hashB = hashString(`${key}:b`);

  let motion = 0.2 + 0.6 * byte(hashA, 0);
  let brightness = 0.2 + 0.6 * byte(hashA, 1);
  let color = 0.15 + 0.7 * byte(hashB, 0);

  if (includesAny(name, MOTION_HIGH)) {
    motion += 0.25;
  }
  if (includesAny(name, MOTION_LOW)) {
    motion -= 0.22;
  }
  if (includesAny(name, BRIGHT_HIGH)) {
    brightness += 0.24;
  }
  if (includesAny(name, BRIGHT_LOW)) {
    brightness -= 0.26;
  }
  if (includesAny(name, COLOR_WARM)) {
    color += 0.24;
  }
  if (includesAny(name, COLOR_COOL)) {
    color -= 0.24;
  }

  if (media.kind === "image") {
    // Stills are held frames: nearly zero motion regardless of naming.
    motion = 0.06 + 0.08 * byte(hashA, 2);
  } else {
    const duration = typeof media.duration === "number" && media.duration > 0 ? media.duration : 0;
    const scenes = Array.isArray(media.scenes) ? media.scenes.length : 0;
    if (duration > 0 && scenes > 0) {
      const sceneRate = scenes / duration; // cuts per second
      motion = motion * 0.55 + clamp01(sceneRate * 2.2) * 0.45;
    }
  }

  if (sliceCount > 1) {
    const sliceHash = hashString(`${key}:slice:${sliceIndex}`);
    brightness += (byte(sliceHash, 0) - 0.5) * 0.22;
    color += (byte(sliceHash, 1) - 0.5) * 0.28;
    motion += (byte(sliceHash, 2) - 0.5) * 0.14;
  }

  const metadata: ShotMetadata = {
    motion: clamp01(motion),
    brightness: clamp01(brightness),
    color: clamp01(color),
  };

  for (const field of ["motion", "brightness", "color"] as const) {
    const override = readOverride(media.metadata, field);
    if (override !== null) {
      metadata[field] = override;
    }
  }

  return {
    motion: round4(metadata.motion),
    brightness: round4(metadata.brightness),
    color: round4(metadata.color),
  };
}

export function metadataDistance(a: ShotMetadata, b: ShotMetadata): number {
  return (
    (Math.abs(a.motion - b.motion) +
      Math.abs(a.brightness - b.brightness) +
      Math.abs(a.color - b.color)) /
    3
  );
}

export type ScoreContext = {
  intensity: number;
  preset: PulsePreset;
  /** Most recent asset ids, newest last (at most 2 used). */
  recentAssets: string[];
  /** Metadata of recent shots, newest last (at most 2 used). */
  recentMeta: ShotMetadata[];
  /** How many times this asset was already used in the plan. */
  usageCount: number;
};

/**
 * Deterministic shot scoring: energy→motion/brightness/color targets,
 * color/brightness diversity against recent shots, favorite bonus and
 * repeat penalties. Seed variation is added by the caller as a jitter term.
 */
export function scoreShotCandidate(candidate: PulseCandidate, context: ScoreContext): number {
  const { preset, intensity } = context;
  const motionTarget = clamp01(0.15 + 0.85 * intensity);
  const brightnessTarget = clamp01(0.3 + 0.45 * intensity);
  const colorTarget = clamp01(0.35 + 0.35 * intensity);

  let score = 0;
  score +=
    1.7 *
    (0.6 + 0.4 * preset.motionBias) *
    (1 - Math.abs(candidate.metadata.motion - motionTarget));
  score +=
    1.0 *
    (0.6 + 0.4 * preset.brightnessBias) *
    (1 - Math.abs(candidate.metadata.brightness - brightnessTarget));
  score +=
    0.8 *
    preset.colorBias *
    (1 - Math.abs(candidate.metadata.color - colorTarget));

  for (let index = 0; index < context.recentMeta.length; index += 1) {
    const recent = context.recentMeta[context.recentMeta.length - 1 - index];
    const weight = index === 0 ? 1 : 0.45;
    score +=
      preset.diversityWeight *
      weight *
      (0.55 * Math.abs(candidate.metadata.color - recent.color) +
        0.25 * Math.abs(candidate.metadata.brightness - recent.brightness) +
        0.2 * Math.abs(candidate.metadata.motion - recent.motion));
  }

  const recentAssets = context.recentAssets;
  const newest = recentAssets[recentAssets.length - 1];
  const second = recentAssets[recentAssets.length - 2];
  if (newest === candidate.assetId) {
    score -= 5;
  } else if (second === candidate.assetId) {
    score -= 1.2;
  }

  score -= 0.3 * context.usageCount;

  if (candidate.favorite) {
    score += 0.4 + 0.9 * preset.favoriteWeight;
  }

  return score;
}
