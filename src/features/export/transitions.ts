import type { Clip, TransitionType } from "../timeline/types";

/** Clamp transition progress mapping for a half-open blend window. */
export function transitionProgressAt(
  time: number,
  blendStart: number,
  duration: number,
): number | null {
  if (!Number.isFinite(time) || !Number.isFinite(blendStart) || !Number.isFinite(duration)) {
    return null;
  }
  if (duration <= 0) {
    return null;
  }
  if (time < blendStart - 1e-9) {
    return null;
  }
  if (time >= blendStart + duration - 1e-9) {
    return 1;
  }
  return Math.max(0, Math.min(1, (time - blendStart) / duration));
}

export type TransitionDrawParams = {
  type: TransitionType;
  progress: number;
  /** Multiplier applied to the outgoing clip's own opacity. */
  fromAlpha: number;
  /** Multiplier applied to the incoming clip's own opacity. */
  toAlpha: number;
  /** Full-frame dip colour overlay (`#000000`, `#ffffff`) or null. */
  dipColor: string | null;
  /** Opacity of the dip colour overlay 0..1. */
  dipAlpha: number;
  /** Outgoing clip horizontal translation as a fraction of frame width. */
  fromOffsetX: number;
  /** Incoming clip horizontal translation as a fraction of frame width. */
  toOffsetX: number;
  fromScale: number;
  toScale: number;
  /** Enables RGB glitch bars for the `glitch` transition. */
  glitch: boolean;
};

const CROSSFADE: TransitionDrawParams = {
  type: "crossfade",
  progress: 0,
  fromAlpha: 1,
  toAlpha: 0,
  dipColor: null,
  dipAlpha: 0,
  fromOffsetX: 0,
  toOffsetX: 0,
  fromScale: 1,
  toScale: 1,
  glitch: false,
};

function progressOf(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Best-effort Canvas2D parameters for each Stage 9 transition type. Unknown
 * types fall back to a linear crossfade (sensible fade for unsupported
 * transitions).
 */
export function transitionDrawParams(
  type: TransitionType | string,
  rawProgress: number,
): TransitionDrawParams {
  const p = progressOf(rawProgress);
  switch (type) {
    case "crossfade":
      return { ...CROSSFADE, type: "crossfade", progress: p, toAlpha: p };
    case "dip-black":
    case "dip-white": {
      const dip = type === "dip-black" ? "#000000" : "#ffffff";
      if (p < 0.5) {
        return {
          ...CROSSFADE,
          type,
          progress: p,
          fromAlpha: 1,
          toAlpha: 0,
          dipColor: dip,
          dipAlpha: 2 * p,
        };
      }
      return {
        ...CROSSFADE,
        type,
        progress: p,
        fromAlpha: 0,
        toAlpha: 1,
        dipColor: dip,
        dipAlpha: 2 * (1 - p),
      };
    }
    case "slide":
      return {
        ...CROSSFADE,
        type: "slide",
        progress: p,
        fromOffsetX: p === 0 ? 0 : -p,
        toOffsetX: 1 - p,
        toAlpha: 1,
      };
    case "whip":
      return {
        ...CROSSFADE,
        type: "whip",
        progress: p,
        fromOffsetX: p === 0 ? 0 : -1.15 * p,
        toOffsetX: 1.15 * (1 - p),
        fromAlpha: 1 - 0.25 * p,
        toAlpha: 0.75 + 0.25 * p,
      };
    case "zoom":
      return {
        ...CROSSFADE,
        type: "zoom",
        progress: p,
        toAlpha: p,
        fromScale: 1 + 0.18 * p,
        toScale: 0.82 + 0.18 * p,
      };
    case "glitch":
      return {
        ...CROSSFADE,
        type: "glitch",
        progress: p,
        toAlpha: p,
        glitch: true,
      };
    default:
      return { ...CROSSFADE, type: "crossfade", progress: p, toAlpha: p };
  }
}

export type TransitionPair = {
  from: Clip;
  to: Clip;
  type: TransitionType;
  /** 0..1 blend progress; 1 means the incoming clip is fully shown. */
  progress: number;
  blendStart: number;
  blendEnd: number;
  overlapEnd: number;
};

const TRANSITION_TYPES: readonly TransitionType[] = [
  "crossfade",
  "dip-black",
  "dip-white",
  "glitch",
  "slide",
  "zoom",
  "whip",
];

export function resolveTransitionType(value: unknown): TransitionType {
  return typeof value === "string" && (TRANSITION_TYPES as readonly string[]).includes(value)
    ? (value as TransitionType)
    : "crossfade";
}
