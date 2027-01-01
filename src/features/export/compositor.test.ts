import { describe, expect, it } from "vitest";
import {
  blendModeToComposite,
  colorBasicsFilter,
  computeFitSize,
  layoutWords,
  wrapTextLines,
} from "./compositor";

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
