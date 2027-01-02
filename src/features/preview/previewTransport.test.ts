import { describe, expect, it } from "vitest";
import { emptyDoc } from "../timeline/types";
import {
  aspectLabel,
  formatBpm,
  scrubFraction,
  scrubTimeAt,
  transportDuration,
} from "./previewHelpers";

describe("formatBpm", () => {
  it("keeps meaningful decimals and trims trailing zeros", () => {
    expect(formatBpm(127.96)).toBe("127.96");
    expect(formatBpm(128)).toBe("128");
    expect(formatBpm(127.999)).toBe("128");
    expect(formatBpm(62.5)).toBe("62.5");
  });

  it("handles invalid values", () => {
    expect(formatBpm(0)).toBe("—");
    expect(formatBpm(-120)).toBe("—");
    expect(formatBpm(Number.NaN)).toBe("—");
    expect(formatBpm(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("scrub helpers", () => {
  it("clamps the playhead fraction to 0..1", () => {
    expect(scrubFraction(0, 30)).toBe(0);
    expect(scrubFraction(15, 30)).toBe(0.5);
    expect(scrubFraction(45, 30)).toBe(1);
    expect(scrubFraction(-2, 30)).toBe(0);
    expect(scrubFraction(5, 0)).toBe(0);
    expect(scrubFraction(Number.NaN, 30)).toBe(0);
  });

  it("maps pointer positions to timeline seconds", () => {
    expect(scrubTimeAt(150, 100, 200, 30)).toBe(7.5);
    expect(scrubTimeAt(0, 100, 200, 30)).toBe(0);
    expect(scrubTimeAt(500, 100, 200, 30)).toBe(30);
    expect(scrubTimeAt(150, 100, 0, 30)).toBe(0);
    expect(scrubTimeAt(150, 100, 200, 0)).toBe(0);
  });
});

describe("transportDuration", () => {
  it("returns 0 for empty timelines and the furthest clip end otherwise", () => {
    expect(transportDuration(null)).toBe(0);
    expect(transportDuration(emptyDoc())).toBe(0);
    const doc = emptyDoc();
    doc.clips = [
      { id: "a", trackId: "video", kind: "video", name: "a", start: 2, duration: 4, offset: 0 },
      { id: "b", trackId: "audio", kind: "audio", name: "b", start: 0, duration: 30, offset: 0 },
    ];
    expect(transportDuration(doc)).toBe(30);
  });
});

describe("aspectLabel", () => {
  it("reduces common resolutions", () => {
    expect(aspectLabel(1920, 1080)).toBe("16:9");
    expect(aspectLabel(3840, 2160)).toBe("16:9");
    expect(aspectLabel(1080, 1920)).toBe("9:16");
    expect(aspectLabel(1000, 1000)).toBe("1:1");
  });

  it("falls back safely on invalid input", () => {
    expect(aspectLabel(0, 0)).toBe("16:9");
    expect(aspectLabel(Number.NaN, 1080)).toBe("16:9");
  });
});
