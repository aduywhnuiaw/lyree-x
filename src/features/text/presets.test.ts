import { describe, expect, it } from "vitest";
import {
  BUILT_IN_PRESETS,
  PRESET_FILE_KIND,
  PRESET_FILE_VERSION,
  applyStylePatch,
  baseStyle,
  cloneStyle,
  getBuiltInPreset,
  parsePresetFile,
  sanitizeStyle,
  serializePresetFile,
  slugifyPresetName,
  uniquePresetId,
} from "./presets";
import { TEXT_ANIMATIONS } from "./types";

describe("built-in presets", () => {
  it("has unique ids and covers reference, karaoke, clean and handwritten styles", () => {
    const ids = BUILT_IN_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BUILT_IN_PRESETS.filter((preset) => preset.category === "reference").length).toBeGreaterThanOrEqual(3);
    expect(ids).toContain("karaoke");
    expect(ids).toContain("clean");
    expect(ids).toContain("handwritten");
    const animations = new Set(BUILT_IN_PRESETS.map((preset) => preset.animation));
    expect(animations.has("karaoke")).toBe(true);
    expect(animations.has("fade")).toBe(true);
    expect(animations.has("bounce")).toBe(true);
    expect(animations.has("pop")).toBe(true);
    expect(animations.has("slide")).toBe(true);
    expect(animations.has("glitch")).toBe(true);
    expect(animations.has("typewriter")).toBe(true);
  });

  it("stays inside sanitize invariants and valid ranges", () => {
    const validAnimations = new Set(TEXT_ANIMATIONS.map((item) => item.value));
    for (const preset of BUILT_IN_PRESETS) {
      expect(sanitizeStyle(preset)).toEqual(preset);
      expect(validAnimations.has(preset.animation)).toBe(true);
      expect(preset.positionX).toBeGreaterThanOrEqual(0);
      expect(preset.positionX).toBeLessThanOrEqual(100);
      expect(preset.positionY).toBeGreaterThanOrEqual(0);
      expect(preset.positionY).toBeLessThanOrEqual(100);
      expect(preset.fontFamily.length).toBeGreaterThan(0);
      expect(preset.name.length).toBeGreaterThan(0);
    }
  });

  it("returns cloned presets so edits never mutate the catalog", () => {
    const first = getBuiltInPreset("ref-kinetic");
    expect(first).toBeDefined();
    first!.name = "Changed";
    first!.fill.color = "#000000";
    first!.wordOverrides.push({ word: "x" });
    const second = getBuiltInPreset("ref-kinetic");
    expect(second?.name).toBe("Kinetic Stack");
    expect(second?.fill.color).not.toBe("#000000");
    expect(second?.wordOverrides).toHaveLength(1);
    expect(getBuiltInPreset("missing")).toBeUndefined();
  });

  it("clones deeply", () => {
    const source = baseStyle();
    const copy = cloneStyle(source);
    copy.fill.gradient.from = "#123456";
    copy.stroke.width = 99;
    copy.wordOverrides.push({ word: "a", color: "#ffffff" });
    expect(source.fill.gradient.from).not.toBe("#123456");
    expect(source.stroke.width).not.toBe(99);
    expect(source.wordOverrides).toHaveLength(0);
  });
});

describe("applyStylePatch", () => {
  it("merges nested blocks immutably", () => {
    const original = baseStyle();
    const patched = applyStylePatch(original, {
      fontSize: 80,
      fill: { color: "#112233", gradient: { enabled: true, angle: 45 } },
      glow: { enabled: true },
      shadow: { blur: 12 },
      wordOverrides: [{ word: "хочу", color: "#b79be0" }],
    });
    expect(patched.fontSize).toBe(80);
    expect(patched.fill.color).toBe("#112233");
    expect(patched.fill.gradient.enabled).toBe(true);
    expect(patched.fill.gradient.angle).toBe(45);
    expect(patched.fill.gradient.from).toBe(original.fill.gradient.from);
    expect(patched.glow.enabled).toBe(true);
    expect(patched.glow.color).toBe(original.glow.color);
    expect(patched.shadow.blur).toBe(12);
    expect(patched.shadow.opacity).toBe(original.shadow.opacity);
    expect(patched.wordOverrides).toHaveLength(1);
    expect(original.fontSize).not.toBe(80);
    expect(original.fill.gradient.enabled).toBe(false);
    expect(original.wordOverrides).toHaveLength(0);
  });

  it("keeps activeFill isolated from fill patches", () => {
    const original = baseStyle();
    const patched = applyStylePatch(original, { fill: { color: "#abcdef" } });
    expect(patched.activeFill.color).toBe(original.activeFill.color);
  });
});

describe("sanitizeStyle", () => {
  it("falls back to base defaults for garbage input", () => {
    expect(sanitizeStyle(null)).toEqual(baseStyle());
    expect(sanitizeStyle("nope")).toEqual(baseStyle());
    expect(sanitizeStyle([1, 2, 3])).toEqual(baseStyle());
  });

  it("clamps numbers, validates enums and colors", () => {
    const sanitized = sanitizeStyle({
      positionX: 999,
      positionY: -50,
      fontSize: 5000,
      fontWeight: 50,
      letterSpacing: 9,
      lineHeight: 0.1,
      maxWidth: 5,
      rotation: 120,
      animation: "explode",
      alignment: "justify",
      karaokeMode: "melt",
      animationDuration: 99,
      leadIn: -3,
      leadOut: 99,
      fill: { color: "red; background:url(x)", gradient: { from: "rgb(1, 2, 3)" } },
      stroke: { width: 200 },
      shadow: { opacity: 4, blur: -10 },
      glow: { strength: 9 },
      category: "hacked",
    });
    expect(sanitized.positionX).toBe(100);
    expect(sanitized.positionY).toBe(0);
    expect(sanitized.fontSize).toBe(400);
    expect(sanitized.fontWeight).toBe(100);
    expect(sanitized.letterSpacing).toBe(0.6);
    expect(sanitized.lineHeight).toBe(0.7);
    expect(sanitized.maxWidth).toBe(20);
    expect(sanitized.rotation).toBe(45);
    expect(sanitized.animation).toBe("pop");
    expect(sanitized.alignment).toBe("center");
    expect(sanitized.karaokeMode).toBe("wipe");
    expect(sanitized.animationDuration).toBe(3);
    expect(sanitized.leadIn).toBe(0);
    expect(sanitized.leadOut).toBe(3);
    expect(sanitized.fill.color).toBe(baseStyle().fill.color);
    expect(sanitized.fill.gradient.from).toBe("rgb(1, 2, 3)");
    expect(sanitized.stroke.width).toBe(16);
    expect(sanitized.shadow.opacity).toBe(1);
    expect(sanitized.shadow.blur).toBe(0);
    expect(sanitized.glow.strength).toBe(1);
    expect(sanitized.category).toBe("custom");
  });

  it("sanitizes word overrides and drops malformed entries", () => {
    const sanitized = sanitizeStyle({
      wordOverrides: [
        { word: "  хочу ", color: "#b79be0", scale: 99, weight: 5000, rotation: -100 },
        { word: "", color: "#ffffff" },
        null,
        "bad",
        { word: "так", color: "nope", activeColor: "#112233", scale: 0.2 },
      ],
    });
    expect(sanitized.wordOverrides).toHaveLength(2);
    expect(sanitized.wordOverrides[0]).toEqual({
      word: "хочу",
      color: "#b79be0",
      scale: 2.5,
      weight: 900,
      rotation: -45,
    });
    expect(sanitized.wordOverrides[1]?.activeColor).toBe("#112233");
    expect(sanitized.wordOverrides[1]?.color).toBeUndefined();
  });

  it("drops unknown fields", () => {
    const sanitized = sanitizeStyle({ ...baseStyle(), evil: "<script>", fontFamily: "" });
    expect((sanitized as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(sanitized.fontFamily).toBe(baseStyle().fontFamily);
  });
});

describe("preset serialization", () => {
  const sample = {
    ...getBuiltInPreset("karaoke")!,
    id: "custom-karaoke-test",
    name: "Мой караоке",
    category: "custom" as const,
  };

  it("writes a versioned envelope and round-trips", () => {
    const json = serializePresetFile(sample);
    const raw = JSON.parse(json) as Record<string, unknown>;
    expect(raw.kind).toBe(PRESET_FILE_KIND);
    expect(raw.version).toBe(PRESET_FILE_VERSION);
    expect(typeof raw.exportedAt).toBe("string");
    expect(raw.preset).toBeTruthy();

    const parsed = parsePresetFile(json);
    expect(parsed).toEqual(sample);
  });

  it("accepts a bare style object", () => {
    const bare = { ...sample, id: "whatever" };
    const parsed = parsePresetFile(JSON.stringify(bare));
    expect(parsed.id).toBe("custom-мой-караоке");
    expect(parsed.category).toBe("custom");
    expect(parsed.fill).toEqual(sample.fill);
  });

  it("converts imported built-in ids into custom ids", () => {
    const parsed = parsePresetFile({
      kind: PRESET_FILE_KIND,
      version: 1,
      preset: { ...getBuiltInPreset("clean")!, name: "Clean copy" },
    });
    expect(parsed.id.startsWith("custom-")).toBe(true);
    expect(parsed.category).toBe("custom");
  });

  it("rejects broken or foreign files with Russian errors", () => {
    expect(() => parsePresetFile("{not json")).toThrow(/JSON/);
    expect(() => parsePresetFile("[]")).toThrow();
    expect(() => parsePresetFile({ kind: "other.app", version: 1, preset: sample })).toThrow(/Lyree X/);
    expect(() =>
      parsePresetFile({ kind: PRESET_FILE_KIND, version: PRESET_FILE_VERSION + 1, preset: sample }),
    ).toThrow(/не поддерживается/);
    expect(() => parsePresetFile({ kind: PRESET_FILE_KIND, version: 1, preset: null })).toThrow();
    expect(() => parsePresetFile({ hello: "world" })).toThrow(/настроек текста/);
  });

  it("slugifies Cyrillic names and keeps custom ids unique", () => {
    expect(slugifyPresetName("Мой Пресет!")).toBe("мой-пресет");
    expect(slugifyPresetName("   ")).toBe("preset");
    expect(uniquePresetId("custom-мой", ["clean"])).toBe("custom-мой");
    expect(uniquePresetId("custom-мой", ["custom-мой", "custom-мой-2"])).toBe("custom-мой-3");
  });
});
