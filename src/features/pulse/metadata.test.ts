import { describe, expect, it } from "vitest";
import {
  deriveShotMetadata,
  metadataDistance,
  scoreShotCandidate,
} from "./metadata";
import { PULSE_PRESETS } from "./presets";
import type { PulseCandidate } from "./types";

function candidate(overrides: Partial<PulseCandidate> = {}): PulseCandidate {
  return {
    id: "a:whole",
    assetId: "a",
    name: "clip.mp4",
    kind: "video",
    sourceStart: 0,
    sourceDuration: 10,
    assetDuration: 10,
    sliceIndex: 0,
    metadata: { motion: 0.5, brightness: 0.5, color: 0.5 },
    favorite: false,
    ...overrides,
  };
}

describe("shot metadata heuristics", () => {
  it("is deterministic and deterministic across slices", () => {
    const source = { id: "m1", name: "warm_sunset_scene.mp4", kind: "video" as const, duration: 20 };
    expect(deriveShotMetadata(source)).toEqual(deriveShotMetadata(source));
    const sliceA = deriveShotMetadata(source, 1, 4);
    const sliceB = deriveShotMetadata(source, 2, 4);
    expect(sliceA).not.toEqual(sliceB);
  });

  it("reads name keywords for brightness, motion and color", () => {
    const bright = deriveShotMetadata({ id: "x", name: "bright_day_sun_sky.mp4", kind: "video" });
    const dark = deriveShotMetadata({ id: "x", name: "dark_night_black.mp4", kind: "video" });
    expect(bright.brightness).toBeGreaterThan(dark.brightness);
    expect(bright.brightness).toBeGreaterThan(0.55);
    expect(dark.brightness).toBeLessThan(0.45);

    const fast = deriveShotMetadata({ id: "x", name: "fast_action_run_sport.mp4", kind: "video" });
    const slow = deriveShotMetadata({ id: "x", name: "slow_calm_tripod.mp4", kind: "video" });
    expect(fast.motion).toBeGreaterThan(slow.motion);

    const warm = deriveShotMetadata({ id: "x", name: "warm_orange_sunset.mp4", kind: "video" });
    const cool = deriveShotMetadata({ id: "x", name: "cool_blue_ice.mp4", kind: "video" });
    expect(warm.color).toBeGreaterThan(cool.color);
  });

  it("keeps stills low-motion and honors explicit overrides", () => {
    const still = deriveShotMetadata({ id: "img", name: "bright_fast_action.png", kind: "image" });
    expect(still.motion).toBeLessThan(0.2);
    const overridden = deriveShotMetadata({
      id: "img",
      name: "photo.png",
      kind: "image",
      metadata: { motion: 0.77, brightness: 0.2, color: 0.9 },
    });
    expect(overridden).toEqual({ motion: 0.77, brightness: 0.2, color: 0.9 });
  });

  it("uses scene density as a motion hint", () => {
    const calm = deriveShotMetadata({ id: "s", name: "clip.mp4", kind: "video", duration: 30, scenes: [20] });
    const busy = deriveShotMetadata({
      id: "s",
      name: "clip.mp4",
      kind: "video",
      duration: 30,
      scenes: Array.from({ length: 14 }, (_, index) => (index + 1) * 2),
    });
    expect(busy.motion).toBeGreaterThan(calm.motion + 0.1);
    expect(metadataDistance(calm, busy)).toBeGreaterThan(0);
  });

  it("scores favorites higher and repeated assets lower", () => {
    const base = candidate();
    const favorite = candidate({ favorite: true });
    const context = {
      intensity: 0.6,
      preset: PULSE_PRESETS.balanced,
      recentAssets: [],
      recentMeta: [],
      usageCount: 0,
    };
    expect(scoreShotCandidate(favorite, context)).toBeGreaterThan(
      scoreShotCandidate(base, context),
    );
    expect(
      scoreShotCandidate(base, { ...context, recentAssets: ["a"] }),
    ).toBeLessThan(scoreShotCandidate(base, context) - 3);
    expect(
      scoreShotCandidate(base, { ...context, usageCount: 3 }),
    ).toBeLessThan(scoreShotCandidate(base, context));
  });

  it("scores shots matching the energy motion target higher", () => {
    const slow = candidate({ id: "slow", assetId: "slow", metadata: { motion: 0.1, brightness: 0.3, color: 0.4 } });
    const fast = candidate({ id: "fast", assetId: "fast", metadata: { motion: 0.95, brightness: 0.8, color: 0.6 } });
    const calmCtx = {
      intensity: 0.2,
      preset: PULSE_PRESETS.calm,
      recentAssets: [],
      recentMeta: [],
      usageCount: 0,
    };
    const hypeCtx = {
      intensity: 0.9,
      preset: PULSE_PRESETS.hype,
      recentAssets: [],
      recentMeta: [],
      usageCount: 0,
    };
    expect(scoreShotCandidate(slow, calmCtx)).toBeGreaterThan(scoreShotCandidate(fast, calmCtx));
    expect(scoreShotCandidate(fast, hypeCtx)).toBeGreaterThan(scoreShotCandidate(slow, hypeCtx));
  });
});
