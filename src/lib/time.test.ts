import { describe, expect, it } from "vitest";
import {
  beatDuration,
  beatTime,
  formatTimecode,
  nearestBeat,
  parseTimecode,
} from "./time";

describe("beat math", () => {
  it("computes beat duration at 120 BPM", () => {
    expect(beatDuration(120)).toBe(0.5);
  });

  it("computes beat time with offset", () => {
    expect(beatTime(4, 120, 0.1)).toBeCloseTo(2.1, 12);
  });

  it("rounds to the nearest beat", () => {
    expect(nearestBeat(2.2, 120, 0.1)).toBe(4);
  });

  it("rejects invalid BPM", () => {
    expect(() => beatDuration(0)).toThrow();
    expect(() => beatDuration(Number.NaN)).toThrow();
  });
});

describe("timecode", () => {
  it("formats milliseconds", () => {
    expect(formatTimecode(12.48)).toBe("00:12.480");
  });

  it("formats minutes", () => {
    expect(formatTimecode(75.2)).toBe("01:15.200");
  });

  it("handles invalid values", () => {
    expect(formatTimecode(-1)).toBe("00:00.000");
  });

  it("parses mm:ss.mmm and hh:mm:ss.mmm", () => {
    expect(parseTimecode("00:12.480")).toBeCloseTo(12.48, 6);
    expect(parseTimecode("01:02:03.500")).toBeCloseTo(3723.5, 6);
  });

  it("parses raw seconds and rejects garbage", () => {
    expect(parseTimecode("12.5")).toBeCloseTo(12.5, 6);
    expect(parseTimecode("abc")).toBeNull();
    expect(parseTimecode("")).toBeNull();
  });
});
