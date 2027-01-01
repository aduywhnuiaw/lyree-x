import { describe, expect, it } from "vitest";
import { formatLrc, formatLrcTime, formatSrt, formatSrtTime } from "./subtitles";

describe("subtitle formatting", () => {
  it("formats SRT and LRC timestamps", () => {
    expect(formatSrtTime(0)).toBe("00:00:00,000");
    expect(formatSrtTime(12.48)).toBe("00:00:12,480");
    expect(formatSrtTime(3661.005)).toBe("01:01:01,005");
    expect(formatSrtTime(-5)).toBe("00:00:00,000");
    expect(formatLrcTime(12.48)).toBe("00:12.48");
    expect(formatLrcTime(75.126)).toBe("01:15.13");
    expect(formatLrcTime(3600)).toBe("60:00.00");
  });

  it("builds numbered SRT blocks sorted by start", () => {
    const srt = formatSrt([
      { start: 14.3, end: 15.9, text: "Вторая" },
      { start: 12.48, end: 14.02, text: "Я так хочу" },
      { start: 20, end: 21, text: "   " },
      { start: 30, end: 30, text: "пусто" },
    ]);
    expect(srt).toBe(
      [
        "1",
        "00:00:12,480 --> 00:00:14,020",
        "Я так хочу",
        "",
        "2",
        "00:00:14,300 --> 00:00:15,900",
        "Вторая",
        "",
      ].join("\n"),
    );
    expect(formatSrt([])).toBe("");
  });

  it("builds LRC with headers and optional enhanced word timing", () => {
    const cues = [
      {
        start: 12.48,
        end: 14.02,
        text: "Я так хочу",
        words: [
          { text: "Я", start: 12.48, end: 12.64 },
          { text: "так", start: 12.64, end: 13.1 },
          { text: "хочу", start: 13.1, end: 14.02 },
        ],
      },
      { start: 14.3, end: 15.9, text: "Бегать\nпо краю" },
    ];
    expect(formatLrc(cues, { title: "Track" })).toBe(
      ["[ti:Track]", "[00:12.48]Я так хочу", "[00:14.30]Бегать по краю", ""].join("\n"),
    );
    expect(formatLrc(cues, { enhanced: true })).toContain(
      "[00:12.48]<00:12.48>Я <00:12.64>так <00:13.10>хочу",
    );
    expect(formatLrc([])).toBe("");
  });
});
