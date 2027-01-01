import { describe, expect, it } from "vitest";
import { buildTextLayout, wordTokens, type MeasureText } from "./layout";

// Deterministic fake metrics: every character is half the font size wide.
const measure: MeasureText = (text, fontSize) => Array.from(text).length * fontSize * 0.5;

describe("wordTokens", () => {
  it("splits on whitespace including newlines and keeps punctuation attached", () => {
    expect(wordTokens("Я так, хочу!\nДа")).toEqual(["Я", "так,", "хочу!", "Да"]);
    expect(wordTokens("   ")).toEqual([]);
    expect(wordTokens("")).toEqual([]);
  });
});

describe("buildTextLayout", () => {
  it("wraps greedily at maxWidth and keeps word indices", () => {
    const layout = buildTextLayout(
      "один два три",
      { fontSize: 10, maxWidth: 45, lineWrap: true, autoFit: false, lineHeight: 1.2 },
      measure,
    );
    // один = 20, space = 5, два = 15 => 40; + space 5 + три 15 = 60 > 45.
    expect(layout.rows.map((row) => row.text)).toEqual(["один два", "три"]);
    expect(layout.rows[0].tokens.filter((token) => token.wordIndex !== null).map((token) => token.wordIndex)).toEqual([0, 1]);
    expect(layout.rows[1].tokens[0].wordIndex).toBe(2);
    expect(layout.rows[1].tokens[0].width).toBeCloseTo(15, 6);
    expect(layout.wordCount).toBe(3);
    expect(layout.fitScale).toBe(1);
    expect(layout.fontSize).toBe(10);
    expect(layout.lineHeightPx).toBeCloseTo(12, 6);
    expect(layout.blockHeight).toBeCloseTo(24, 6);
    expect(layout.maxRowWidth).toBeCloseTo(40, 6);
    expect(layout.blockWidth).toBeCloseTo(40, 6);
    expect(layout.fits).toBe(true);
  });

  it("keeps explicit newlines as separate rows and preserves blank lines", () => {
    const layout = buildTextLayout(
      "раз\n\nдва",
      { fontSize: 10, maxWidth: 1000, lineWrap: false, autoFit: false, lineHeight: 1 },
      measure,
    );
    expect(layout.rows.map((row) => row.text)).toEqual(["раз", "", "два"]);
    expect(layout.blockHeight).toBeCloseTo(30, 6);
    expect(layout.wordCount).toBe(2);
    expect(layout.rows[2].tokens[0].wordIndex).toBe(1);
  });

  it("does not wrap when lineWrap is off", () => {
    const layout = buildTextLayout(
      "один два три",
      { fontSize: 10, maxWidth: 45, lineWrap: false, autoFit: false, lineHeight: 1 },
      measure,
    );
    expect(layout.rows).toHaveLength(1);
    expect(layout.maxRowWidth).toBeCloseTo(60, 6);
    expect(layout.fits).toBe(false);
  });

  it("auto-fits a too-wide single line down to maxWidth", () => {
    const layout = buildTextLayout(
      "AAAAAA",
      { fontSize: 100, maxWidth: 150, lineWrap: false, autoFit: true, lineHeight: 1.1 },
      measure,
    );
    // 6 chars * 100 * 0.5 = 300 wide => scale ~0.5 (0.5 px fit tolerance).
    expect(layout.fitScale).toBeCloseTo(0.5, 2);
    expect(layout.fontSize).toBeGreaterThanOrEqual(50);
    expect(layout.fontSize).toBeLessThanOrEqual(50.2);
    expect(layout.maxRowWidth).toBeLessThanOrEqual(150.6);
    expect(layout.fits).toBe(true);
    expect(layout.blockHeight).toBeCloseTo(layout.fontSize * 1.1, 6);
  });

  it("auto-fits while wrapping when words still overflow", () => {
    // Each word is 200 wide at size 100; maxWidth 120 forces scale ~0.6.
    const layout = buildTextLayout(
      "aaaa bbbb",
      { fontSize: 100, maxWidth: 120, lineWrap: true, autoFit: true, lineHeight: 1 },
      measure,
    );
    expect(layout.rows).toHaveLength(2);
    expect(layout.fitScale).toBeCloseTo(0.6, 2);
    expect(layout.fits).toBe(true);
    expect(layout.maxRowWidth).toBeLessThan(121);
  });

  it("wraps instead of shrinking when wrapped rows already fit", () => {
    const layout = buildTextLayout(
      "aaaa bbbb cccc",
      { fontSize: 100, maxWidth: 250, lineWrap: true, autoFit: true, lineHeight: 1 },
      measure,
    );
    // Words are 200 wide, space adds 50 => two words would be 450 > 250.
    expect(layout.rows).toHaveLength(3);
    expect(layout.fitScale).toBe(1);
    expect(layout.fits).toBe(true);
  });

  it("clamps auto-fit at minScale and reports that it does not fit", () => {
    const layout = buildTextLayout(
      "AAAAAAAAAAAAAAAAAAAA",
      { fontSize: 100, maxWidth: 100, lineWrap: false, autoFit: true, lineHeight: 1, minScale: 0.4 },
      measure,
    );
    expect(layout.fitScale).toBe(0.4);
    expect(layout.fontSize).toBeCloseTo(40, 6);
    expect(layout.maxRowWidth).toBeCloseTo(400, 6);
    expect(layout.fits).toBe(false);
  });

  it("auto-fits vertically when maxHeight is exceeded", () => {
    const layout = buildTextLayout(
      "a\nb\nc\nd",
      { fontSize: 100, maxWidth: 5000, maxHeight: 200, lineWrap: false, autoFit: true, lineHeight: 1 },
      measure,
    );
    // 4 rows at size 100 => 400 px tall; maxHeight 200 => scale ~0.5.
    expect(layout.rows).toHaveLength(4);
    expect(layout.fitScale).toBeCloseTo(0.5, 2);
    expect(layout.blockHeight).toBeLessThanOrEqual(200.6);
    expect(layout.fits).toBe(true);
  });

  it("does not shrink when autoFit is off", () => {
    const layout = buildTextLayout(
      "AAAAAA",
      { fontSize: 100, maxWidth: 150, lineWrap: false, autoFit: false, lineHeight: 1 },
      measure,
    );
    expect(layout.fitScale).toBe(1);
    expect(layout.fontSize).toBe(100);
    expect(layout.fits).toBe(false);
  });

  it("handles empty text as one empty row", () => {
    const layout = buildTextLayout(
      "",
      { fontSize: 50, maxWidth: 100, lineWrap: true, autoFit: true, lineHeight: 1 },
      measure,
    );
    expect(layout.rows).toHaveLength(1);
    expect(layout.wordCount).toBe(0);
    expect(layout.maxRowWidth).toBe(0);
    expect(layout.fits).toBe(true);
  });
});
