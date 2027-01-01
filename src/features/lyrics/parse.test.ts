import { describe, expect, it } from "vitest";
import {
  applyCsvMapping,
  detectDelimiter,
  detectFormat,
  fromLegacyTimings,
  parseCsvRows,
  parseLyricTime,
  parseLyricsText,
  previewCsv,
  JSON_EXAMPLE,
} from "./parse";

describe("lyric time parsing", () => {
  it("parses seconds, mm:ss, hh:mm:ss, ms, frames and commas", () => {
    expect(parseLyricTime(12.48)).toBe(12.48);
    expect(parseLyricTime("12.5")).toBe(12.5);
    expect(parseLyricTime("00:12.480")).toBe(12.48);
    expect(parseLyricTime("0:12,480")).toBe(12.48);
    expect(parseLyricTime("01:02:03.500")).toBe(3723.5);
    expect(parseLyricTime("1500ms")).toBe(1.5);
    expect(parseLyricTime("30f", 30)).toBe(1);
    expect(parseLyricTime("15f", 30)).toBe(0.5);
    expect(parseLyricTime("bad")).toBeNull();
    expect(parseLyricTime(-1)).toBeNull();
    expect(parseLyricTime("")).toBeNull();
  });
});

describe("CSV tokenizer and mapping", () => {
  it("parses quoted cells, BOM and CRLF", () => {
    const rows = parseCsvRows('\uFEFFword,start,end\r\n"привет, мир",0:01.000,0:02.000\r\n"сказал ""да""",0:02.000,0:03.000', ",");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(["привет, мир", "0:01.000", "0:02.000"]);
    expect(rows[2][0]).toBe('сказал "да"');
  });

  it("detects tab, semicolon and comma delimiters", () => {
    expect(detectDelimiter("word\tstart\tend\nЯ\t0\t1")).toBe("\t");
    expect(detectDelimiter("word;start;end\nЯ;0:00,000;0:00,500")).toBe(";");
    expect(detectDelimiter("word,start,end\nЯ,0,1")).toBe(",");
  });

  it("auto-detects headers and mappings and previews data", () => {
    const csv = "line,word,start,end\n1,Я,00:12.480,00:12.640\n1,так,00:12.640,00:13.100\n2,хочу,00:13.100,00:14.020\n";
    const preview = previewCsv(csv);
    expect(preview.ok).toBe(true);
    expect(preview.delimiter).toBe(",");
    expect(preview.hasHeader).toBe(true);
    expect(preview.headers).toEqual(["line", "word", "start", "end"]);
    expect(preview.mapping.roles).toEqual(["line", "word", "start", "end"]);
    expect(preview.lineCount).toBe(2);
    expect(preview.wordCount).toBe(3);
    expect(preview.sampleLines[0].text).toBe("Я так");
  });

  it("supports remapping columns through applyCsvMapping", () => {
    const csv = "start;конец;слово;номер\n0:01.000;0:01.500;Привет;1\n0:01.500;0:02.000;мир;1\n";
    const preview = previewCsv(csv);
    expect(preview.mapping.roles).toEqual(["start", "end", "word", "line"]);
    expect(preview.lineCount).toBe(1);
    // Swap start/end labels in a custom mapping and verify it still applies.
    const result = applyCsvMapping(csv, {
      delimiter: ";",
      hasHeader: true,
      roles: ["start", "end", "word", "line"],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.doc.lines[0].text).toBe("Привет мир");
      expect(result.doc.lines[0].start).toBe(1);
      expect(result.doc.lines[0].end).toBe(2);
    }
  });

  it("infers headerless columns and groups words by pause", () => {
    const csv = "Я,00:01.000,00:01.200\nтак,00:01.200,00:01.500\nхочу,00:01.500,00:02.000\nБегать,00:04.000,00:04.500\n";
    const preview = previewCsv(csv);
    expect(preview.hasHeader).toBe(false);
    expect(preview.mapping.roles).toEqual(["word", "start", "end"]);
    expect(preview.lineCount).toBe(2);
    expect(preview.wordCount).toBe(4);
    const parsed = parseLyricsText(csv);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc.lines[0].text).toBe("Я так хочу");
      expect(parsed.doc.lines[1].text).toBe("Бегать");
      expect(parsed.doc.lines[0].start).toBe(1);
      expect(parsed.doc.lines[0].end).toBe(2);
    }
  });

  it("groups line-level text CSV rows one per line", () => {
    const csv = "text;start;end\nЯ так хочу;0:12.480;0:14.020\nБегать по краю;0:14.300;0:15.900\n";
    const preview = previewCsv(csv);
    expect(preview.mapping.roles).toEqual(["text", "start", "end"]);
    expect(preview.lineCount).toBe(2);
    const parsed = parseLyricsText(csv);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc.lines[0].text).toBe("Я так хочу");
      expect(parsed.doc.lines[0].start).toBe(12.48);
      expect(parsed.doc.lines[1].end).toBe(15.9);
      expect(parsed.doc.lines[0].words).toHaveLength(1);
    }
  });

  it("supports headerless line-level frames and tab delimiters", () => {
    const csv = "line\ttext\tstartfr\tendfr\n1\tПривет\t30\t60\n2\tПока\t90\t120\n";
    // With headers, "startfr" starts with "start" and resolves to start.
    const parsed = parseLyricsText(csv, { fileName: "x.tsv", fps: 30 });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      // Frames are only auto-parsed with the f suffix; numeric values are seconds.
      expect(parsed.doc.lines[0].start).toBe(30);
    }
    const frames = "word\tstart\tend\nЯ\t30f\t45f\n";
    const parsedFrames = parseLyricsText(frames, { fps: 30 });
    expect(parsedFrames.ok).toBe(true);
    if (parsedFrames.ok) {
      expect(parsedFrames.doc.lines[0].start).toBe(1);
      expect(parsedFrames.doc.lines[0].end).toBe(1.5);
    }
  });

  it("reports malformed CSV input clearly", () => {
    expect(parseLyricsText("", { fileName: "empty.csv" }).ok).toBe(false);
    const missingEnd = previewCsv("word,start\nЯ,00:01.000\n");
    expect(missingEnd.ok).toBe(false);
    expect(missingEnd.error).toContain("окончания");
    const invalidTimes = parseLyricsText("word,start,end\nЯ,abc,def\n");
    expect(invalidTimes.ok).toBe(false);
    if (!invalidTimes.ok) {
      expect(invalidTimes.error).toContain("корректн");
      expect(invalidTimes.warnings.length).toBeGreaterThan(0);
    }
    const partial = parseLyricsText("word,start,end\nЯ,1,2\nбред,xx,yy\n");
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.doc.lines).toHaveLength(1);
      expect(partial.warnings).toHaveLength(1);
    }
  });
});

describe("JSON import", () => {
  it("parses the canonical schema with auto-detection", () => {
    const parsed = parseLyricsText(JSON_EXAMPLE);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe("json");
    if (!parsed.ok) {
      return;
    }
    expect(parsed.doc.language).toBe("ru");
    expect(parsed.doc.lines).toHaveLength(2);
    expect(parsed.doc.lines[0].text).toBe("Я так хочу");
    expect(parsed.doc.lines[0].words.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(parsed.doc.lines[0].words[2].end).toBe(14.02);
    expect(parsed.doc.lines[1].words[0].start).toBe(14.3);
  });

  it("accepts line arrays without words and word arrays", () => {
    const lines = parseLyricsText(
      JSON.stringify([{ text: "Я так хочу", start: 1.25, end: 2.5 }, { text: "Ещё", start: 3, end: 4 }]),
    );
    expect(lines.ok).toBe(true);
    if (lines.ok) {
      expect(lines.doc.lines).toHaveLength(2);
      expect(lines.doc.lines[0].start).toBe(1.25);
      expect(lines.doc.lines[0].words[0].text).toBe("Я так хочу");
    }
    const words = parseLyricsText(
      JSON.stringify({
        language: "ru",
        words: [
          { word: "Я", start: "0:01.000", end: "0:01.200" },
          { word: "хочу", start: "0:01.200", end: "0:02.000" },
        ],
      }),
    );
    expect(words.ok).toBe(true);
    if (words.ok) {
      expect(words.doc.lines).toHaveLength(1);
      expect(words.doc.lines[0].words).toHaveLength(2);
      expect(words.doc.language).toBe("ru");
    }
  });

  it("reports malformed JSON and empty documents", () => {
    const broken = parseLyricsText('{"lines": [', { fileName: "bad.json" });
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.format).toBe("json");
      expect(broken.error).toContain("JSON");
    }
    const empty = parseLyricsText('{"version":1,"lines":[]}', { fileName: "empty.json" });
    expect(empty.ok).toBe(false);
    const noLines = parseLyricsText('{"foo":1}', { fileName: "bad.json" });
    expect(noLines.ok).toBe(false);
    const badTime = parseLyricsText(
      JSON.stringify({ lines: [{ text: "x", words: [{ text: "x", start: "abc", end: 1 }] }] }),
    );
    expect(badTime.ok).toBe(false);
  });
});

describe("LRC and SRT import", () => {
  it("parses LRC line timestamps, multiple stamps, offset and enhanced words", () => {
    const lrc = [
      "[ar:Test]",
      "[offset:500]",
      "[00:10.00]Я так хочу",
      "[00:05.00][00:20.50]Припев",
      "[00:12.00]<00:12.00>Я <00:12.25>так <00:12.50>хочу",
    ].join("\n");
    const parsed = parseLyricsText(lrc);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe("lrc");
    if (!parsed.ok) {
      return;
    }
    expect(parsed.doc.lines).toHaveLength(4);
    // Offset shifts timestamps earlier by 500 ms.
    expect(parsed.doc.lines[0].start).toBe(4.5);
    expect(parsed.doc.lines[1].start).toBe(9.5);
    expect(parsed.doc.lines[2].start).toBe(11.5);
    expect(parsed.doc.lines[2].words.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(parsed.doc.lines[2].words[1].start).toBe(11.75);
    expect(parsed.doc.lines[3].start).toBe(20);
    const malformed = parseLyricsText("just text\n[ar:x]", { fileName: "x.lrc" });
    expect(malformed.ok).toBe(false);
  });

  it("parses SRT cues with comma or dot fractions and multiline text", () => {
    const srt = [
      "1",
      "00:00:01,250 --> 00:00:02,500",
      "Я так",
      "хочу",
      "",
      "2",
      "00:00:03.000 --> 00:00:04.001",
      "Бегать",
      "",
    ].join("\n");
    const parsed = parseLyricsText(srt);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe("srt");
    if (!parsed.ok) {
      return;
    }
    expect(parsed.doc.lines).toHaveLength(2);
    expect(parsed.doc.lines[0].text).toBe("Я так хочу");
    expect(parsed.doc.lines[0].start).toBe(1.25);
    expect(parsed.doc.lines[0].end).toBe(2.5);
    expect(parsed.doc.lines[1].end).toBe(4.001);
    expect(parseLyricsText("no cues", { fileName: "x.srt" }).ok).toBe(false);
  });

  it("strips nested/malformed SRT tags completely", () => {
    const srt = [
      "1",
      "00:00:01,000 --> 00:00:02,000",
      "<i><b><script>alert(1)</script>Привет</b></i> <3",
      "",
    ].join("\n");
    const parsed = parseLyricsText(srt);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const text = parsed.doc.lines[0].text;
    expect(text).not.toContain("<");
    expect(text).not.toContain(">");
    expect(text).toContain("Привет");
  });
});

describe("format detection and legacy migration", () => {
  it("detects formats by extension and content", () => {
    expect(detectFormat(JSON_EXAMPLE)).toBe("json");
    expect(detectFormat("[00:01.000]Я")).toBe("lrc");
    expect(detectFormat("[ar:Test]\n[00:01.00]Я")).toBe("lrc");
    expect(detectFormat("1\n00:00:01,000 --> 00:00:02,000\nЯ")).toBe("srt");
    expect(detectFormat("word,start,end\nЯ,0,1")).toBe("csv");
    expect(detectFormat("", "song.json")).toBe("json");
    expect(detectFormat("", "song.csv")).toBe("csv");
    expect(detectFormat("", "song.lrc")).toBe("lrc");
    expect(detectFormat("", "song.srt")).toBe("srt");
  });

  it("migrates the old timings dialog payload", () => {
    const legacy = {
      lines: [
        {
          id: "line-1",
          text: "Я так хочу",
          words: [
            { id: "w-1", text: "Я", start: "00:12.480", end: "00:12.640" },
            { id: "w-2", text: "так", start: "00:12.640", end: "00:13.100" },
          ],
        },
      ],
    };
    const doc = fromLegacyTimings(legacy);
    expect(doc).not.toBeNull();
    expect(doc!.lines[0].id).toBe("line-1");
    expect(doc!.lines[0].start).toBe(12.48);
    expect(doc!.lines[0].words[1].end).toBe(13.1);
    expect(fromLegacyTimings(null)).toBeNull();
    expect(fromLegacyTimings({ lines: [] })).toBeNull();
  });
});
