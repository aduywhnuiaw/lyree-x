import { describe, expect, it } from "vitest";
import { emptyDoc, type TimelineDoc, type TimelineEffect } from "../timeline/types";
import {
  blendModeToComposite,
  colorBasicsFilter,
  computeFitSize,
  layoutWords,
  wrapTextLines,
} from "./compositor";
import {
  glitchSlices,
  hashOverlayId,
  mulberry32,
  overlayEnvelope,
  resolveActiveOverlays,
} from "./overlays";
import { transitionDrawParams, transitionProgressAt } from "./transitions";

describe("compositor pure layout helpers", () => {
  it("computes cover and contain destination sizes", () => {
    expect(computeFitSize(1920, 1080, 1920, 1080, "cover")).toEqual({ width: 1920, height: 1080 });
    expect(computeFitSize(1280, 720, 1920, 1080, "contain")).toEqual({ width: 1920, height: 1080 });
    const portrait = computeFitSize(1080, 1920, 1920, 1080, "contain");
    expect(portrait.width).toBeCloseTo(607.5, 6);
    expect(portrait.height).toBeCloseTo(1080, 6);
    const cover = computeFitSize(1080, 1920, 1920, 1080, "cover");
    expect(cover.width).toBeCloseTo(1920, 6);
    expect(cover.height).toBeCloseTo(3413.333333, 4);
    expect(computeFitSize(0, 100, 1920, 1080, "cover")).toEqual({ width: 0, height: 0 });
  });

  it("wraps text to max width and keeps explicit line breaks", () => {
    const measure = (value: string) => value.length * 10;
    expect(wrapTextLines("Я так хочу бегать по краю", 100, measure)).toEqual([
      "Я так хочу",
      "бегать по",
      "краю",
    ]);
    expect(wrapTextLines("Первая\nВторая строка", 100, measure)).toEqual([
      "Первая",
      "Вторая",
      "строка",
    ]);
    expect(wrapTextLines("   \n  ", 100, measure)).toEqual([]);
    // A single word wider than maxWidth still occupies its own line.
    expect(wrapTextLines("Оченьдлинноеслово тут", 50, measure)).toEqual([
      "Оченьдлинноеслово",
      "тут",
    ]);
  });

  it("maps Stage 9 blend modes and color basics", () => {
    expect(blendModeToComposite("normal")).toBe("source-over");
    expect(blendModeToComposite("multiply")).toBe("multiply");
    expect(blendModeToComposite("add")).toBe("lighter");
    expect(blendModeToComposite("soft-light")).toBe("soft-light");
    expect(colorBasicsFilter({ brightness: 0, contrast: 0, saturation: 0, tint: 0 })).toBe("");
    expect(
      colorBasicsFilter({ brightness: 20, contrast: -10, saturation: 50, tint: 10 }),
    ).toBe("brightness(1.200) contrast(0.900) saturate(1.500) hue-rotate(6.0deg)");
  });

  it("lays words out into centered lines with space gaps", () => {
    const measure = (value: string) => value.length * 10;
    const words = [
      { text: "Я", start: 0, end: 1 },
      { text: "ТАК", start: 1, end: 2 },
      { text: "ХОЧУ", start: 2, end: 3 },
      { text: "БЕГАТЬ", start: 3, end: 4 },
    ];
    const lines = layoutWords(words, 100, measure, 10);
    expect(lines).toHaveLength(2);
    expect(lines[0].width).toBe(10 + 10 + 30 + 10 + 40); // Я + gap + ТАК + gap + ХОЧУ = 100
    expect(lines[0].items.map((item) => [item.wordIndex, item.x])).toEqual([
      [0, 0],
      [1, 20],
      [2, 60],
    ]);
    expect(lines[1].items).toEqual([{ wordIndex: 3, text: "БЕГАТЬ", x: 0, width: 60 }]);
  });
});

describe("FX-lane overlay helpers", () => {
  function fx(partial: Partial<TimelineEffect> & Pick<TimelineEffect, "id" | "kind">): TimelineEffect {
    return {
      start: 0,
      duration: 4,
      intensity: 0.5,
      enabled: true,
      ...partial,
    };
  }

  function overlayDoc(effects: TimelineEffect[]): TimelineDoc {
    const doc = emptyDoc();
    doc.effects = effects;
    return doc;
  }

  it("selects enabled blocks inside the half-open [start, start+duration) window", () => {
    const doc = overlayDoc([
      fx({ id: "grain-1", kind: "grain", start: 1, duration: 2, intensity: 0.4 }),
      fx({ id: "vhs-off", kind: "vhs", start: 0, duration: 5, enabled: false }),
      fx({ id: "leak", kind: "light-leak", start: 0, duration: 2, intensity: 1.75 }),
      fx({ id: "glitch", kind: "glitch", start: 4, duration: 1, intensity: -1 }),
    ]);
    expect(resolveActiveOverlays(doc, -0.5)).toEqual([]);
    expect(resolveActiveOverlays(doc, 0).map((item) => item.id)).toEqual(["leak"]);
    expect(resolveActiveOverlays(doc, 1).map((item) => item.id)).toEqual(["grain-1", "leak"]);
    // Exact start is included; local time/progress are 0 and edge fade starts at 0.
    const atStart = resolveActiveOverlays(doc, 1).find((item) => item.id === "grain-1")!;
    expect(atStart.localTime).toBe(0);
    expect(atStart.progress).toBe(0);
    expect(atStart.alpha).toBe(0);
    expect(atStart.intensity).toBeCloseTo(0.4, 9);
    // Mid-block: full envelope, alpha == intensity.
    const mid = resolveActiveOverlays(doc, 2)[0];
    expect(mid.id).toBe("grain-1");
    expect(mid.progress).toBeCloseTo(0.5, 9);
    expect(mid.alpha).toBeCloseTo(0.4, 9);
    // End is exclusive.
    expect(resolveActiveOverlays(doc, 2.999)[0].id).toBe("grain-1");
    expect(resolveActiveOverlays(doc, 3)).toEqual([]);
    expect(resolveActiveOverlays(doc, 4)).toEqual([]);
  });

  it("clamps intensity, falls back to default intensity and drops zero-length/invalid blocks", () => {
    const doc = overlayDoc([
      fx({ id: "clamped", kind: "grain", start: 0, duration: 2, intensity: 4 }),
      fx({ id: "bad-kind", kind: "sparkle" as never, start: 0, duration: 2 }),
      fx({ id: "zero", kind: "vhs", start: 0, duration: 0 }),
      fx({ id: "negative", kind: "vhs", start: 0, duration: 2, intensity: -0.5 }),
      fx({ id: "defaulted", kind: "glitch", start: 0, duration: 2, intensity: Number.NaN }),
    ]);
    const active = resolveActiveOverlays(doc, 1);
    expect(active.map((item) => item.id)).toEqual(["clamped", "defaulted"]);
    expect(active[0].intensity).toBe(1);
    expect(active[1].intensity).toBe(0.5);
  });

  it("fades overlay envelope at block edges and reports zero outside", () => {
    const effect = fx({ id: "e", kind: "grain", start: 2, duration: 2 });
    expect(overlayEnvelope(effect, 1.99)).toBe(0);
    expect(overlayEnvelope(effect, 2)).toBe(0);
    expect(overlayEnvelope(effect, 2.06)).toBeCloseTo(0.5, 6);
    expect(overlayEnvelope(effect, 3)).toBe(1);
    expect(overlayEnvelope(effect, 3.94)).toBeCloseTo(0.5, 6);
    expect(overlayEnvelope(effect, 4)).toBe(0);
  });

  it("produces deterministic bounded glitch slices and RNG values", () => {
    const first = glitchSlices(12345, 0.8, 6);
    expect(first).toEqual(glitchSlices(12345, 0.8, 6));
    expect(first).toHaveLength(6);
    for (const slice of first) {
      expect(slice.y).toBeGreaterThanOrEqual(0);
      expect(slice.y).toBeLessThanOrEqual(1);
      expect(slice.height).toBeGreaterThan(0);
      expect(slice.y + slice.height).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(slice.dx)).toBeLessThanOrEqual(0.1);
      expect(slice.alpha).toBeGreaterThanOrEqual(0);
      expect(slice.alpha).toBeLessThanOrEqual(1);
    }
    expect(first).not.toEqual(glitchSlices(54321, 0.8, 6));
    expect(hashOverlayId("grain")).toBe(hashOverlayId("grain"));
    expect(hashOverlayId("grain")).not.toBe(hashOverlayId("vhs"));
    const rng = mulberry32(7);
    const values = [rng(), rng(), rng()];
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(values).toEqual([mulberry32(7)(), ...(() => {
      const next = mulberry32(7);
      next();
      return [next(), next()];
    })()]);
  });
});

describe("transition helpers", () => {
  it("maps timestamps to clamped progress with half-open boundaries", () => {
    expect(transitionProgressAt(1.99, 2, 1)).toBeNull();
    expect(transitionProgressAt(2, 2, 1)).toBe(0);
    expect(transitionProgressAt(2.25, 2, 1)).toBeCloseTo(0.25, 9);
    expect(transitionProgressAt(2.5, 2, 1)).toBeCloseTo(0.5, 9);
    expect(transitionProgressAt(3, 2, 1)).toBe(1);
    expect(transitionProgressAt(4, 2, 1)).toBe(1);
    expect(transitionProgressAt(2.5, 2, 0)).toBeNull();
    expect(transitionProgressAt(Number.NaN, 2, 1)).toBeNull();
  });

  it("maps crossfade and unsupported types to a fade", () => {
    expect(transitionDrawParams("crossfade", -1)).toMatchObject({
      type: "crossfade",
      progress: 0,
      fromAlpha: 1,
      toAlpha: 0,
      dipColor: null,
    });
    expect(transitionDrawParams("crossfade", 0.5)).toMatchObject({
      fromAlpha: 1,
      toAlpha: 0.5,
      dipColor: null,
    });
    expect(transitionDrawParams("crossfade", 2)).toMatchObject({ progress: 1, toAlpha: 1 });
    expect(transitionDrawParams("mystery", 0.4)).toMatchObject({
      type: "crossfade",
      progress: 0.4,
      fromAlpha: 1,
      toAlpha: 0.4,
    });
  });

  it("maps dip-black and dip-white through peak at 50%", () => {
    expect(transitionDrawParams("dip-black", 0.25)).toMatchObject({
      dipColor: "#000000",
      dipAlpha: 0.5,
      fromAlpha: 1,
      toAlpha: 0,
    });
    expect(transitionDrawParams("dip-black", 0.5)).toMatchObject({
      dipColor: "#000000",
      dipAlpha: 1,
      fromAlpha: 0,
      toAlpha: 1,
    });
    expect(transitionDrawParams("dip-white", 0.75)).toMatchObject({
      dipColor: "#ffffff",
      dipAlpha: 0.5,
      fromAlpha: 0,
      toAlpha: 1,
    });
    expect(transitionDrawParams("dip-white", 1)).toMatchObject({
      dipColor: "#ffffff",
      dipAlpha: 0,
      toAlpha: 1,
      fromAlpha: 0,
    });
  });

  it("maps motion transitions (slide, zoom, whip) and glitch", () => {
    const slide = transitionDrawParams("slide", 0.5);
    expect(slide.fromOffsetX).toBeCloseTo(-0.5, 9);
    expect(slide.toOffsetX).toBeCloseTo(0.5, 9);
    expect(slide.toAlpha).toBe(1);

    const zoom = transitionDrawParams("zoom", 0.5);
    expect(zoom.toAlpha).toBeCloseTo(0.5, 9);
    expect(zoom.fromScale).toBeGreaterThan(1);
    expect(zoom.toScale).toBeLessThan(1);

    const whip = transitionDrawParams("whip", 0);
    expect(whip.toOffsetX).toBeCloseTo(1.15, 9);
    expect(whip.fromOffsetX).toBe(0);

    const glitch = transitionDrawParams("glitch", 0.5);
    expect(glitch.glitch).toBe(true);
    expect(glitch.toAlpha).toBeCloseTo(0.5, 9);
  });
});
