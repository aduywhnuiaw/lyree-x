import { describe, expect, it } from "vitest";
import { pluralRu, pluralizeRu } from "./plural";

describe("pluralRu", () => {
  const forms = ["слово", "слова", "слов"] as const;
  const expected: [number, string][] = [
    [0, "слов"],
    [1, "слово"],
    [2, "слова"],
    [3, "слова"],
    [4, "слова"],
    [5, "слов"],
    [10, "слов"],
    [11, "слов"],
    [12, "слов"],
    [14, "слов"],
    [20, "слов"],
    [21, "слово"],
    [22, "слова"],
    [25, "слов"],
    [101, "слово"],
    [102, "слова"],
    [111, "слов"],
    [112, "слов"],
    [121, "слово"],
  ];

  it.each(expected)("formats %i correctly", (count, form) => {
    expect(pluralRu(count, ...forms)).toBe(form);
  });

  it("formats negative counts by absolute value", () => {
    expect(pluralRu(-1, ...forms)).toBe("слово");
    expect(pluralRu(-5, ...forms)).toBe("слов");
  });

  it("builds ready-to-render strings", () => {
    expect(pluralizeRu(1, "секция", "секции", "секций")).toBe("1 секция");
    expect(pluralizeRu(2, "секция", "секции", "секций")).toBe("2 секции");
    expect(pluralizeRu(5, "секция", "секции", "секций")).toBe("5 секций");
    expect(pluralizeRu(0, "актив", "актива", "активов")).toBe("0 активов");
  });
});
