import { describe, expect, it } from "vitest";
import {
  PULSE_PRESET_LIST,
  PULSE_PRESETS,
  buildPulseCurve,
  samplePulse,
} from "./presets";
import type { PulseAnalysisLike } from "./presets";

const analysis: PulseAnalysisLike = {
  duration: 8,
  energy: Array.from({ length: 16 }, (_, index) => ({
    time: index * 0.5,
    rms: index < 8 ? 0.1 : 0.7,
  })),
};

describe("pulse presets and curve", () => {
  it("orders presets from calm to hype", () => {
    expect(PULSE_PRESET_LIST.map((preset) => preset.id)).toEqual([
      "calm",
      "balanced",
      "hype",
    ]);
    expect(PULSE_PRESETS.calm.intensity).toBeLessThan(PULSE_PRESETS.balanced.intensity);
    expect(PULSE_PRESETS.balanced.intensity).toBeLessThan(PULSE_PRESETS.hype.intensity);
    expect(PULSE_PRESETS.calm.minShot).toBeGreaterThan(PULSE_PRESETS.hype.minShot);
    expect(PULSE_PRESETS.calm.maxShot).toBeGreaterThan(PULSE_PRESETS.hype.maxShot);
  });

  it("keeps stable ids with Russian display labels", () => {
    expect(PULSE_PRESET_LIST.map((preset) => preset.id)).toEqual(["calm", "balanced", "hype"]);
    expect(PULSE_PRESET_LIST.map((preset) => preset.label)).toEqual([
      "Спокойно",
      "Баланс",
      "Энергия",
    ]);
  });

  it("builds a curve tied to energy frames", () => {
    const curve = buildPulseCurve(analysis, "balanced", 0.6);
    expect(curve.timeBase).toBe("media");
    expect(curve.points.length).toBeGreaterThan(4);
    const quiet = samplePulse(curve, 1);
    const loud = samplePulse(curve, 6);
    expect(loud).toBeGreaterThan(quiet + 0.15);
    expect(curve.points.every((point) => point.value >= 0 && point.value <= 1)).toBe(true);
    // Deterministic.
    expect(buildPulseCurve(analysis, "balanced", 0.6)).toEqual(curve);
  });

  it("caps curve points for long analyses", () => {
    const longAnalysis: PulseAnalysisLike = {
      duration: 600,
      energy: Array.from({ length: 4000 }, (_, index) => ({
        time: index * 0.05,
        rms: 0.2 + 0.5 * Math.abs(Math.sin(index / 20)),
      })),
    };
    const curve = buildPulseCurve(longAnalysis, "hype", 0.86);
    expect(curve.points.length).toBeLessThanOrEqual(301);
    expect(curve.points[0].time).toBe(0);
    expect(curve.points[curve.points.length - 1].time).toBeCloseTo(199.95, 2);
  });

  it("falls back to a deterministic preset shape in timeline time", () => {
    const a = buildPulseCurve(null, "calm", undefined, { start: 5, end: 25 });
    const b = buildPulseCurve(null, "calm", undefined, { start: 5, end: 25 });
    expect(a).toEqual(b);
    expect(a.timeBase).toBe("timeline");
    expect(a.points[0].time).toBe(5);
    expect(a.points[a.points.length - 1].time).toBe(25);
    expect(a.points.every((point) => point.value >= 0 && point.value <= 1)).toBe(true);
  });

  it("samples between points linearly and clamps at edges", () => {
    const curve = buildPulseCurve(analysis, "hype", 0.9);
    expect(samplePulse(curve, -5)).toBe(curve.points[0].value);
    expect(samplePulse(curve, 99)).toBe(curve.points[curve.points.length - 1].value);
    const first = curve.points[0];
    const second = curve.points[1];
    const middle = samplePulse(curve, (first.time + second.time) / 2);
    expect(middle).toBeCloseTo((first.value + second.value) / 2, 5);
  });
});
