import { describe, expect, it } from "vitest";
import {
  BLEND_MODES,
  OVERLAY_KINDS,
  TRANSITION_TYPES,
  barDuration,
  beatDuration,
  defaultSettings,
  emptyDoc,
  gridStart,
  snapStep,
  snapTime,
  type TimelineDoc,
} from "./types";

function docWithOffset(offset: number, bpm = 120, snap: TimelineDoc["settings"]["snap"] = "1/4"): TimelineDoc {
  const doc = emptyDoc();
  doc.settings = { ...defaultSettings(), bpm, offset, snap };
  return doc;
}

describe("grid math", () => {
  it("uses the offset as the first grid line", () => {
    expect(gridStart({ ...defaultSettings(), bpm: 120, offset: 0.25 })).toBeCloseTo(0.25, 12);
    expect(gridStart({ ...defaultSettings(), bpm: 120, offset: 0 })).toBe(0);
  });

  it("wraps negative offsets to the first line at or after zero", () => {
    // 120 BPM -> 0.5 s per beat. -0.2 + 0.5 = 0.3.
    expect(gridStart({ ...defaultSettings(), bpm: 120, offset: -0.2 })).toBeCloseTo(0.3, 12);
    expect(gridStart({ ...defaultSettings(), bpm: 120, offset: -0.5 })).toBeCloseTo(0, 12);
  });

  it("keeps gridStart safe for invalid offsets", () => {
    expect(gridStart({ ...defaultSettings(), offset: Number.NaN })).toBe(0);
    expect(gridStart({ ...defaultSettings(), offset: Number.POSITIVE_INFINITY })).toBe(0);
  });

  it("derives bar length from BPM and time signature", () => {
    const settings = { ...defaultSettings(), bpm: 120, beatsPerBar: 3 };
    expect(beatDuration(settings)).toBeCloseTo(0.5, 12);
    expect(barDuration(settings)).toBeCloseTo(1.5, 12);
  });

  it("snaps times onto the offset grid", () => {
    const doc = docWithOffset(0.25);
    const options = { pxPerSecond: 100 };
    expect(snapTime(doc, 0.55, options)).toBeCloseTo(0.75, 6);
    expect(snapTime(doc, 0.2, options)).toBeCloseTo(0.25, 6);
    expect(snapTime(doc, 0.9, options)).toBeCloseTo(0.75, 6);
  });

  it("honors snap step at finer subdivisions", () => {
    const doc = docWithOffset(0.1, 120, "1/8");
    expect(snapStep(doc.settings)).toBeCloseTo(0.25, 12);
    expect(snapTime(doc, 0.36, { pxPerSecond: 100 })).toBeCloseTo(0.35, 6);
  });

  it("returns the raw time when snap is off", () => {
    const doc = docWithOffset(0.25, 120, "off");
    expect(snapTime(doc, 0.913, { pxPerSecond: 100 })).toBe(0.913);
  });
});

describe("timeline display labels", () => {
  it("keeps stable values with Russian labels", () => {
    expect(BLEND_MODES.map((mode) => mode.value)).toEqual([
      "normal",
      "multiply",
      "screen",
      "overlay",
      "soft-light",
      "lighten",
      "darken",
      "add",
    ]);
    expect(BLEND_MODES[0].label).toBe("Обычный");
    expect(TRANSITION_TYPES.map((type) => type.value)).toEqual([
      "crossfade",
      "dip-black",
      "dip-white",
      "glitch",
      "slide",
      "zoom",
      "whip",
    ]);
    expect(TRANSITION_TYPES[0].label).toBe("Кроссфейд");
    expect(TRANSITION_TYPES.find((type) => type.value === "whip")?.label).toBe(
      "Резкая панорама",
    );
    expect(OVERLAY_KINDS.map((kind) => kind.value)).toEqual([
      "grain",
      "light-leak",
      "vhs",
      "glitch",
    ]);
    expect(OVERLAY_KINDS.find((kind) => kind.value === "grain")?.label).toBe("Зерно");
  });
});
