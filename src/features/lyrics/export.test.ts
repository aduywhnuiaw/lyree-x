import { describe, expect, it } from "vitest";
import {
  exportLyricsCsv,
  exportLyricsJson,
  exportLyricsLrc,
  exportLyricsSrt,
  formatLrcTime,
  formatSrtTime,
} from "./export";
import { normalizeLyrics, type LyricsDoc } from "./model";
import { parseLyricsText } from "./parse";

function preciseDoc(): LyricsDoc {
  return normalizeLyrics({
    version: 1,
    language: "ru",
    lines: [
      {
        id: "l1",
        text: "Я, так хочу",
        words: [
          { id: "w1", text: "Я,", start: 0.001, end: 0.123 },
          { id: "w2", text: "так", start: 0.123, end: 12.48 },
          { id: "w3", text: "хочу", start: 12.48, end: 14.02 },
        ],
      },
      {
        id: "l2",
        text: "Долгая строка",
        words: [
          { id: "w4", text: "Долгая", start: 59.999, end: 62.001 },
          { id: "w5", text: "строка", start: 62.001, end: 3723.5 },
        ],
      },
    ],
  });
}

describe("lyric exporters", () => {
  it("formats timestamps at millisecond precision", () => {
    expect(formatLrcTime(0.001)).toBe("00:00.001");
    expect(formatLrcTime(12.48)).toBe("00:12.480");
    expect(formatLrcTime(3723.5)).toBe("62:03.500");
    expect(formatSrtTime(3723.5)).toBe("01:02:03,500");
    expect(formatSrtTime(59.999)).toBe("00:00:59,999");
  });

  it("exports canonical JSON with exact ms seconds", () => {
    const doc = preciseDoc();
    const json = JSON.parse(exportLyricsJson(doc));
    expect(json.version).toBe(1);
    expect(json.language).toBe("ru");
    expect(json.lines).toHaveLength(2);
    expect(json.lines[0].text).toBe("Я, так хочу");
    expect(json.lines[0].words[0].start).toBe(0.001);
    expect(json.lines[0].words[1].end).toBe(12.48);
    expect(json.lines[1].words[1].end).toBe(3723.5);
    expect(json.lines[0].words[0].id).toBeUndefined();
  });

  it("round-trips JSON at exact ms precision", () => {
    const doc = preciseDoc();
    const parsed = parseLyricsText(exportLyricsJson(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.doc.lines).toHaveLength(2);
    expect(parsed.doc.language).toBe("ru");
    const times = parsed.doc.lines.flatMap((line) =>
      line.words.flatMap((word) => [word.start, word.end]),
    );
    const original = doc.lines.flatMap((line) =>
      line.words.flatMap((word) => [word.start, word.end]),
    );
    expect(times).toEqual(original);
    expect(parsed.doc.lines[0].text).toBe("Я, так хочу");
  });

  it("exports CSV with header and exact times and round-trips it", () => {
    const doc = preciseDoc();
    const csv = exportLyricsCsv(doc);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("line,word,start,end");
    expect(lines[1]).toBe('1,"Я,",00:00.001,00:00.123');
    expect(lines[2]).toBe("1,так,00:00.123,00:12.480");
    expect(lines[4]).toBe("2,Долгая,00:59.999,01:02.001");
    const parsed = parseLyricsText(csv, { fileName: "timings.csv" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.doc.lines).toHaveLength(2);
    expect(parsed.doc.lines[0].text).toBe("Я, так хочу");
    expect(parsed.doc.lines[0].words[0].start).toBe(0.001);
    expect(parsed.doc.lines[1].words[1].end).toBe(3723.5);
  });

  it("exports LRC and SRT sorted by start with ms timestamps", () => {
    const doc = preciseDoc();
    const lrc = exportLyricsLrc(doc);
    expect(lrc.split("\n")[0]).toBe("[00:00.001]Я, так хочу");
    expect(lrc.split("\n")[1]).toBe("[00:59.999]Долгая строка");
    const srt = exportLyricsSrt(doc);
    expect(srt).toContain("1\n00:00:00,001 --> 00:00:14,020\nЯ, так хочу");
    expect(srt).toContain("2\n00:00:59,999 --> 01:02:03,500\nДолгая строка");
    expect(srt.endsWith("\n")).toBe(true);
    const lrcParsed = parseLyricsText(lrc, { fileName: "timings.lrc" });
    expect(lrcParsed.ok).toBe(true);
    if (lrcParsed.ok) {
      expect(lrcParsed.doc.lines[0].start).toBe(0.001);
      expect(lrcParsed.doc.lines[1].start).toBe(59.999);
      expect(lrcParsed.doc.lines[0].text).toBe("Я, так хочу");
    }
    const srtParsed = parseLyricsText(srt, { fileName: "timings.srt" });
    expect(srtParsed.ok).toBe(true);
    if (srtParsed.ok) {
      expect(srtParsed.doc.lines[0].start).toBe(0.001);
      expect(srtParsed.doc.lines[0].end).toBe(14.02);
      expect(srtParsed.doc.lines[1].end).toBe(3723.5);
    }
  });
});
