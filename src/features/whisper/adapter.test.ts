import { describe, expect, it } from "vitest";
import type { LyricsDoc } from "../lyrics/model";
import {
  LOW_CONFIDENCE_THRESHOLD,
  confidenceTone,
  lyricsDocToLyricsText,
  mergeLyricsWithResult,
  normalizeLineKey,
  previousLyricsFromBlock,
  resultStats,
  sanitizeTimingResult,
  timingResultToLyrics,
  updateWordInResult,
} from "./adapter";
import type { TimingResult, WhisperProjectBlock } from "./types";

const sampleResult: TimingResult = {
  version: 1,
  language: "ru",
  lines: [
    {
      text: "Я так хочу",
      start: 12.48,
      end: 14.02,
      confidence: 0.86,
      words: [
        { text: "Я", start: 12.48, end: 12.64, confidence: 0.92, source: "aligned" },
        { text: "так", start: 12.64, end: 13.1, confidence: 0.88, source: "aligned" },
        { text: "хочу", start: 13.1, end: 14.02, confidence: 0.78, source: "aligned" },
      ],
    },
    {
      text: "Бегать по краю",
      start: 14.3,
      end: 15.9,
      confidence: 0.2,
      words: [
        { text: "Бегать", start: 14.3, end: 14.98, confidence: 0.4, source: "substituted" },
        { text: "по", start: 15.0, end: 15.5, confidence: 0.1, source: "interpolated" },
        { text: "краю", start: 15.5, end: 15.9, confidence: 0.1, source: "interpolated" },
      ],
    },
  ],
};

describe("whisper canonical lyrics adapter", () => {
  it("converts a TimingResult into a canonical Stage 5 LyricsDoc with ms-rounded seconds and ids", () => {
    const result = timingResultToLyrics({
      version: 1,
      language: "ru",
      lines: [
        {
          text: "Я так хочу",
          start: 12.4804,
          end: 14.0206,
          confidence: 0.86,
          words: [
            { text: "Я", start: 12.4804, end: 12.6404, confidence: 0.92, source: "aligned" },
            { text: "так", start: 12.6406, end: 13.1002, confidence: 0.88, source: "aligned" },
            { text: "хочу", start: 13.1004, end: 14.0206, confidence: 0.78, source: "aligned" },
          ],
        },
      ],
    });
    expect(result.version).toBe(1);
    expect(result.language).toBe("ru");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({
      id: "whisper-l-0",
      text: "Я так хочу",
      start: 12.48,
      end: 14.021,
    });
    expect(result.lines[0].words).toEqual([
      { id: "whisper-w-0-0", text: "Я", start: 12.48, end: 12.64 },
      { id: "whisper-w-0-1", text: "так", start: 12.641, end: 13.1 },
      { id: "whisper-w-0-2", text: "хочу", start: 13.1, end: 14.021 },
    ]);
    // Canonical model has no confidence/source fields.
    expect("confidence" in result.lines[0]).toBe(false);
    expect("source" in result.lines[0].words[0]).toBe(false);
  });

  it("clamps negative times and makes word timings monotonic, non-overlapping and ms-rounded", () => {
    const result = timingResultToLyrics({
      version: 1,
      lines: [
        {
          text: "раз два три",
          start: -1,
          end: 10,
          confidence: 0.5,
          words: [
            { text: "раз", start: -0.5, end: 1.0004, confidence: 0.9 },
            { text: "два", start: 0.5, end: 1.2, confidence: 0.9 },
            { text: "три", start: 3.0, end: 2.0, confidence: 0.9 },
          ],
        },
      ],
    });
    const words = result.lines[0].words;
    expect(words.map((word) => [word.start, word.end])).toEqual([
      [0, 1],
      [1, 1.2],
      [3, 3],
    ]);
    // Line bounds are derived from its words by reconcileLine.
    expect(result.lines[0]).toMatchObject({ start: 0, end: 3 });
    for (let index = 1; index < words.length; index += 1) {
      expect(words[index].start).toBeGreaterThanOrEqual(words[index - 1].end);
      expect(words[index].start * 1000).toBe(Math.round(words[index].start * 1000));
      expect(words[index].end * 1000).toBe(Math.round(words[index].end * 1000));
    }
  });

  it("strips BOM and derives line text from words, dropping empty words/lines", () => {
    const result = timingResultToLyrics({
      version: 1,
      lines: [
        {
          text: "\uFEFFПривет мир",
          start: 0,
          end: 2,
          confidence: 0.9,
          words: [
            { text: "\uFEFFПривет", start: 0, end: 1, confidence: 0.9 },
            { text: "   ", start: 1, end: 1.2, confidence: 0.5 },
            { text: "мир", start: 1.2, end: 2, confidence: 0.9 },
          ],
        },
        {
          text: "пусто",
          start: 3,
          end: 4,
          confidence: 0.1,
          words: [{ text: " ", start: 3, end: 4, confidence: 0.1 }],
        },
      ],
    });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].text).toBe("Привет мир");
    expect(result.lines[0].words.map((word) => word.text)).toEqual(["Привет", "мир"]);
    expect(result.lines[0].words[0].id).toBe("whisper-w-0-0");
    expect(result.lines[0].words[1].id).toBe("whisper-w-0-2");
  });

  it("replace mode replaces existing lyrics exactly", () => {
    const existing: LyricsDoc = {
      version: 1,
      lines: [
        {
          id: "manual-1",
          text: "Старая строка",
          start: 1,
          end: 2,
          words: [{ id: "w-old", text: "Старая", start: 1, end: 2 }],
        },
      ],
    };
    const { doc, whisperLineIds } = mergeLyricsWithResult(existing, sampleResult, "replace");
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines.map((line) => line.id)).toEqual(["whisper-l-0", "whisper-l-1"]);
    expect(doc.language).toBe("ru");
    expect(whisperLineIds).toEqual(["whisper-l-0", "whisper-l-1"]);
  });

  it("merge mode updates matching lines, keeps unmatched manual lines and ids, and appends new lines", () => {
    const existing: LyricsDoc = {
      version: 1,
      lines: [
        {
          id: "manual-keep",
          text: "Припев вручную",
          start: 20,
          end: 21,
          words: [{ id: "w-keep", text: "Припев", start: 20, end: 21 }],
        },
        {
          id: "line-yes",
          text: "я так хочу",
          start: 0,
          end: 0.3,
          words: [
            { id: "w-1", text: "Я", start: 0, end: 0.1 },
            { id: "w-2", text: "так", start: 0.1, end: 0.2 },
            { id: "w-3", text: "хочу", start: 0.2, end: 0.3 },
          ],
        },
      ],
    };
    const before = JSON.stringify(sampleResult);
    const { doc, whisperLineIds } = mergeLyricsWithResult(existing, sampleResult, "merge");
    expect(doc.lines).toHaveLength(3);
    expect(doc.lines[0]).toEqual(existing.lines[0]);
    expect(doc.lines[1].id).toBe("line-yes");
    expect(doc.lines[1].text).toBe("Я так хочу");
    expect(doc.lines[1].words.map((word) => word.id)).toEqual(["w-1", "w-2", "w-3"]);
    expect(doc.lines[1].words.map((word) => [word.start, word.end])).toEqual([
      [12.48, 12.64],
      [12.64, 13.1],
      [13.1, 14.02],
    ]);
    expect(doc.lines[1].start).toBe(12.48);
    expect(doc.lines[1].end).toBe(14.02);
    expect(doc.lines[2].id).toBe("whisper-l-1");
    expect(doc.lines[2].text).toBe("Бегать по краю");
    expect(whisperLineIds).toEqual(["line-yes", "whisper-l-1"]);
    // Inputs are not mutated.
    expect(JSON.stringify(sampleResult)).toBe(before);
    expect(existing.lines).toHaveLength(2);
  });

  it("merge mode keeps existing word ids only when the normalized word matches, and avoids duplicated ids", () => {
    const existing: LyricsDoc = {
      version: 1,
      lines: [
        {
          id: "line-a",
          text: "Я так хочу",
          start: 0,
          end: 0.3,
          words: [
            { id: "keep-ya", text: "Я", start: 0, end: 0.1 },
            { id: "old-tak", text: "иначе", start: 0.1, end: 0.2 },
            { id: "keep-hochu", text: "хочу", start: 0.2, end: 0.3 },
          ],
        },
        {
          id: "whisper-l-1",
          text: "Ручная строка",
          start: 20,
          end: 21,
          words: [
            { id: "whisper-w-1-0", text: "Ручная", start: 20, end: 20.5 },
            { id: "keep-manual", text: "строка", start: 20.5, end: 21 },
          ],
        },
      ],
    };
    const { doc, whisperLineIds } = mergeLyricsWithResult(existing, sampleResult, "merge");
    // First existing line matches "Я так хочу"; manual line keeps its id/text;
    // appended "Бегать по краю" (converted id whisper-l-1) must not collide.
    expect(doc.lines).toHaveLength(3);
    expect(doc.lines[0].id).toBe("line-a");
    expect(doc.lines[0].words[0].id).toBe("keep-ya");
    expect(doc.lines[0].words[1].id).not.toBe("old-tak");
    expect(doc.lines[0].words[2].id).toBe("keep-hochu");
    expect(doc.lines[1]).toEqual(existing.lines[1]);
    expect(doc.lines[2].text).toBe("Бегать по краю");
    expect(doc.lines[2].id).not.toBe("whisper-l-1");
    expect(doc.lines[2].id.startsWith("whisper-l-1")).toBe(true);
    expect(whisperLineIds[0]).toBe("line-a");
    expect(whisperLineIds[1]).toBe(doc.lines[2].id);
    const lineIds = doc.lines.map((line) => line.id);
    const wordIds = doc.lines.flatMap((line) => line.words.map((word) => word.id));
    expect(new Set(lineIds).size).toBe(lineIds.length);
    expect(new Set(wordIds).size).toBe(wordIds.length);
  });

  it("merge falls back to replace when there are no existing lines", () => {
    const applied = mergeLyricsWithResult({ version: 1, lines: [] }, sampleResult, "merge");
    expect(applied.doc.lines).toHaveLength(2);
    expect(applied.doc.lines[0].id).toBe("whisper-l-0");
  });

  it("builds lyric text from canonical lyrics and normalizes restore snapshots", () => {
    const doc: LyricsDoc = {
      version: 1,
      lines: [
        {
          id: "l1",
          text: "\uFEFFПервая строка",
          start: 0,
          end: 1,
          words: [{ id: "w1", text: "Первая", start: 0, end: 1 }],
        },
        {
          id: "l2",
          text: "",
          start: 1,
          end: 2,
          words: [
            { id: "w2", text: "Вторая", start: 1, end: 1.5 },
            { id: "w3", text: "строка", start: 1.5, end: 2 },
          ],
        },
      ],
    };
    expect(lyricsDocToLyricsText(doc)).toBe("Первая строка\nВторая строка");
    expect(lyricsDocToLyricsText(null)).toBe("");

    const block = {
      version: 1,
      previousTimings: doc,
    } as WhisperProjectBlock;
    expect(previousLyricsFromBlock(block)?.lines.map((line) => line.id)).toEqual(["l1", "l2"]);
    expect(previousLyricsFromBlock({ version: 1 })).toBeNull();
    expect(previousLyricsFromBlock({ version: 1, previousTimings: null })).toBeNull();
  });

  it("normalizes line keys for matching", () => {
    expect(normalizeLineKey("  Ёлка,   зелёная! ")).toBe("елка зеленая");
    expect(normalizeLineKey("Hello—world")).toBe("helloworld");
  });

  it("computes stats, confidence tone and low-confidence flags", () => {
    const stats = resultStats(sampleResult);
    expect(stats.lines).toBe(2);
    expect(stats.words).toBe(6);
    expect(stats.aligned).toBe(3);
    expect(stats.substituted).toBe(1);
    expect(stats.interpolated).toBe(2);
    expect(stats.lowConfidence).toBe(3);
    expect(stats.averageConfidence).toBeCloseTo(
      (0.92 + 0.88 + 0.78 + 0.4 + 0.1 + 0.1) / 6,
      5,
    );
    expect(confidenceTone(0.9)).toBe("high");
    expect(confidenceTone(0.6)).toBe("medium");
    expect(confidenceTone(LOW_CONFIDENCE_THRESHOLD - 0.01)).toBe("low");
  });

  it("sanitizes minimal generic JSON and rejects unusable input", () => {
    const minimal = {
      lines: [
        {
          text: "\uFEFFЯ так хочу",
          start: 12.48,
          end: 14.02,
          words: [{ text: "хочу", start: 13.1, end: 14.02, confidence: 0.91 }],
        },
      ],
    };
    const sanitized = sanitizeTimingResult(minimal);
    expect(sanitized).not.toBeNull();
    expect(sanitized?.version).toBe(1);
    expect(sanitized?.lines[0].text).toBe("Я так хочу");
    expect(sanitized?.lines[0].confidence).toBeCloseTo(0.91, 5);
    expect(sanitized?.lines[0].start).toBe(13.1);
    expect(sanitized?.lines[0].words[0].source).toBeUndefined();

    expect(sanitizeTimingResult(null)).toBeNull();
    expect(sanitizeTimingResult({ lines: [{ text: "x", words: [] }] })).toBeNull();
    expect(
      sanitizeTimingResult({
        version: 1,
        lines: [
          {
            text: "a",
            words: [
              { text: "", start: 0, end: 1, confidence: 1 },
              { text: "ok", start: 2, end: 1.5, confidence: 7, source: "bogus" },
            ],
          },
        ],
      }),
    ).toEqual({
      version: 1,
      language: null,
      lines: [
        {
          text: "a",
          start: 2,
          end: 2,
          confidence: 1,
          words: [{ text: "ok", start: 2, end: 2, confidence: 1 }],
        },
      ],
    });
  });

  it("updates a word with ms rounding and recomputes the line bounds and confidence", () => {
    const updated = updateWordInResult(sampleResult, 0, 2, { start: 13.5004, end: 13.2 });
    const line = updated.lines[0];
    expect(line.words[2].start).toBe(13.5);
    expect(line.words[2].end).toBe(13.5);
    expect(line.end).toBe(13.5);
    expect(line.confidence).toBeCloseTo((0.92 + 0.88 + 0.78) / 3, 5);
    // Original result untouched.
    expect(sampleResult.lines[0].words[2].start).toBe(13.1);
  });
});
